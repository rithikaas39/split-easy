# SplitEasy

SplitEasy is a shared Indian-rupee expense ledger for friends. Record costs, split them fairly, and keep track of payments made outside the app. It doesn't move money or require an account.

## Quick start

Use Node.js 22.13+ and npm. Tested with Node.js 22.23.2.

```sh
npm ci
npm run db:setup
npm run db:seed    # Optional: add the fictional Goa weekend group once
npm run build
npm start
```

Open `http://localhost:3000`. `npm run dev` is shorthand for build and start; rebuild after changing the frontend. Express serves both the React app and the REST API. The SQLite schema is initialized automatically on start; `db:setup` initializes it without running the app. The default database is `data/spliteasy.sqlite`. Use a persistent local directory for this file, keep it out of Git, and stop the app before copying the database for backup. The seed is repeatable, refuses to run with `NODE_ENV=production`, and does not send email.

```sh
npm test              # Unit tests and HTTP API tests with isolated SQLite
npm run typecheck
npm run lint
npm run format:check
npm run build
```

## Configuration

Set environment variables in the shell before starting the app. `.env.example` lists them; the app does not automatically load `.env` files.

| Variable            | Default or purpose                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------- |
| `PORT`              | `3000`; Express binds to `0.0.0.0`.                                                                           |
| `DATABASE_PATH`     | `data/spliteasy.sqlite`; `:memory:` is for disposable sessions only.                                          |
| `WEB_DIST`          | `dist`; folder created by `npm run build`.                                                                    |
| `MAIL_DISABLED`     | Set to `1` to disable mail even if SMTP is configured. Preview sets this.                                     |
| `SMTP_URL`          | Optional SMTP connection URL. Use `smtps://` or an `smtp://` server supporting STARTTLS.                      |
| `SMTP_FROM`         | Sender address accepted by your SMTP service.                                                                 |
| `APP_BASE_URL`      | Browser-accessible app origin for links, e.g. the HTTPS origin used by your group.                            |
| `MAIL_TOKEN_SECRET` | Stable random secret of at least 32 characters. Generate one with `openssl rand -hex 32` and keep it private. |

On the Members screen, use the envelope button to request an opt-in. The recipient must confirm their address; consent is not a sign-in. Only opted-in, active members involved in an expense or settlement change receive a notification. Messages include the change type, not names, descriptions, balances, or amounts. Unsubscribing stops mail to that address for the group. Confirmation links expire after 24 hours. A failed delivery is retried separately from the ledger change; notification delivery is not guaranteed. Rotating `MAIL_TOKEN_SECRET` invalidates newly generated unsubscribe links for existing subscriptions; keep the secret stable or have recipients unsubscribe using existing links and opt in again.

## REST API

Paths below are relative to `/api`. Send JSON with `Content-Type: application/json`. Every mutation requires a unique `Idempotency-Key` (16–100 letters, digits, underscores or hyphens). Retry the same request with the same key after a connection failure. Reusing a key for a different request returns `409`. Mutations return `{ "id": 1 }` for a created or updated record, or `{}` for other successful actions. Group detail contains members, expenses and their shares, settlements, derived balances, and suggested payments.

| Method             | Path                                                   | Body or description                                                               |
| ------------------ | ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| GET, POST          | `/groups`                                              | List groups; create with `{ "name": "Friends" }`.                                 |
| GET, PATCH, DELETE | `/groups/:groupId`                                     | Read the ledger, rename with `{ "name": "Friends" }`, or delete the entire group. |
| POST               | `/groups/:groupId/members`                             | Add with `{ "name": "Asha" }`.                                                    |
| PATCH, DELETE      | `/groups/:groupId/members/:memberId`                   | Rename with `{ "name": "Asha" }` or remove a zero-balance member.                 |
| POST               | `/groups/:groupId/members/:memberId/restore`           | Restore a removed member.                                                         |
| POST               | `/groups/:groupId/expenses`                            | Create an expense.                                                                |
| PATCH, DELETE      | `/groups/:groupId/expenses/:expenseId`                 | Replace editable expense fields or delete the expense.                            |
| POST               | `/groups/:groupId/settlements`                         | Record `{ "from": 2, "to": 1, "amount": "20.00" }`.                               |
| DELETE             | `/groups/:groupId/settlements/:settlementId`           | Delete a recorded payment.                                                        |
| POST               | `/groups/:groupId/members/:memberId/notifications`     | Request opt-in with `{ "email": "person@example.test" }`.                         |
| POST               | `/notifications/confirm`, `/notifications/unsubscribe` | Submit `{ "token": "…" }` from an email link.                                     |

Expense example:

```json
{
  "description": "Dinner",
  "amount": "100.00",
  "date": "2025-02-16",
  "payerId": 1,
  "split": "equal",
  "participants": [{ "memberId": 1 }, { "memberId": 2 }, { "memberId": 3 }]
}
```

For `exact` and `percentage`, include a decimal string `value` for each participant, e.g. `{ "memberId": 2, "value": "33.33" }`. Dates use `YYYY-MM-DD`. Expense paise and percentage basis points are integers; balances and payment paise are sent as integer strings to preserve precision. Validation errors return HTTP `422` and an error object such as `{ "error": { "code": "invalid_input", "message": "Choose a valid record.", "fields": { "payerId": "Choose a valid record." } } }`. Missing resources return `404`, conflicts with ledger rules return `409`, and disabled email returns `503`.

## Rules and assumptions

- This is one shared instance for trusted friends. Anyone with access can see and change every group; email confirmation grants no account or access rights. Use fictional data in public previews.
- Group and member names are trimmed and limited to 50 characters. Member names are case-insensitive within a group, including removed members. Historical entries show current member names.
- Removed members retain their history and cannot join new expenses or settlements. An expense edit can retain a historical payer or participant, but an edit or deletion that would leave a removed member with a balance requires restoring them first. Deleting a group deletes its entire ledger.
- The UI defaults expenses to the user's local calendar day. API creation without a date uses the server's local day; editing without a date keeps the existing date. History sorts by expense date, then by insertion order, newest first.
- Money is computed as integer paise. Equal and percentage splits round down, then allocate leftover paise in member-addition order. A positive percentage is eligible even if its rounded-down amount is zero. Exact shares must sum to the original amount.
- Settlements use current balances, not historical ones. Suggestions clear debt without duplicate transfers, using at most one fewer payment than the number of non-zero balances. A settlement may be partial and cannot exceed either side's current balance.
