# Money Tracker

Personal finance PWA for hostel students (Team G, Microsoft Innovations Club, VIT Chennai). Original spec: `money-tracker-project-plan.md`. User-facing docs: `README.md`.

## Layout (pnpm workspaces)
- `apps/api`: Fastify 5 + Prisma 6 (PostgreSQL). Routes under `/api/v1`.
- `apps/web`: React 19 + Vite + Tailwind 4 + vite-plugin-pwa + Dexie. Static build, no SSR.
- `apps/android`: Capacitor project (`android/` inside it). Kotlin `SmsReaderPlugin`, registered in `MainActivity.java`.
- `packages/shared`: Zod schemas, money helpers, SMS parser and rules, dedupe. Consumed as TypeScript source.
- `infra`: local compose (Postgres), prod compose (api, worker, Postgres, Caddy on one Lightsail box), Terraform, backup and deploy scripts. See `infra/README.md`.

## Commands
- `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm build` (all workspaces, CI runs the same).
- `pnpm dev:api`, `pnpm dev:web`. DB: `docker compose -f infra/docker-compose.yml up -d`, then `pnpm --filter @money-tracker/api db:migrate`.
- After editing `schema.prisma` run `pnpm --filter @money-tracker/api db:generate`.
- APK: build web, `pnpm --filter @money-tracker/android sync`, then `./gradlew assembleDebug` in `apps/android/android`.

## Hard rules
- Money is integer paise. Never floats. INR only.
- Times in UTC in the DB.
- Raw SMS text never leaves the phone. Kotlin filters by sender id before JS sees anything. Only extracted fields go to the API. Email bodies are not stored.
- Unparseable captures go to the review list, never dropped or auto-saved.
- Dedupe: reference number match is proof; otherwise a 5 minute window flags POSSIBLE for review. Never silently merge.
- SMS rules are data (`smsRuleSchema`), not code, so banks can be added without an app release. Keep patterns length capped (ReDoS).
- Sync and jobs must be idempotent. Transaction ids are client generated UUIDs; soft delete via `deletedAt`; server `version` resolves conflicts, not device clocks.
- Auth: Argon2id, 15 min JWT, rotating hashed refresh tokens with reuse detection. Validate every input with Zod. Password reset is an emailed single use link (30 min, only the hash stored, signs out every session), and `/auth/forgot` always answers the same.
- Secrets only in env or created on the server at first boot. Never commit `.env`.
- No direct pushes to `main`. PRs need one review and green CI. API contract changes go through `packages/shared` first.
- Android backup stays off (`allowBackup="false"`): the SMS queue on the phone must never be backed up.
- Do not use em dashes in docs or README. Keep prose plain.

## Platform facts
- iOS cannot read SMS. iPhone gets email capture and scanning. iOS web push needs Add to Home Screen.
- Android 13+ blocks restricted permissions for sideloaded APKs until the user allows them in app settings. Onboarding must explain this.
- Gmail restricted scope stays in test mode for the rollout. Test-mode refresh tokens expire after 7 days, so reconnect prompts are expected.
- Windows shell note: write multi-line files with the Write tool, not bash heredocs.

## Built so far
Landing site, dashboard UI (shared components in `apps/web/src/components/ui`), local first storage, the full REST API with a real database, web sync client, and tests (shared, API integration on PostgreSQL, sync client). API integration tests need `TEST_DATABASE_URL`. The server runs with `TZ=UTC` and insights shift by the user's offset.

## Also built
Budget alert worker (`apps/api/src/worker`, Web Push, once per threshold per cycle), Gmail sync (`lib/gmail.ts`, web OAuth client, `gmail.readonly`, bodies never stored, tokens AES encrypted), Android live SMS listener (`SmsReceiver.kt`, `SmsStore.kt`, queue stays on the phone), deploy setup (Terraform, compose, workflows) written but not applied to AWS.

## Also built (Dec 2026)
Application PIN (`PinGate.tsx`, `pin.ts`, `pinActivity.ts`), goal editing, review duplicate hints, per device install polish (iPhone web app tags, maskable icon, WalletWise Android icon and splash, `?add=1` shortcut), `VITE_SITE_URL` build setting. See `docs/platforms.md`.

## Not built yet
Recurring entries, FCM push for Android, OCR, real phone testing of the SMS listener, release signing, a published APK, and the first real AWS deploy.
