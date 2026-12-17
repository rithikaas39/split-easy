import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Expense, Group, Member, Settlement } from "../shared/types.ts";
import { balances } from "./money.ts";

export function openDatabase(
  path = process.env.DATABASE_PATH || "data/spliteasy.sqlite",
) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(
    "PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;",
  );
  transaction(db, () =>
    db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8")),
  );
  return db;
}

export function transaction<T>(db: DatabaseSync, action: () => T) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const groupSelect = `SELECT g.id, g.name,
  (SELECT count(*) FROM members m WHERE m.group_id = g.id AND m.removed_at IS NULL) AS memberCount,
  (SELECT count(*) FROM expenses e WHERE e.group_id = g.id) AS expenseCount FROM groups g`;
export const groups = (db: DatabaseSync) =>
  db.prepare(`${groupSelect} ORDER BY g.id DESC`).all() as unknown as Group[];
export const group = (db: DatabaseSync, id: number) =>
  db.prepare(`${groupSelect} WHERE g.id = ?`).get(id) as Group | undefined;

export function ledger(db: DatabaseSync, id: number) {
  const members = db
    .prepare(
      "SELECT id, name, removed_at AS removedAt FROM members WHERE group_id = ? ORDER BY id",
    )
    .all(id) as unknown as Omit<Member, "balance">[];
  const shares = db
    .prepare(
      "SELECT expense_id AS expenseId, member_id AS memberId, paise, basis FROM expense_shares WHERE group_id = ? ORDER BY member_id",
    )
    .all(id) as unknown as (Expense["shares"][number] & {
    expenseId: number;
  })[];
  const byExpense = new Map<number, Expense["shares"]>();
  for (const { expenseId, ...share } of shares) {
    if (!byExpense.has(expenseId)) byExpense.set(expenseId, []);
    byExpense.get(expenseId)!.push(share);
  }
  const expenses = (
    db
      .prepare(
        "SELECT id, payer_id AS payerId, description, date, paise, split FROM expenses WHERE group_id = ? ORDER BY date DESC, id DESC",
      )
      .all(id) as unknown as Omit<Expense, "shares">[]
  ).map((e) => ({ ...e, shares: byExpense.get(e.id) ?? [] }));
  const settlements = db
    .prepare(
      'SELECT id, sender_id AS "from", recipient_id AS "to", CAST(paise AS TEXT) AS paise, recorded_at AS recordedAt FROM settlements WHERE group_id = ? ORDER BY id DESC',
    )
    .all(id) as unknown as Settlement[];
  const net = balances(
    members.map((m) => m.id),
    expenses.map((e) => ({
      ...e,
      shares: e.shares.map((s) => ({ memberId: s.memberId, paise: s.paise })),
    })),
    settlements.map((s) => ({ ...s, paise: BigInt(s.paise) })),
  );
  return { members, expenses, settlements, net };
}
