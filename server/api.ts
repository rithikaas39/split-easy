import { createHash } from "node:crypto";
import express, {
  type ErrorRequestHandler,
  type Request,
  type Response,
} from "express";
import type { DatabaseSync } from "node:sqlite";
import type { Ledger, Member, Split } from "../shared/types.ts";
import { group, groups, ledger, transaction } from "./db.ts";
import {
  decimal,
  InputError,
  splitExpense,
  suggestions,
  validateSettlement,
} from "./money.ts";

export class ApiFailure extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export type Notice =
  | "Expense added"
  | "Expense updated"
  | "Expense deleted"
  | "Settlement recorded"
  | "Settlement deleted";
type Result = { id?: number };
export type Mutator = (
  status: number,
  action: (req: Request) => Result,
) => (req: Request, res: Response) => void;
export interface Notifications {
  status(memberId: number): Member["notification"];
  enqueue(
    groupId: number,
    members: number[],
    kind: Notice,
    event: string,
  ): void;
  mount(router: express.Router, mutate: Mutator): void;
}

export const missing = (name: string) =>
  new ApiFailure(404, "not_found", `${name} not found.`);
export function id(value: unknown, field: string) {
  const parsed =
    typeof value === "string" && /^[1-9]\d*$/.test(value)
      ? Number(value)
      : value;
  if (typeof parsed !== "number" || !Number.isSafeInteger(parsed) || parsed < 1)
    throw new InputError(field, "Choose a valid record.");
  return parsed;
}
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new InputError("body", "Send a JSON object.");
  return value as Record<string, unknown>;
}
function text(value: unknown, field: string, limit: number) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    [...value.trim()].length > limit
  )
    throw new InputError(
      field,
      `Enter ${field === "name" ? "a name" : "a description"} from 1 to ${limit} characters.`,
    );
  return value.trim();
}
const nameKey = (name: string) => name.normalize("NFC").toLowerCase();
export function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function dateInput(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value.startsWith("0000-")
  )
    throw new InputError("date", "Enter a valid calendar date.");
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    throw new InputError("date", "Enter a valid calendar date.");
  return value;
}
function settlementAmount(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^\d{1,17}(?:\.\d{1,2})?$/.test(value.trim())
  )
    throw new InputError(
      "amount",
      "Enter a positive amount with up to two decimal places.",
    );
  const [whole, fraction = ""] = value.trim().split(".");
  const result = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (result <= 0n || result > 9223372036854775807n)
    throw new InputError(
      "amount",
      "Enter a positive amount within the supported range.",
    );
  return result;
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a === b ? 0 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

export function createApp(db: DatabaseSync, notifications?: Notifications) {
  const app = express();
  app.disable("x-powered-by");
  const api = express.Router();
  app.use("/api", api);
  api.use(express.json({ limit: "64kb" }));
  api.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  const mutate: Mutator = (status, action) => (req, res) => {
    const key = req.get("Idempotency-Key");
    if (!key || !/^[\w-]{16,100}$/.test(key))
      throw new ApiFailure(
        400,
        "idempotency_key_required",
        "Provide a valid Idempotency-Key for each change.",
      );
    const fingerprint = createHash("sha256")
      .update(canonical([req.method, req.path, req.body]))
      .digest("hex");
    const result = transaction(db, () => {
      const previous = db
        .prepare(
          "SELECT fingerprint, status, response FROM idempotency_keys WHERE key = ?",
        )
        .get(key);
      if (previous) {
        if (previous.fingerprint !== fingerprint)
          throw new ApiFailure(
            409,
            "idempotency_conflict",
            "This submission key was already used for a different change.",
          );
        return {
          status: Number(previous.status),
          body: JSON.parse(String(previous.response)) as Result,
        };
      }
      const body = action(req);
      db.prepare("INSERT INTO idempotency_keys VALUES (?,?,?,?)").run(
        key,
        fingerprint,
        status,
        JSON.stringify(body),
      );
      return { status, body };
    });
    res.status(result.status).json(result.body);
  };
  function getGroup(req: Request) {
    const result = group(db, id(req.params.groupId, "groupId"));
    if (!result) throw missing("Group");
    return result;
  }
  function ensureName(groupId: number, name: string, except = 0) {
    if (
      db
        .prepare(
          "SELECT 1 FROM members WHERE group_id = ? AND name_key = ? AND id <> ?",
        )
        .get(groupId, nameKey(name), except)
    )
      throw new InputError(
        "name",
        "A member with this name already exists, including removed members.",
      );
  }
  function ensureRemovedZero(groupId: number) {
    const { members, net } = ledger(db, groupId);
    const member = members.find((m) => m.removedAt && net.get(m.id) !== 0n);
    if (member)
      throw new ApiFailure(
        409,
        "restore_member_first",
        `Restore ${member.name} before making this change. It would leave them with a non-zero balance.`,
      );
  }
  function notify(
    req: Request,
    groupId: number,
    members: number[],
    kind: Notice,
  ) {
    notifications?.enqueue(groupId, members, kind, req.get("Idempotency-Key")!);
  }

  api.get("/health", (_req, res) => res.json({ status: "ok" }));
  api.get("/groups", (_req, res) =>
    res.json({ groups: groups(db), mailEnabled: !!notifications }),
  );
  api.post(
    "/groups",
    mutate(201, (req) => {
      const name = text(object(req.body).name, "name", 50);
      return {
        id: Number(
          db.prepare("INSERT INTO groups (name) VALUES (?)").run(name)
            .lastInsertRowid,
        ),
      };
    }),
  );
  api.get("/groups/:groupId", (req, res) => {
    const current = getGroup(req);
    const { members, expenses, settlements, net } = ledger(db, current.id);
    const detail: Ledger = {
      ...current,
      expenses,
      settlements,
      members: members.map((m) => ({
        ...m,
        balance: String(net.get(m.id)!),
        notification: notifications?.status(m.id),
      })),
      suggestions: suggestions(net).map((p) => ({
        ...p,
        paise: String(p.paise),
      })),
      mailEnabled: !!notifications,
    };
    res.json(detail);
  });
  api.patch(
    "/groups/:groupId",
    mutate(200, (req) => {
      const { id: groupId } = getGroup(req);
      db.prepare("UPDATE groups SET name = ? WHERE id = ?").run(
        text(object(req.body).name, "name", 50),
        groupId,
      );
      return { id: groupId };
    }),
  );
  api.delete(
    "/groups/:groupId",
    mutate(200, (req) => {
      db.prepare("DELETE FROM groups WHERE id = ?").run(getGroup(req).id);
      return {};
    }),
  );

  api.post(
    "/groups/:groupId/members",
    mutate(201, (req) => {
      const { id: groupId } = getGroup(req);
      const name = text(object(req.body).name, "name", 50);
      ensureName(groupId, name);
      return {
        id: Number(
          db
            .prepare(
              "INSERT INTO members (group_id, name, name_key) VALUES (?,?,?)",
            )
            .run(groupId, name, nameKey(name)).lastInsertRowid,
        ),
      };
    }),
  );
  function getMember(req: Request, groupId: number) {
    const memberId = id(req.params.memberId, "memberId");
    const member = db
      .prepare(
        "SELECT id, removed_at AS removedAt FROM members WHERE group_id = ? AND id = ?",
      )
      .get(groupId, memberId);
    if (!member) throw missing("Member");
    return { id: memberId, removedAt: member.removedAt };
  }
  api.patch(
    "/groups/:groupId/members/:memberId",
    mutate(200, (req) => {
      const { id: groupId } = getGroup(req),
        member = getMember(req, groupId);
      const name = text(object(req.body).name, "name", 50);
      ensureName(groupId, name, member.id);
      db.prepare("UPDATE members SET name = ?, name_key = ? WHERE id = ?").run(
        name,
        nameKey(name),
        member.id,
      );
      return { id: member.id };
    }),
  );
  api.delete(
    "/groups/:groupId/members/:memberId",
    mutate(200, (req) => {
      const { id: groupId } = getGroup(req),
        member = getMember(req, groupId);
      if (ledger(db, groupId).net.get(member.id) !== 0n)
        throw new ApiFailure(
          409,
          "member_has_balance",
          "Settle this member’s balance before removing them.",
        );
      if (!member.removedAt)
        db.prepare("UPDATE members SET removed_at = ? WHERE id = ?").run(
          new Date().toISOString(),
          member.id,
        );
      return { id: member.id };
    }),
  );
  api.post(
    "/groups/:groupId/members/:memberId/restore",
    mutate(200, (req) => {
      const { id: groupId } = getGroup(req),
        member = getMember(req, groupId);
      db.prepare("UPDATE members SET removed_at = NULL WHERE id = ?").run(
        member.id,
      );
      return { id: member.id };
    }),
  );

  function saveExpense(req: Request, edit: boolean) {
    const { id: groupId } = getGroup(req);
    const previous = ledger(db, groupId);
    const before = edit
      ? previous.expenses.find(
          (e) => e.id === id(req.params.expenseId, "expenseId"),
        )
      : undefined;
    if (edit && !before) throw missing("Expense");
    const body = object(req.body);
    const description = text(body.description, "description", 100);
    const paise = decimal(body.amount, "amount", undefined, 1);
    const date = dateInput(
      body.date === undefined ? (before?.date ?? today()) : body.date,
    );
    const payerId = id(body.payerId, "payerId");
    if (
      body.split !== "equal" &&
      body.split !== "exact" &&
      body.split !== "percentage"
    )
      throw new InputError("split", "Choose a split type.");
    const split: Split = body.split;
    const payer = previous.members.find((m) => m.id === payerId);
    if (!payer || (payer.removedAt && before?.payerId !== payerId))
      throw new InputError("payerId", "Choose an active member as payer.");
    if (!Array.isArray(body.participants))
      throw new InputError("participants", "Choose at least one participant.");
    const members = new Map(previous.members.map((m) => [m.id, m]));
    const oldShares = new Set(before?.shares.map((s) => s.memberId));
    const participants = body.participants.map((item) => {
      const entry = object(item);
      const memberId = id(entry.memberId, "participants"),
        member = members.get(memberId);
      if (!member || (member.removedAt && !oldShares.has(memberId)))
        throw new InputError(
          "participants",
          "Choose active members as new participants.",
        );
      return { memberId, value: entry.value };
    });
    const shares = splitExpense(paise, split, participants);
    let expenseId: number;
    if (before) {
      expenseId = before.id;
      db.prepare(
        "UPDATE expenses SET payer_id = ?, description = ?, date = ?, paise = ?, split = ? WHERE id = ?",
      ).run(payerId, description, date, paise, split, expenseId);
      db.prepare("DELETE FROM expense_shares WHERE expense_id = ?").run(
        expenseId,
      );
    } else {
      expenseId = Number(
        db
          .prepare(
            "INSERT INTO expenses (group_id,payer_id,description,date,paise,split) VALUES (?,?,?,?,?,?)",
          )
          .run(groupId, payerId, description, date, paise, split)
          .lastInsertRowid,
      );
    }
    const insert = db.prepare("INSERT INTO expense_shares VALUES (?,?,?,?,?)");
    for (const share of shares)
      insert.run(
        groupId,
        expenseId,
        share.memberId,
        share.paise,
        share.basis ?? null,
      );
    ensureRemovedZero(groupId);
    notify(
      req,
      groupId,
      [
        payerId,
        ...shares.map((s) => s.memberId),
        ...(before
          ? [before.payerId, ...before.shares.map((s) => s.memberId)]
          : []),
      ],
      before ? "Expense updated" : "Expense added",
    );
    return { id: expenseId };
  }
  api.post(
    "/groups/:groupId/expenses",
    mutate(201, (req) => saveExpense(req, false)),
  );
  api.patch(
    "/groups/:groupId/expenses/:expenseId",
    mutate(200, (req) => saveExpense(req, true)),
  );
  api.delete(
    "/groups/:groupId/expenses/:expenseId",
    mutate(200, (req) => {
      const { id: groupId } = getGroup(req),
        expenseId = id(req.params.expenseId, "expenseId");
      const expense = ledger(db, groupId).expenses.find(
        (e) => e.id === expenseId,
      );
      if (!expense) throw missing("Expense");
      db.prepare("DELETE FROM expenses WHERE id = ?").run(expenseId);
      ensureRemovedZero(groupId);
      notify(
        req,
        groupId,
        [expense.payerId, ...expense.shares.map((s) => s.memberId)],
        "Expense deleted",
      );
      return {};
    }),
  );
  api.post(
    "/groups/:groupId/settlements",
    mutate(201, (req) => {
      const { id: groupId } = getGroup(req),
        body = object(req.body);
      const { members, net } = ledger(db, groupId);
      const from = id(body.from, "from"),
        to = id(body.to, "to"),
        paise = settlementAmount(body.amount);
      for (const [field, memberId] of [
        ["from", from],
        ["to", to],
      ] as const) {
        if (!members.some((m) => m.id === memberId && !m.removedAt))
          throw new InputError(field, "Choose an active member.");
      }
      validateSettlement(net, { from, to, paise });
      const settlementId = Number(
        db
          .prepare(
            "INSERT INTO settlements (group_id,sender_id,recipient_id,paise,recorded_at) VALUES (?,?,?,?,?)",
          )
          .run(groupId, from, to, paise, new Date().toISOString())
          .lastInsertRowid,
      );
      notify(req, groupId, [from, to], "Settlement recorded");
      return { id: settlementId };
    }),
  );
  api.delete(
    "/groups/:groupId/settlements/:settlementId",
    mutate(200, (req) => {
      const { id: groupId } = getGroup(req),
        settlementId = id(req.params.settlementId, "settlementId");
      const payment = ledger(db, groupId).settlements.find(
        (s) => s.id === settlementId,
      );
      if (!payment) throw missing("Settlement");
      db.prepare("DELETE FROM settlements WHERE id = ?").run(settlementId);
      ensureRemovedZero(groupId);
      notify(req, groupId, [payment.from, payment.to], "Settlement deleted");
      return {};
    }),
  );
  if (notifications) notifications.mount(api, mutate);
  else
    api.post(
      [
        "/groups/:groupId/members/:memberId/notifications",
        "/notifications/confirm",
        "/notifications/unsubscribe",
      ],
      () => {
        throw new ApiFailure(
          503,
          "notifications_unavailable",
          "Email notifications are not configured.",
        );
      },
    );
  api.use(() => {
    throw missing("Route");
  });
  api.use(apiError);
  return app;
}

const apiError: ErrorRequestHandler = (error, _req, res, _next) => {
  void _next;
  if (error instanceof InputError)
    res.status(422).json({
      error: {
        code: "invalid_input",
        message: error.message,
        fields: { [error.field]: error.message },
      },
    });
  else if (error instanceof ApiFailure)
    res
      .status(error.status)
      .json({ error: { code: error.code, message: error.message } });
  else if (error.status === 400 || error.status === 413 || error.status === 415)
    res.status(error.status).json({
      error: {
        code: "invalid_body",
        message: "Send a valid JSON request within the size limit.",
      },
    });
  else {
    console.error("SplitEasy encountered an unexpected API error.");
    res.status(500).json({
      error: {
        code: "internal_error",
        message: "Something went wrong. Please try again.",
      },
    });
  }
};
