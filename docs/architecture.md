![WalletWise](logo.png)

# Architecture

How the pieces fit together. Read [Using WalletWise](features.md) first if you have not seen the app.

## The big picture

```mermaid
flowchart LR
  subgraph Clients
    W[Web app and installed PWA<br/>React, Dexie]
    A[Android APK<br/>Capacitor and Kotlin]
  end

  G[(Google<br/>Gmail API)]
  P[Browser push services]

  W & A -->|HTTPS and JWT| C[Caddy]

  subgraph LS[AWS Lightsail server, Docker Compose]
    C --> API[Fastify API]
    WK[Worker<br/>budget alerts, Gmail sync]
    API --> DB[(PostgreSQL)]
    WK --> DB
  end

  API <-->|OAuth, read only| G
  WK -->|read bank alerts| G
  WK -->|Web Push| P
  DB -.nightly dump.-> S3[(S3 backups)]

  AMP[AWS Amplify Hosting<br/>static site] -.serves.-> W
```

Three ideas drive the design:

1. **Local first.** The app works fully offline. The device is the first home of every entry, and the server catches up.
2. **One shared brain.** The parsing rules, money maths, duplicate rules, budget cycle maths and the API contract live in one package that the web app, the Android app and the API all import.
3. **Cheap.** One small server, one database, one static site. No managed services that bill by the hour.

## Code layout

```
apps/
  api/        Fastify API, Prisma schema and migrations, background worker
  web/        React app: landing site and dashboard in one build
  android/    Capacitor project and the Kotlin SMS plugin
packages/
  shared/     Contract, SMS parser, email parser, dedupe, cycle maths, categories
infra/        Docker Compose, Caddyfile, Terraform, backup and deploy scripts
docs/         This documentation, brand files, team plan PDF
```

```mermaid
flowchart TD
  shared[packages/shared<br/>TypeScript source]
  web[apps/web]
  api[apps/api]
  android[apps/android<br/>wraps the web build]
  web --> shared
  api --> shared
  android --> web
```

`packages/shared` is consumed as plain TypeScript source. API changes go through it first, so the API and the apps can never disagree about a shape.

## Tech stack

| Layer | Choice | Why |
| --- | --- | --- |
| Web app | React 19, Vite, TypeScript, Tailwind CSS 4 | Fast builds, one codebase for web and Android |
| UI | Base UI primitives in a shadcn style, Inter, Lucide icons, Recharts | Accessible parts that match the brand |
| Offline data | IndexedDB through Dexie | Local first storage that survives reloads |
| PWA | vite-plugin-pwa (Workbox) | Installable, offline shell, update flow |
| Android | Capacitor 8 and a Kotlin plugin | Same React code plus native SMS access |
| API | Fastify 5, Zod on every input | Small, fast and strict |
| Database | PostgreSQL 17, Prisma 6 | Real relations and migrations |
| Auth | Argon2id, 15 minute JWTs, rotating refresh tokens | Standard, safe defaults |
| Push | Web Push with VAPID keys (`web-push`) | Free, no Firebase needed for browsers |
| Gmail | Google OAuth Web client, `gmail.readonly` | Read only, no extra libraries |
| Hosting | AWS Lightsail, S3, Amplify Hosting | Flat, low cost |
| Infra as code | Terraform (OpenTofu works too) | Repeatable setup |
| Tests | Vitest, real PostgreSQL for API tests | Tests that match production |
| CI/CD | GitHub Actions | Lint, typecheck, tests, build, APK, deploys |

## Data model

```mermaid
erDiagram
  User ||--o{ Account : has
  User ||--o{ Transaction : owns
  User ||--o{ Budget : sets
  User ||--o{ Goal : sets
  User ||--o{ RefreshToken : holds
  User ||--o{ PushSubscription : registers
  User ||--o{ AlertSent : receives
  User ||--o| GmailConnection : connects
  Account ||--o{ Transaction : holds
  Category ||--o{ Transaction : labels
  Category ||--o{ Budget : limits

  User {
    uuid id
    string email
    string name
    int cycleStartDay
    int allowancePaise
  }
  Transaction {
    string id "made on the device"
    enum type "EXPENSE or INCOME"
    int amountPaise
    datetime occurredAt
    enum source "MANUAL SMS EMAIL SCAN"
    string refNo
    string last4
    bool needsReview
    int version
    datetime deletedAt
  }
  Budget {
    uuid id
    int limitPaise
    int version
  }
  AlertSent {
    string scope
    datetime cycleStart
    int threshold
  }
  GmailConnection {
    string email
    string refreshTokenEnc "AES-256-GCM"
    datetime syncedUntil
    bool needsReconnect
  }
```

Notes:

- **Amounts are integers in paise.** Rupees are only a display format.
- **Times are UTC** in the database. The server runs with `TZ=UTC` and shifts by the user's offset when it works out "today".
- **Deletes are soft** (`deletedAt`), so a deletion on one device reaches all the others through sync.
- **Built in categories** have no owner. Each user can add their own.
- `SmsRuleRow` stores bank parsing rules as data, so a new bank is a database update and not an app release.

## Sign in and sessions

```mermaid
sequenceDiagram
  participant App
  participant API
  participant DB

  App->>API: register or login
  API->>DB: Argon2id check, create tokens
  API-->>App: access token (15 min) and refresh token
  App->>API: requests with the access token
  Note over App,API: access token expires
  App->>API: refresh with the refresh token
  API->>DB: mark old token used, store new hash
  API-->>App: new access token and new refresh token
  Note over API,DB: an old refresh token used again ends every session for that user
```

- Passwords use Argon2id. Login takes the same time whether or not the email exists.
- Refresh tokens are stored as SHA-256 hashes and rotate on every use. **Reuse detection** means a stolen token that is replayed signs the thief and the owner out, and the owner logs in again.
- **Forgot password.** An emailed, single use link, described below.
- Auth routes allow 10 requests a minute. Everything else allows 120. Request bodies are capped at 100 KB. Responses carry security headers, and CORS only allows the known websites.

### Forgot password

```mermaid
sequenceDiagram
  participant App
  participant API
  participant DB
  participant SES as AWS SES
  participant Mail as Inbox

  App->>API: POST /auth/forgot with the email
  API-->>App: 204, always the same answer
  API->>DB: store the SHA-256 of a new token, 30 minute expiry
  API->>SES: send the link (in the background)
  SES->>Mail: link ending in #token=...
  Mail->>App: person opens /reset-password#token=...
  App->>API: POST /auth/reset with token and new password
  API->>DB: claim the link once, set Argon2id hash, revoke every refresh token
  API-->>App: 204
```

- The token is 32 random bytes. Only its hash is stored, so a copy of the database cannot reset anyone's password.
- The token sits after the `#` in the link, so it never reaches a server log or a Referer header.
- "Claim first": the link is marked used in one atomic step before the password changes, so two requests cannot both use it. A newer link replaces any older unused one.
- Asking is limited to one link a minute and three an hour per account, so nobody can flood an inbox. The answer never shows whether the email exists.
- A mail failure is logged and never shown to the caller. The reset page is public and not behind the device PIN.
- Mail goes through AWS SES with a key that can only send from one address. In development the link is printed in the API console instead.

## Offline first sync

```mermaid
sequenceDiagram
  participant UI
  participant DX as Dexie (device)
  participant API
  participant DB

  UI->>DX: save entry with a new UUID, mark unsynced
  Note over DX: works with no internet
  DX->>API: push unsynced changes
  API->>DB: write rules, version +1
  API-->>DX: accepted, duplicates, conflicts
  DX->>API: ask for changes since the cursor
  API-->>DX: everything newer, deletions included
  DX->>UI: screens update from local data
```

- Ids are made on the device, so a retried request can never create a second copy.
- The **server version number** settles conflicts when two devices edit the same entry. A phone clock never decides.
- **Duplicates:** the same bank reference number means the same payment, and the second is not kept. Same amount within five minutes without a reference is kept and flagged for review. Nothing is merged quietly.
- Every write path (sync, REST, SMS, Gmail) goes through one function, `upsertTransaction`, so these rules are the same everywhere.

## Capturing entries

### SMS on Android

```mermaid
sequenceDiagram
  participant Phone as SMS inbox
  participant K as Kotlin plugin
  participant JS as Shared parser
  participant API

  K->>Phone: read history, or hear a new message
  K->>K: keep only known bank sender IDs
  K->>JS: matching messages only
  JS->>JS: drop OTPs, promos, failed payments
  JS->>API: amount, merchant, last 4, reference
  Note over Phone,API: the raw text never leaves the phone
```

- `SmsReaderPlugin` imports history. `SmsReceiver` hears new messages, even when the app is closed, and puts bank ones in a small private queue (`SmsStore`) on the phone. The app drains the queue the next time it opens and the queue is cleared.
- The sender filter runs in Kotlin, so OTPs and personal chats never reach JavaScript.
- Parsing rules are data (`smsRuleSchema`) with length caps, to protect against slow regular expressions.
- Messages the parser cannot read are counted and never saved on a guess.

### Gmail

```mermaid
sequenceDiagram
  participant U as User
  participant App
  participant API
  participant Google

  U->>App: tap Connect Gmail
  App->>API: POST /gmail/connect
  API-->>App: Google sign in address with signed state
  App->>Google: browser goes to Google
  Google->>API: callback with a code
  API->>Google: trade code for a refresh token
  API->>API: encrypt token with AES-256-GCM, save
  API-->>App: back to the app
  loop every 30 minutes
    API->>Google: search bank domains since last sync
    API->>API: parse, discard text, save entries
  end
```

- Web application OAuth client, one scope: `gmail.readonly`. No service account, no Android client.
- Only mail from the bank domains listed in `packages/shared/src/email.ts` is searched. Email bodies are parsed and thrown away, never stored.
- Entry ids come from the Gmail message id, so syncing twice never doubles an entry. Unclear mail goes to review.
- While the Google project is in testing mode, tokens expire after 7 days and the app asks the user to reconnect.
- Setup steps are in [Gmail setup](google-setup.md).

## Budget alerts

```mermaid
flowchart TD
  T[Every 15 minutes] --> U[Users with a push target]
  U --> S[Spent in the current cycle<br/>overall and per category]
  S --> C{Crossed 50, 80 or 100 percent?}
  C -- no --> X[Nothing]
  C -- yes --> N{Already announced this cycle?}
  N -- yes --> X
  N -- no --> K[Claim it in AlertSent]
  K --> P[Send Web Push]
  P --> D{Delivered?}
  D -- yes --> Z[Done]
  D -- no --> R[Release the claim, retry next pass]
```

- Each threshold fires once per cycle. If spending jumps past two at once, only the highest is announced.
- The claim is made first and the send second, so two workers can never send twice. If nothing could be delivered, the claim is released so the next pass retries.
- Dead subscriptions (the browser answers 404 or 410) are removed.
- Alerts use India Standard Time for now because the server does not store a time zone per user yet.

## Security and privacy

- Passwords are hashed with Argon2id. Tokens are short lived and rotate.
- Every input is validated with Zod, with length caps on every text field.
- Every query is scoped to the signed in user. Someone else's id looks the same as a missing one.
- Raw SMS stays on the phone. Email bodies are never stored. Gmail refresh tokens are encrypted at rest and the key is not in the database.
- Secrets live in environment variables or are created on the server at first boot. They are never in git.
- Deleting an account removes all of its data and needs the password again.
- On Android, phone backup is switched off for the app, so the small queue of bank messages can never be copied to the cloud.

## Device PIN and sessions on the client

The Application PIN is a lock for one device, built in `PinGate.tsx`, `pin.ts` and `pinActivity.ts`.

- **What is stored.** A random salt and a PBKDF2 (SHA-256, 600,000 rounds) hash of the six digit PIN, in IndexedDB next to the wallet. The PIN itself is never stored. Comparisons are constant time. Wrong guesses double the wait, up to five minutes, and the count survives a reload.
- **When it locks.** After the chosen time without a tap, key or scroll, or when the app comes back after being hidden for that long. A short trip away (the camera, the photo picker, another tab) does not lock it. The monitor in `pinActivity.ts` is plain functions with their own tests.
- **What locking does.** The screen you were on is hidden and made unreachable (`inert`), not thrown away, so a half filled form is still there after unlock. A different account or a fresh sign in never gets the old page back.
- **Recovery.** "Forgot PIN" asks for the account email and password, proves it with a fresh login that is revoked right away, then sets a new PIN. Only the wallet's own account can do this.
- **Sessions.** Every sign in gets its own scope. Requests, syncs and the lock all check the scope, so a slow response from an old session is dropped. Token refresh is single file across tabs (`navigator.locks`). A stored session that cannot be read is treated as signed out.
- **Limit, on purpose.** This is a screen lock. The wallet in IndexedDB is not encrypted, so it does not stop someone with full access to the browser storage. The PIN dialog and the privacy page say so.

## Installable on every device

One build serves every platform. The pieces that make it install and behave like an app:

| Piece | File | Job |
| --- | --- | --- |
| Web app manifest | `vite.config.ts` | Name, standalone display, start on `/app`, icons, the Add expense shortcut |
| Icons | `public/icon-*.png`, `apple-touch-icon.png` | 192, 512, a separate maskable 512 for Android, 180 for iPhone |
| iPhone settings | `index.html` | Full screen mode, dark status bar, app title, no phone number detection, safe area padding |
| Service worker | generated by Workbox | Saves the app shell and icons for offline use, loads `push-sw.js` for notifications |
| Site address | `vite.config.ts` plugin | Writes the real address into the SEO files at build, from `VITE_SITE_URL` |
| Android shell | `apps/android` | Capacitor app named WalletWise with its own icon, splash and dark bars |

Details per device are on the [Platforms](platforms.md) page.

## Deployment shape

```mermaid
flowchart LR
  GH[GitHub Actions] -->|build image| GHCR[(GHCR)]
  GH -->|zip upload| AMP[Amplify Hosting]
  GH -->|ssh, compose pull and up| LS

  subgraph LS[Lightsail server]
    CA[Caddy<br/>HTTPS] --> API[api]
    API --> PG[(postgres)]
    WK[worker] --> PG
  end

  PG -.02:00 IST dump.-> S3[(S3, kept 30 days)]
  Budget[AWS Budgets alarm] -.email at 80 percent.-> Owner((Team))
```

Cost and steps are in [Deployment](deployment.md).
