![WalletWise](logo.png)

# API reference

The API is a Fastify service. All routes live under `/api/v1`, speak JSON, and validate every input with Zod. The shapes are defined in `packages/shared/src/contracts.ts`, which the apps use too.

- **Base URL:** your API host, for example `https://1-2-3-4.sslip.io`. Locally `http://localhost:4000`.
- **Auth:** send `Authorization: Bearer <access token>`. Access tokens last 15 minutes. Use the refresh route to get a new one.
- **Errors:** `{ "error": "code" }`. A bad body gives `400 invalid_request` with the Zod issues.
- **Limits:** 120 requests a minute per client. Auth routes allow 10. Bodies are capped at 100 KB.
- **Money:** whole paise (integers). Times are ISO strings in UTC.

## Health

| Method | Path | Auth | What it does |
| --- | --- | --- | --- |
| GET | `/health` | No | Returns `{ "ok": true }`. Used by Docker and the deploy |

## Auth

| Method | Path | Auth | What it does |
| --- | --- | --- | --- |
| POST | `/api/v1/auth/register` | No | Creates an account with the four default accounts. Returns tokens |
| POST | `/api/v1/auth/login` | No | Logs in. Same answer for a wrong password and an unknown email |
| POST | `/api/v1/auth/refresh` | No | Trades a refresh token for new tokens. Reusing an old one ends every session |
| POST | `/api/v1/auth/logout` | No | Revokes the refresh token |
| POST | `/api/v1/auth/forgot` | No | Body `{ "email" }`. Always `204`, whether or not the account exists. Emails a one time link that works for 30 minutes. At most 3 links an hour per account |
| POST | `/api/v1/auth/reset` | No | Body `{ "token", "password" }`. Sets the new password, signs out every session and uses the link up. `400 invalid_or_expired_token` for a used, expired or made up token |

## Me

| Method | Path | Auth | What it does |
| --- | --- | --- | --- |
| GET | `/api/v1/me` | Yes | Your profile and settings |
| PUT | `/api/v1/me` | Yes | Update name, photo, allowance and cycle day |
| DELETE | `/api/v1/me` | Yes | Delete the account and all data. Needs the password. 5 a minute |
| GET | `/api/v1/export.csv` | Yes | All your transactions as CSV |

## Money data

| Method | Path | Auth | What it does |
| --- | --- | --- | --- |
| GET, POST | `/api/v1/accounts` | Yes | List or add accounts (cash, bank, UPI, wallet) |
| GET, POST | `/api/v1/categories` | Yes | Built in categories plus your own |
| GET | `/api/v1/transactions` | Yes | List with search and filters |
| POST | `/api/v1/transactions` | Yes | Create. The client supplies the UUID |
| PUT | `/api/v1/transactions/:id` | Yes | Edit. Uses the version to settle conflicts |
| DELETE | `/api/v1/transactions/:id` | Yes | Soft delete |
| GET, POST | `/api/v1/budgets` | Yes | List or create budgets |
| PUT, DELETE | `/api/v1/budgets/:id` | Yes | Edit or remove |
| GET, POST | `/api/v1/goals` | Yes | List or create goals |
| PUT, DELETE | `/api/v1/goals/:id` | Yes | Edit or remove |
| GET | `/api/v1/insights?tzOffset=-330` | Yes | Safe to spend, runway, category and weekday patterns, comparison with last cycle |

## Review

| Method | Path | Auth | What it does |
| --- | --- | --- | --- |
| GET | `/api/v1/review` | Yes | Entries waiting for a decision |
| POST | `/api/v1/review/:id` | Yes | Body `{ "decision": "accept" or "reject", "categoryId"? }` |

## Sync

| Method | Path | Auth | What it does |
| --- | --- | --- | --- |
| GET | `/api/v1/sync/changes?since=...` | Yes | Everything changed after the cursor, deletions included |
| POST | `/api/v1/sync/push` | Yes | Send local changes. Returns what was applied, duplicated or in conflict |

## SMS

| Method | Path | Auth | What it does |
| --- | --- | --- | --- |
| GET | `/api/v1/sms-rules` | Yes | Bank parsing rules as data. Supports `If-None-Match` |
| POST | `/api/v1/sms/ingest` | Yes | Parsed fields only. The schema has no field for message text |

## Push notifications

| Method | Path | Auth | What it does |
| --- | --- | --- | --- |
| GET | `/api/v1/push/key` | Yes | The public VAPID key. `404` when push is not configured |
| POST | `/api/v1/push/subscribe` | Yes | Register a browser (`webpush`) or device (`fcm`) |
| POST | `/api/v1/push/unsubscribe` | Yes | Remove one browser by its endpoint |

## Gmail

| Method | Path | Auth | What it does |
| --- | --- | --- | --- |
| GET | `/api/v1/gmail/status` | Yes | Configured, connected, email, last sync, needs reconnect |
| POST | `/api/v1/gmail/connect` | Yes | Returns the Google sign in address. `503` if Gmail is not configured |
| GET | `/api/v1/gmail/callback` | No | Google sends the browser here. The signed `state` says which user |
| POST | `/api/v1/gmail/sync` | Yes | Check for new bank alerts now |
| DELETE | `/api/v1/gmail` | Yes | Disconnect, cancel the token at Google and delete it here |

## Rules every write follows

All writes (sync, REST, SMS, Gmail) go through one function, so they agree:

- The id comes from the client or is derived from the source, so repeating a request never makes a second row.
- The **version** on the server settles conflicts, never a device clock.
- The same **reference number** is the same payment. The second one is reported as a duplicate.
- Same amount, same type, within **five minutes**, no reference match: kept, flagged `needsReview`, and the response says which entry it resembles.
