import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import type { ApiError } from "../shared/types.ts";
import { createApp, type Notifications } from "../server/api.ts";

export async function client(
  t: TestContext,
  db: DatabaseSync,
  notifications?: Notifications,
) {
  const server = createApp(db, notifications).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return async <T = { id: number; error?: ApiError }>(
    method: string,
    path: string,
    body?: unknown,
    key = randomUUID(),
  ) => {
    const response = await fetch(
      `http://127.0.0.1:${address.port}/api${path}`,
      {
        method,
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
    );
    return { status: response.status, data: (await response.json()) as T };
  };
}
