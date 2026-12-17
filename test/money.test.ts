import assert from "node:assert/strict";
import { test } from "node:test";
import {
  balances,
  decimal,
  splitExpense,
  suggestions,
  validateSettlement,
} from "../server/money.ts";

test("₹100 equal split uses member-addition order and yields zero-sum balances", () => {
  const shares = splitExpense(
    10000,
    "equal",
    [3, 1, 2].map((memberId) => ({ memberId })),
  );
  assert.deepEqual(
    shares.map((s) => s.paise),
    [3334, 3333, 3333],
  );
  const net = balances([1, 2, 3], [{ payerId: 1, paise: 10000, shares }], []);
  assert.deepEqual([...net.values()], [6666n, -3333n, -3333n]);
  assert.equal(
    [...net.values()].reduce((a, b) => a + b),
    0n,
  );
});

test("percent rounding skips zero weights but includes a positive weight rounded down to zero", () => {
  assert.deepEqual(
    splitExpense(
      1,
      "percentage",
      [0, 0.01, 99.99].map((n, i) => ({ memberId: i + 1, value: String(n) })),
    ).map((s) => s.paise),
    [0, 1, 0],
  );
  assert.throws(
    () => splitExpense(100, "percentage", [{ memberId: 1, value: "99.99" }]),
    /exactly 100/,
  );
});

test("exact splits preserve zero shares and validate totals and inputs", () => {
  assert.deepEqual(
    splitExpense(100, "exact", [
      { memberId: 2, value: "1" },
      { memberId: 1, value: "0" },
    ]).map((s) => s.paise),
    [0, 100],
  );
  assert.throws(
    () => splitExpense(100, "exact", [{ memberId: 1, value: "0.99" }]),
    /must total/,
  );
  assert.throws(() =>
    splitExpense(100, "exact", [{ memberId: 1, value: "-1" }]),
  );
  assert.throws(() => splitExpense(100, "equal", []));
  assert.throws(() =>
    splitExpense(100, "equal", [{ memberId: 1 }, { memberId: 1 }]),
  );
});

test("decimal parsing rejects unsupported precision, notation and range", () => {
  assert.equal(decimal("10000000.00", "amount", undefined, 1), 1000000000);
  assert.equal(decimal("0.01", "amount", undefined, 1), 1);
  for (const value of [1, "0.001", "1e3", "0", "-1", "10000000.01"])
    assert.throws(() => decimal(value, "amount", undefined, 1));
});

test("full and partial settlements respect both limits and change both balances", () => {
  const expenses = [
    {
      payerId: 1,
      paise: 100,
      shares: [
        { memberId: 2, paise: 70 },
        { memberId: 3, paise: 30 },
      ],
    },
  ];
  const members = [1, 2, 3];
  const net = balances(members, expenses, []);
  validateSettlement(net, { from: 2, to: 1, paise: 70 });
  assert.throws(() => validateSettlement(net, { from: 2, to: 1, paise: 71 }));
  assert.throws(() =>
    validateSettlement(
      new Map([
        [2, -80n],
        [1, 30n],
        [3, 50n],
      ]),
      { from: 2, to: 1, paise: 31 },
    ),
  );
  assert.throws(() => validateSettlement(net, { from: 1, to: 2, paise: 10 }));
  assert.deepEqual(
    [...balances(members, expenses, [{ from: 2, to: 1, paise: 25 }]).values()],
    [75n, -45n, -30n],
  );
});

test("suggestions net all debts in at most n minus one transfers", () => {
  const net = new Map([
    [1, -20n],
    [2, 30n],
    [3, -17n],
    [4, 7n],
    [5, 0n],
  ]);
  const payments = suggestions(net);
  assert.ok(payments.length <= 3);
  for (const { from, to, paise } of payments) {
    net.set(from, net.get(from)! + paise);
    net.set(to, net.get(to)! - paise);
  }
  assert.ok([...net.values()].every((n) => n === 0n));
  assert.deepEqual(suggestions(net), []);
});
