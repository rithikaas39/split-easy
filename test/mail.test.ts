import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { Ledger } from "../shared/types.ts";
import { openDatabase } from "../server/db.ts";
import { buildNotifications } from "../server/mail.ts";
import { client } from "./http.ts";

test("email requires consent, deduplicates address recipients and retries without exposing ledger details", async (t) => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  let now = 100_000,
    fail = false;
  const mail: { to: string; subject: string; text: string }[] = [];
  const notifications = buildNotifications(db, {
    baseUrl: "https://example.test",
    secret: "test-only-secret-unused-by-any-real-service",
    now: () => now,
    send: async (message) => {
      if (fail) throw new Error("Temporary failures");
      mail.push(message);
    },
  });
  const api = await client(t, db, notifications);
  const {
    data: { id: group },
  } = await api("POST", "/groups", { name: "Private group" });
  const path = `/groups/${group}`;
  const [a, b, c] = await Promise.all(
    ["Private A", "Private B", "Private C"].map(
      async (name) => (await api("POST", `${path}/members`, { name })).data.id,
    ),
  );
  const signup = (memberId: number, email: string) =>
    api("POST", `${path}/members/${memberId}/notifications`, { email });
  const details = async () => (await api<Ledger>("GET", path)).data;
  const expense = {
    description: "Private dinner",
    amount: "100",
    payerId: a,
    split: "equal",
    participants: [a, b, c].map((memberId) => ({ memberId })),
  };
  assert.equal((await signup(a, "alice@example.test")).status, 202);
  assert.equal((await signup(a, "other@example.test")).status, 429);
  assert.equal((await signup(b, "ALICE@example.test")).status, 202);
  assert.equal((await signup(c, "unknown@example.test")).status, 202);
  const pending = (await details()).members.find(
    (m) => m.id === a,
  )?.notification;
  assert.deepEqual(pending, { status: "pending", address: "a•••@e•••" });
  assert.equal((await api("POST", `${path}/expenses`, expense)).status, 201);
  assert.equal(await notifications.deliver(), 3);
  const confirmed = mail.filter((m) => m.to === "alice@example.test");
  assert.equal(confirmed.length, 2);
  const code = (text: string, kind: string) => {
    const match = text.match(new RegExp(`/notifications/${kind}#([\\w-]{43})`));
    assert.ok(match);
    return match[1];
  };
  for (const message of confirmed) {
    const token = code(message.text, "confirm");
    assert.equal(
      (await api("POST", "/notifications/confirm", { token })).status,
      200,
    );
    assert.equal(
      (await api("POST", "/notifications/confirm", { token })).status,
      410,
    );
  }
  assert.equal(
    (await details()).members.find((m) => m.id === b)?.notification?.status,
    "active",
  );
  const key = randomUUID();
  const added = await api("POST", `${path}/expenses`, expense, key);
  assert.deepEqual(await api("POST", `${path}/expenses`, expense, key), added);
  assert.equal(
    (await api("POST", `${path}/expenses`, { ...expense, amount: "0" })).status,
    422,
  );
  fail = true;
  assert.equal(await notifications.deliver(), 0);
  assert.equal((await details()).expenses.length, 2);
  fail = false;
  assert.equal(await notifications.deliver(), 0);
  now += 60_000;
  assert.equal(await notifications.deliver(), 1);
  const notice = mail.at(-1)!;
  assert.equal(notice.to, "alice@example.test");
  assert.equal(notice.subject, "SplitEasy: Expense added");
  assert.doesNotMatch(notice.text, /Private|100|₹/);
  assert.equal(
    (await api("DELETE", `${path}/expenses/${added.data.id}`)).status,
    200,
  );
  assert.equal(
    (
      await api("POST", "/notifications/unsubscribe", {
        token: code(notice.text, "unsubscribe"),
      })
    ).status,
    200,
  );
  assert.equal(await notifications.deliver(), 0);
  assert.ok(
    (await details()).members.filter((m) => m.notification?.status === "active")
      .length === 0,
  );
  now += 86_400_000;
  const expired = mail.find((m) => m.to === "unknown@example.test")!;
  assert.equal(
    (
      await api("POST", "/notifications/confirm", {
        token: code(expired.text, "confirm"),
      })
    ).status,
    410,
  );
});

test("mail is unavailable by default without blocking ledger activity", async (t) => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const api = await client(t, db);
  const {
    data: { id: group },
  } = await api("POST", "/groups", { name: "Works offline" });
  const path = `/groups/${group}`;
  const {
    data: { id: member },
  } = await api("POST", `${path}/members`, { name: "A" });
  assert.equal(
    (
      await api("POST", `${path}/members/${member}/notifications`, {
        email: "a@example.test",
      })
    ).status,
    503,
  );
  const result = await api<Ledger>("GET", path);
  assert.equal(result.data.mailEnabled, false);
  assert.equal(result.data.members.length, 1);
});
