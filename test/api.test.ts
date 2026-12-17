import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { Ledger } from "../shared/types.ts";
import { openDatabase } from "../server/db.ts";
import { client } from "./http.ts";

export async function fixture(t: TestContext) {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const api = await client(t, db);
  const {
    data: { id },
  } = await api("POST", "/groups", { name: "Friends" });
  const path = `/groups/${id}`;
  const members = [];
  for (const name of ["A", "B", "C"])
    members.push((await api("POST", `${path}/members`, { name })).data.id);
  const [a, b, c] = members;
  const expense = {
    description: "Dinner",
    amount: "100",
    date: "2026-07-15",
    payerId: a,
    participants: [c, b, a].map((memberId) => ({ memberId })),
    split: "equal",
  };
  const details = async () => (await api<Ledger>("GET", path)).data;
  return { api, path, a, b, c, expense, details };
}

test("health endpoint returns JSON before any groups exist", async (t) => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const api = await client(t, db);
  assert.deepEqual(await api("GET", "/health"), {
    status: 200,
    data: { status: "ok" },
  });
});

test("validates names, group scoping, dates, amounts and participant input", async (t) => {
  const { api, path, b, expense } = await fixture(t);
  for (const name of ["", "x".repeat(51), " a "]) {
    const response = await api("POST", `${path}/members`, { name });
    assert.equal(response.status, 422);
    assert.ok(response.data.error?.fields?.name);
  }
  assert.equal(
    (await api("PATCH", `${path}/members/${b}`, { name: "  Bee  " })).status,
    200,
  );
  const {
    data: { id: other },
  } = await api("POST", "/groups", { name: "Other" });
  const {
    data: { id: outsider },
  } = await api("POST", `/groups/${other}/members`, { name: "A" });
  for (const patch of [
    { payerId: outsider },
    { date: "2026-02-30" },
    { amount: "10000000.01" },
    { description: "a".repeat(101) },
    { participants: [] },
    { participants: [{ memberId: outsider }] },
    { split: "percentage", participants: [{ memberId: b, value: "99" }] },
  ]) {
    const response = await api("POST", `${path}/expenses`, {
      ...expense,
      ...patch,
    });
    assert.equal(response.status, 422);
    assert.equal(response.data.error?.code, "invalid_input");
  }
  assert.equal(
    (await api("PATCH", `${path}/members/${outsider}`, { name: "Cross group" }))
      .status,
    404,
  );
});

test("member removal and restoration preserve history and roll back incompatible changes", async (t) => {
  const { api, path, a, b, expense, details } = await fixture(t);
  const member = `${path}/members/${b}`;
  const {
    data: { id: entry },
  } = await api("POST", `${path}/expenses`, expense);
  assert.equal(
    (await api("DELETE", member)).data.error?.code,
    "member_has_balance",
  );
  assert.equal(
    (
      await api("POST", `${path}/settlements`, {
        from: b,
        to: a,
        amount: "33.34",
      })
    ).status,
    422,
  );
  const {
    data: { id: paid },
  } = await api("POST", `${path}/settlements`, {
    from: b,
    to: a,
    amount: "33.33",
  });
  assert.equal((await api("DELETE", member)).status, 200);
  assert.equal(
    (await api("POST", `${path}/members`, { name: "b" })).status,
    422,
  );
  const detail = await details();
  assert.ok(detail.members.find((m) => m.id === b)?.removedAt);
  assert.equal(
    detail.expenses[0].shares.find((s) => s.memberId === b)?.paise,
    3333,
  );
  assert.equal((await api("POST", `${path}/expenses`, expense)).status, 422);
  const edit = `${path}/expenses/${entry}`;
  assert.equal(
    (await api("PATCH", edit, { ...expense, description: "Updated dinner" }))
      .status,
    200,
  );
  for (const result of [
    await api("PATCH", edit, { ...expense, amount: "200" }),
    await api("DELETE", edit),
    await api("DELETE", `${path}/settlements/${paid}`),
  ]) {
    assert.equal(result.status, 409);
    assert.equal(result.data.error?.code, "restore_member_first");
  }
  const unchanged = await details();
  assert.equal(unchanged.expenses[0].paise, 10000);
  assert.equal(unchanged.settlements.length, 1);
  assert.equal((await api("POST", `${member}/restore`)).status, 200);
  assert.equal((await api("DELETE", edit)).status, 200);
  assert.equal(
    (await api("DELETE", `${path}/settlements/${paid}`)).status,
    200,
  );
  assert.equal((await api("DELETE", path)).status, 200);
  assert.equal((await api("GET", path)).status, 404);
});

test("duplicate submissions replay after later changes; conflicting keys are rejected", async (t) => {
  const { api, path, expense, details } = await fixture(t);
  const key = randomUUID();
  const results = await Promise.all([
    api("POST", `${path}/expenses`, expense, key),
    api("POST", `${path}/expenses`, expense, key),
  ]);
  assert.deepEqual(results[0], results[1]);
  assert.equal(results[0].status, 201);
  assert.equal((await details()).expenses.length, 1);
  assert.equal(
    (
      await api(
        "POST",
        `${path}/expenses`,
        { ...expense, description: "Different" },
        key,
      )
    ).data.error?.code,
    "idempotency_conflict",
  );
  const entry = results[0].data.id;
  assert.equal((await api("DELETE", `${path}/expenses/${entry}`)).status, 200);
  assert.deepEqual(
    await api("POST", `${path}/expenses`, expense, key),
    results[0],
  );
  assert.equal((await details()).expenses.length, 0);
});

test("sorts by date and insertion order; payer may be outside the split", async (t) => {
  const { api, path, b, expense, details } = await fixture(t);
  const entries = [
    { date: "2026-06-01", description: "Older" },
    { date: "2026-08-01", description: "Newer" },
    { date: "2026-08-01", description: "Newest on same day" },
  ];
  for (const entry of entries)
    assert.equal(
      (
        await api("POST", `${path}/expenses`, {
          ...expense,
          ...entry,
          participants: [{ memberId: b }],
        })
      ).status,
      201,
    );
  const result = await details();
  assert.deepEqual(
    result.expenses.map((e) => e.description),
    entries.map((e) => e.description).reverse(),
  );
  assert.deepEqual(
    result.members.map((m) => m.balance),
    ["30000", "-30000", "0"],
  );
  assert.equal((await api("DELETE", path)).status, 200);
});

test("SQLite database keeps group and idempotency state across reopen", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "spliteasy-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "ledger.sqlite"),
    key = randomUUID();
  let db = openDatabase(path);
  const first = await client(t, db);
  const added = await first("POST", "/groups", { name: "Persistent" }, key);
  db.close();
  db = openDatabase(path);
  t.after(() => db.close());
  const second = await client(t, db);
  assert.equal(
    (await second<Ledger>("GET", `/groups/${added.data.id}`)).data.name,
    "Persistent",
  );
  assert.deepEqual(
    await second("POST", "/groups", { name: "Persistent" }, key),
    added,
  );
});
