![WalletWise](logo.png)

# Development guide

How to run, test and change WalletWise on your own machine.

## What you need

- Node 22 and pnpm 10 (`corepack enable` gives you pnpm)
- PostgreSQL 17, from Docker or Homebrew
- For the APK: JDK 21 and the Android SDK
- For infra work: Terraform or OpenTofu

## First run

```bash
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
docker compose -f infra/docker-compose.yml up -d
pnpm --filter @money-tracker/api db:migrate
pnpm --filter @money-tracker/api db:seed
pnpm dev:api     # http://localhost:4000
pnpm dev:web     # http://localhost:5173
```

No Docker? Install PostgreSQL with Homebrew, create a `money` user and a `money_tracker` database, and point `DATABASE_URL` in `apps/api/.env` at it.

The web app works on its own with data on the device. Sign in from More to sync with the API.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm test` | All tests in every package |
| `pnpm typecheck` | TypeScript across the repo |
| `pnpm lint` | ESLint |
| `pnpm build` | Builds shared, API and web |
| `pnpm --filter @money-tracker/api worker` | Run the alert and Gmail worker |
| `pnpm --filter @money-tracker/api worker:once` | One pass, then exit |
| `pnpm --filter @money-tracker/api db:generate` | After editing `schema.prisma` |

## Environment variables

API (`apps/api/.env`):

| Variable | Needed | What it is |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `JWT_SECRET` | Yes | 32 or more characters. `openssl rand -base64 48` |
| `CORS_ORIGINS` | Yes | Comma separated websites allowed to call the API |
| `PORT` | No | Default 4000 |
| `TEST_DATABASE_URL` | For tests | A throwaway database. API tests are skipped without it |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | For alerts | `npx web-push generate-vapid-keys` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | For Gmail | See [Gmail setup](google-setup.md) |
| `TOKEN_ENC_KEY` | For Gmail | 32 random bytes in base64. `openssl rand -base64 32` |
| `WEB_APP_URL` | For Gmail and reset links | Where the browser returns after connecting, and where password reset links point |
| `MAIL_FROM`, `MAIL_REGION`, `SES_ACCESS_KEY_ID`, `SES_SECRET_ACCESS_KEY` | For reset emails | Send through AWS SES. Leave them out locally: the reset link is printed in the API console instead. In production without them, no mail is sent |

Web (`apps/web/.env`):

| Variable | What it does |
| --- | --- |
| `VITE_API_URL` | The API address |
| `VITE_SITE_URL` | The public website address. The build writes it into `index.html`, `sitemap.xml`, `robots.txt` and the llms files, so going live on a domain is one setting |
| `VITE_APK_URL` | Where the Android APK download lives, for example a GitHub release link. Defaults to `/downloads/walletwise.apk` |

Never commit `.env` files.

## Tests

- `packages/shared`: money, SMS parser, email parser, duplicate rules, cycle maths.
- `apps/api`: integration tests against a **real PostgreSQL** database, covering auth, every route, sync, SMS ingest, push, budget alerts and Gmail (with a fake Google). Set `TEST_DATABASE_URL` and they run with the rest.
- `apps/web`: the sync client.

CI runs lint, typecheck, tests with a Postgres service, build, a dependency audit and an APK build on every pull request.

## Working on the Android app

```bash
pnpm --filter @money-tracker/web build
pnpm --filter @money-tracker/android sync
cd apps/android/android && ./gradlew assembleDebug
```

On a Mac with Homebrew:

```bash
brew install openjdk@21
brew install --cask android-commandlinetools
export JAVA_HOME=/opt/homebrew/opt/openjdk@21
export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
sdkmanager --licenses
sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0"
echo "sdk.dir=$ANDROID_HOME" > apps/android/android/local.properties
```

The APK appears at `apps/android/android/app/build/outputs/apk/debug/app-debug.apk`. The native code is in `apps/android/android/app/src/main/java/club/microsoftinnovations/moneytracker`:

| File | Job |
| --- | --- |
| `SmsReaderPlugin.kt` | Capacitor plugin: read history, start and stop listening, hand over queued messages |
| `SmsReceiver.kt` | Hears new SMS and keeps only bank senders |
| `SmsStore.kt` | Small private on phone queue. Emptied when the app reads it |

## Icons and splash screens

The app icon files are made from `apps/web/public/icon-512.png` (the mark on the dark tile `#0A0B09`). To redo them on a Mac, `sips` does it with no extra tools:

```bash
# iPhone icon and the Android maskable icon (extra margin)
sips -z 180 180 apps/web/public/icon-512.png --out apps/web/public/apple-touch-icon.png
sips -z 410 410 apps/web/public/icon-512.png --out /tmp/m.png
sips --padToHeightWidth 512 512 --padColor 0A0B09 /tmp/m.png --out apps/web/public/icon-maskable-512.png
```

The Android launcher icons and splash screens are in `apps/android/android/app/src/main/res` at every density, built the same way. `apps/web/src/platform.test.ts` fails if a file goes missing or changes size.

## Rules for changing the code

- API changes start in `packages/shared`. The API and apps follow.
- Money is integer paise. No floats, ever.
- Keep Android backup off (`allowBackup="false"`). The queue of bank messages on the phone must never be backed up.
- Every input is validated with Zod. Every query is scoped to the signed in user.
- Jobs and sync must be safe to run twice.
- New banks are data (`smsRuleSchema` rules and the email domain list), not code. Keep patterns short.
- Unclear captures go to review. Never save on a guess, never drop silently.
- No direct pushes to `main`. A pull request needs one review and green CI.
- Docs and README use plain words and no em dashes.
