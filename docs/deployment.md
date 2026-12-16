![WalletWise](logo.png)

# Deployment

The goal is to run everything for about **7 US dollars a month**, so a 100 dollar AWS credit lasts more than a year. The exact steps are in [infra/README.md](../infra/README.md). This page explains the choices.

## What runs where

| Part | Where | Cost |
| --- | --- | --- |
| Website and installable app (static build) | AWS Amplify Hosting | Free tier, cents at student traffic |
| API, worker, PostgreSQL, HTTPS | One AWS Lightsail server with 1 GB RAM, all in Docker | About 7 dollars a month |
| Nightly database backups | S3, kept 30 days | A few cents |
| Spending alarm | AWS Budgets, emails at 80 percent of 12 dollars | Free |
| Gmail API | Google | Free at this volume |

## Why not EC2 and RDS

RDS alone costs around 13 dollars a month, and a comparable EC2 server with a public address and disk costs more. A flat price Lightsail server is cheaper and the bill cannot surprise you. If the project grows, the same Docker images move to ECS or EC2 with no code changes. Check in the AWS Billing console that your credits cover Lightsail before you start. They normally do.

## What Terraform creates

```mermaid
flowchart TD
  TF[Terraform] --> IP[Static IP]
  TF --> SRV[Lightsail server<br/>Ubuntu, Docker]
  TF --> FW[Firewall: 22, 80, 443]
  TF --> S3[S3 backup bucket<br/>30 day lifecycle]
  TF --> IAMB[IAM user: can only add backups]
  TF --> AMP[Amplify app and main branch<br/>single page app rules]
  TF --> IAMW[IAM user: can only publish the site]
  TF --> BUD[AWS Budgets alarm]
```

On first boot the server installs Docker, adds a small swap file, and creates its own secrets with random values: the database password and the JWT secret. The Web Push keys and the Gmail token encryption key are made on the first deploy. None of these are in git or in Terraform state.

## What runs on the server

| Container | Job |
| --- | --- |
| `caddy` | HTTPS, with certificates that renew by themselves |
| `api` | Applies database migrations on start, then serves `/api/v1` |
| `worker` | Budget alerts every 15 minutes, Gmail sync every 30 |
| `postgres` | Data in a Docker volume, sized for a 1 GB server |

A cron job dumps the database at 02:00 India time and uploads it to S3. The server's key can add files but cannot read or delete them.

## Releasing

```mermaid
sequenceDiagram
  participant Dev as Pull request merged to main
  participant GH as GitHub Actions
  participant S as Lightsail server
  participant A as Amplify

  Dev->>GH: push
  GH->>GH: build API image, push to GHCR
  GH->>S: copy compose files, pull image, set Google values
  S->>S: create missing keys, restart containers
  GH->>S: wait for /health
  GH->>GH: build the website
  GH->>A: upload zip, start deployment
```

Both workflows do nothing until their secrets exist, so merging early is safe:

| Secret or variable | Used for |
| --- | --- |
| `DEPLOY_HOST`, `DEPLOY_SSH_KEY` | Deploying the API |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AMPLIFY_APP_ID` | Deploying the website |
| `VITE_API_URL`, `WEB_APP_URL` | Pointing the site and the API at each other |
| `VITE_SITE_URL` (optional) | The public website address, written into the sitemap, robots file and meta tags at build. Set it when you have the Amplify address or a domain |
| `VITE_APK_URL` (optional) | Where the APK download is, for example a GitHub release asset |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Gmail sync, optional |

## Android APK

Pushing a tag like `v0.1.0` runs the release workflow. It builds the web app, wraps it with Capacitor, builds the APK and attaches it to a GitHub Release. The current build is debug signed. Before you publish, create a release signing key and keep it out of git.

## Own domain later

Until you have a domain, the API uses a free `<ip with dashes>.sslip.io` name and Caddy gets a certificate for it. When you buy a domain, set it in `terraform.tfvars`, point an A record at the server, update `API_HOST` on the server, add the new callback address in Google Cloud, and add the custom domain in Amplify. Set the `VITE_SITE_URL` variable to the real website address and the build fills it into `sitemap.xml`, `robots.txt`, the llms files and the page meta tags. Until then they carry a placeholder address.

## Password reset email (AWS SES)

Set `mail_from` in `terraform.tfvars` to the address the emails should come from (the club email works). Terraform then creates the SES sender, a key that can only send from that address, and passes it to the server.

Two steps by hand, because AWS makes them manual:

1. **Confirm the address.** AWS emails a link to `mail_from`. Click it.
2. **Leave the SES sandbox.** New AWS accounts can only email addresses they have confirmed. In the AWS console, SES, Account dashboard, choose **Request production access**, say it is for password reset emails to students, and wait for approval, usually a day. Until then reset emails only reach addresses you confirmed yourself, which is enough to test.

Cost: SES charges about 10 cents per 1,000 emails, so a student project pays almost nothing. Emails come from a normal address without a domain's DKIM, so some inboxes may put them in spam. A domain you own fixes that later.

## Honest limits

Terraform was checked with `tofu validate`, and the compose and workflow files were parsed. Nothing was applied to a real AWS account, and the Docker image has not been built on the machine that wrote it. Expect to fix small things on the first real deploy.
