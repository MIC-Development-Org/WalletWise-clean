![WalletWise](logo.png)

# Project status

What is finished, what is partly there, and what is left. Kept honest on purpose: "built" means the code exists and its tests pass, and "tried for real" means a person used it on the real thing.

## Done

| Area | What exists | Tested |
| --- | --- | --- |
| Landing site | Home, Features, Compare, Team, Privacy, Terms, 404, install guides for Apple, Windows and Android, SEO tags, sitemap, robots, llms files | Checked in the browser, phone widths too |
| Dashboard | Onboarding, Home, Activity, Budgets and goals (goals can be edited and reduced), Review with duplicate hints, More, Settings with name and photo | Tests and by hand in the browser |
| Forgot password | Emailed one time link (30 minutes, hash stored, signs out every session), reset pages, SES sender and keys in Terraform | 8 API tests on a real database, 7 web tests |
| Application PIN | Six digit device lock, timeouts, throttling, recovery with the account, screen kept while locked | Tests for the PIN, the inactivity monitor and the lock screen |
| Every platform | Install on iPhone, Mac, Windows and Android, Android branding, home screen shortcut, offline icons, site address as a build setting | 12 platform file tests, real Chrome service worker check, 16 pages at 360, 820 and 1440 px wide |
| Local first storage | Dexie database, budget cycle maths, safe to spend | Unit tests |
| Sync | Push and pull with cursor, version conflicts, duplicate rules | Client and API tests, end to end by hand |
| API | Auth, accounts, categories, transactions, budgets, goals, insights, review, sync, SMS rules and ingest, push, CSV export, account deletion | 77 tests on real PostgreSQL |
| Budget alerts | Worker with Web Push at 50, 80 and 100 percent, once per cycle, retries when nothing was delivered | 8 tests |
| Gmail sync | Web OAuth flow, encrypted token, bank alert parser, idempotent sync, reconnect state, disconnect | 9 API tests with a fake Google and 7 parser tests |
| Android | SMS history import, live listener, private queue, JS wiring, toggle in More, WalletWise name, icon and splash, backup off | The debug APK builds and its manifest was checked |
| Deploy setup | Terraform, Compose, Caddy, backup and key scripts, two workflows, spending alarm | `tofu validate` and file parsing |
| Project | MIT licence, CI, this documentation | CI config reviewed |

Test counts: 28 shared, 77 API, 146 web.

## Built but never tried for real

These work in tests, but nobody has run them against the real service yet. Do these first.

1. **First AWS deploy.** Apply Terraform, set the GitHub secrets, run both workflows. The Docker image has never been built here.
2. **Gmail with a real account.** Create the Google project ([Gmail setup](google-setup.md)), connect a tester, and check the bank domain list against a real alert from each bank.
3. **SMS on a real phone.** Install the APK on an Android 13 or newer phone, allow restricted settings, and send a few real bank messages. Check the live listener while the app is closed.
4. **Web Push on real devices.** Chrome on Android and desktop, and an iPhone with the app added to the Home Screen.
5. **Password reset email.** Apply Terraform with `mail_from`, confirm the address in SES, and send a real reset. Then request SES production access so it reaches anyone.
6. **Install on real hardware.** Add to Home Screen on an iPhone, Add to Dock in Safari on a Mac, and Install from Edge on Windows. The files and settings are tested and the service worker was checked in real Chrome, but nobody has done the taps on each device yet.

## Not built

| Item | Notes |
| --- | --- |
| Recurring entries | Needs a rule model, a screen to set them up, and a worker job |
| Editing an entry in the app | The API supports it. The screen only offers delete with undo |
| Bill and receipt scanning | Planned with AWS Textract. The image would be deleted after reading |
| Android push through Firebase | Browser push works. Android needs `google-services.json` and a sender |
| Release signing and a published APK | The APK is debug signed. Needs a signing key and a GitHub Release |
| Per user time zone | Alerts assume India Standard Time. Needs a stored offset |
| Weekly budgets | The schema has a period field, but the app only uses the cycle |

## Known limits worth knowing

- Gmail runs in Google's testing mode, so only listed test users can connect and the connection expires every 7 days. Going public needs Google verification and a third party review that takes weeks.
- Email parsing is rule based. An alert with no readable amount is skipped and counted, because an entry cannot exist without an amount. Unclear direction goes to review.
- The sitemap, robots file and SEO tags use a placeholder website address until the real one exists.
- The install guides use template pictures. Real screenshots go in `apps/web/public/install`.
- Testimonials on the site are marked as samples until real quotes arrive.
- iPhone cannot read SMS at all. That is an iOS rule, so iPhone relies on quick add and Gmail.

## Suggested order for what is next

```mermaid
flowchart LR
  A[First AWS deploy] --> B[Real Gmail test]
  A --> C[Real phone SMS test]
  B --> D[Fix parsers and bank list]
  C --> D
  D --> E[Entry editing screen]
  E --> F[Recurring entries]
  F --> G[Release signing and APK]
  G --> H[Bill scanning]
  H --> I[Android push]
```

The first three steps turn built code into proven code, so they come before new features.

---

Made by **Team G**, Undercut Engineers, Microsoft Innovations Club, VIT Chennai.
