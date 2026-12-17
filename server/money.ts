export const MAX_PAISE = 1_000_000_000;
import type { Split } from "../shared/types.ts";
export type Share = { memberId: number; paise: number; basis?: number };
export type Transfer = { from: number; to: number; paise: number | bigint };
export class InputError extends Error {
  constructor(
    public field: string,
    message: string,
  ) {
    super(message);
  }
}

export function decimal(
  value: unknown,
  field: string,
  max = MAX_PAISE,
  min = 0,
) {
  if (
    typeof value !== "string" ||
    !/^\d{1,8}(?:\.\d{1,2})?$/.test(value.trim())
  ) {
    throw new InputError(
      field,
      "Enter a number with up to two decimal places.",
    );
  }
  const [whole, fraction = ""] = value.trim().split(".");
  const units = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (units < min || units > max)
    throw new InputError(
      field,
      field === "amount"
        ? "Enter an amount from ₹0.01 to ₹1,00,00,000."
        : "Enter a value within the allowed range.",
    );
  return units;
}

export function splitExpense(
  paise: number,
  type: Split,
  participants: { memberId: number; value?: unknown }[],
): Share[] {
  if (
    !participants.length ||
    new Set(participants.map((p) => p.memberId)).size !== participants.length
  )
    throw new InputError(
      "participants",
      "Choose at least one participant, without duplicates.",
    );
  const ordered = [...participants].sort((a, b) => a.memberId - b.memberId);
  if (type === "exact") {
    const shares = ordered.map((p) => ({
      memberId: p.memberId,
      paise: decimal(p.value, "participants"),
    }));
    if (shares.reduce((sum, p) => sum + p.paise, 0) !== paise)
      throw new InputError(
        "participants",
        "Exact shares must total the expense amount.",
      );
    return shares;
  }
  const weights = ordered.map((p) =>
    type === "equal" ? 1 : decimal(p.value, "participants", 10_000),
  );
  const denominator = type === "equal" ? ordered.length : 10_000;
  if (weights.reduce((sum, n) => sum + n, 0) !== denominator)
    throw new InputError(
      "participants",
      "Percentages must total exactly 100%.",
    );
  const shares = ordered.map((p, i) => ({
    memberId: p.memberId,
    paise: Number((BigInt(paise) * BigInt(weights[i])) / BigInt(denominator)),
    ...(type === "percentage" ? { basis: weights[i] } : {}),
  }));
  let left = paise - shares.reduce((sum, p) => sum + p.paise, 0);
  for (let i = 0; left > 0 && i < shares.length; i++)
    if (weights[i] > 0) {
      shares[i].paise++;
      left--;
    }
  return shares;
}

export function balances(
  members: number[],
  expenses: { payerId: number; paise: number; shares: Share[] }[],
  settlements: Transfer[],
) {
  const result = new Map(members.map((id) => [id, 0n]));
  const add = (id: number, paise: number | bigint) =>
    result.set(id, result.get(id)! + BigInt(paise));
  for (const expense of expenses) {
    add(expense.payerId, expense.paise);
    for (const share of expense.shares) add(share.memberId, -share.paise);
  }
  for (const payment of settlements) {
    add(payment.from, payment.paise);
    add(payment.to, -payment.paise);
  }
  return result;
}

export function validateSettlement(
  balance: Map<number, bigint>,
  transfer: Transfer,
) {
  const { from, to, paise } = transfer;
  if (from === to || !balance.has(from) || !balance.has(to))
    throw new InputError("to", "Choose two different members.");
  if (balance.get(from)! >= 0n)
    throw new InputError("from", "The sender must owe money.");
  if (balance.get(to)! <= 0n)
    throw new InputError("to", "The recipient must be owed money.");
  if (
    paise <= 0 ||
    BigInt(paise) > -balance.get(from)! ||
    BigInt(paise) > balance.get(to)!
  )
    throw new InputError(
      "amount",
      "The settlement cannot exceed what the sender owes or what the recipient is owed.",
    );
}

export function suggestions(balance: Map<number, bigint>) {
  const ordered = [...balance].sort(([a], [b]) => a - b);
  const debts = ordered
    .filter(([, n]) => n < 0n)
    .map(([id, n]) => ({ id, remaining: -n }));
  const credits = ordered
    .filter(([, n]) => n > 0n)
    .map(([id, n]) => ({ id, remaining: n }));
  const payments: { from: number; to: number; paise: bigint }[] = [];
  for (let d = 0, c = 0; d < debts.length && c < credits.length;) {
    const debt = debts[d],
      credit = credits[c];
    const paise =
      debt.remaining < credit.remaining ? debt.remaining : credit.remaining;
    payments.push({ from: debt.id, to: credit.id, paise });
    debt.remaining -= paise;
    credit.remaining -= paise;
    if (!debt.remaining) d++;
    if (!credit.remaining) c++;
  }
  return payments;
}
