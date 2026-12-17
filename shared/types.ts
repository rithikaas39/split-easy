export type Group = {
  id: number;
  name: string;
  memberCount: number;
  expenseCount: number;
};
export type Split = "equal" | "exact" | "percentage";
export type Member = {
  id: number;
  name: string;
  removedAt: string | null;
  balance: string;
  notification?: { status: "pending" | "active"; address: string };
};
export type Expense = {
  id: number;
  description: string;
  date: string;
  payerId: number;
  paise: number;
  split: Split;
  shares: { memberId: number; paise: number; basis: number | null }[];
};
export type Payment = { from: number; to: number; paise: string };
export type Settlement = Payment & { id: number; recordedAt: string };
export type Ledger = Group & {
  members: Member[];
  expenses: Expense[];
  settlements: Settlement[];
  suggestions: Payment[];
  mailEnabled: boolean;
};
export type ApiError = {
  code: string;
  message: string;
  fields?: Record<string, string>;
};
