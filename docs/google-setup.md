# Gmail setup (Google Cloud)

WalletWise reads bank alert emails from the user's Gmail, read only, to add payments for people on iPhone and for anyone who prefers email to SMS. This page is everything you need to switch it on.

## Which kind of Google login

Use a **Web application** OAuth client.

- The user connects Gmail in a browser. Google asks them to allow access, then sends the browser back to our API at `/api/v1/gmail/callback`. The API trades the code for a token. This is the standard server side flow.
- An **Android** OAuth client is for signing in with Google inside a native app, and it asks for the package name and a signing certificate. We do not do that. The Android app only exists to read SMS on the phone, and Google sign in there is blocked in an embedded browser anyway. On Android, people connect Gmail from the web app and it syncs to the phone.
- A **service account is not needed.** Service accounts are for a server acting as itself, or for a Google Workspace admin granting access to a whole domain. Reading a person's personal Gmail always needs that person's own consent, which the Web client gives us.

## Steps

1. Open [Google Cloud Console](https://console.cloud.google.com) and create a project called WalletWise.
2. **APIs and Services, Library**: search for Gmail API and press Enable.
3. **OAuth consent screen** (now called Google Auth Platform):
   - User type **External**.
   - App name WalletWise, your support email, and the privacy policy link `https://YOUR_SITE/privacy`.
   - **Audience**: keep the publishing status on **Testing**, and add every Gmail address that will try it under **Test users** (up to 100).
   - **Data access**: add the scope `https://www.googleapis.com/auth/gmail.readonly`.
4. **Clients, Create client**: type **Web application**, name WalletWise web.
   - **Authorized redirect URIs**: add `https://YOUR_API_HOST/api/v1/gmail/callback`. For local work also add `http://localhost:4000/api/v1/gmail/callback`. They must match what the server uses character for character.
   - Authorized JavaScript origins are not needed.
5. Copy the client ID and client secret, and set the variables below.

## Environment variables

| Variable | Value | Where |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | From step 5 | GitHub secret, or `apps/api/.env` locally |
| `GOOGLE_CLIENT_SECRET` | From step 5 | GitHub secret, or `apps/api/.env` locally |
| `GOOGLE_REDIRECT_URI` | `https://YOUR_API_HOST/api/v1/gmail/callback` | Set for you on the server from the API host. Local: `http://localhost:4000/api/v1/gmail/callback` |
| `TOKEN_ENC_KEY` | 32 random bytes in base64 | Created on the server at first deploy. Local: `openssl rand -base64 32` |
| `WEB_APP_URL` | Where the website lives, for the return trip | GitHub variable `WEB_APP_URL`. Local: `http://localhost:5173` |

The deploy workflow copies the two Google values from GitHub secrets onto the server. Nothing secret is stored in git, and refresh tokens are encrypted in the database with `TOKEN_ENC_KEY`.

## What to expect in testing mode

- Google shows a "Google has not verified this app" screen. Testers choose Advanced, then Continue.
- **Refresh tokens expire after 7 days** for apps in testing, so the app shows a "Connection expired, connect again" row in More. That is normal until the app is verified.
- Gmail's read scope is a restricted scope. Going public needs Google's verification and a third party security review, which takes weeks. For the rollout, stay in Testing and list testers by hand.

## What the app reads

Only mail from the bank domains in `packages/shared/src/email.ts` is searched, so the rest of the inbox is never opened. Each alert is read, the amount, merchant, last 4 digits and reference are taken out, and the email text is thrown away. It is never stored. Anything unclear goes to the review list. Disconnecting cancels the token at Google and deletes it here.

Check the bank domains against a real alert from each bank your testers use and add any that are missing. Domains there today are best effort.

## Cost

The Gmail API is free for this volume. The sync runs inside the existing worker container every 30 minutes and adds nothing to the AWS bill.
