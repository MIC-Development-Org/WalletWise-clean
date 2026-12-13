# Deploying WalletWise cheaply

The goal is to run the whole thing for about **$7 a month**, so a $100 AWS credit lasts over a year.

| Part | Where | Cost |
| --- | --- | --- |
| Website: landing site and installable app (static) | AWS Amplify Hosting | Free tier, cents at student traffic |
| API, worker, Postgres, HTTPS | One AWS Lightsail server (1 GB), all in Docker | About $7 a month |
| Nightly database backups | S3, kept 30 days | A few cents |
| Spending alarm | AWS Budgets, emails you at 80% | Free |

Why not EC2 and RDS: RDS alone is around $13 a month and a comparable EC2 box is more once you add the public IP and disk. A flat-price Lightsail server is cheaper and the bill cannot surprise you. If the project outgrows it, the same Docker images move to ECS or EC2 without code changes.

Check that your AWS credits cover Lightsail in the Billing console before you start. Credits normally do.

## One-time setup

1. Install the AWS CLI and sign in: `aws configure` (use an IAM user, not the root account).
2. Make a deploy key: `ssh-keygen -t ed25519 -f walletwise-deploy -N ""`.
3. Create the server:

   ```bash
   cd infra/terraform
   cp terraform.tfvars.example terraform.tfvars   # fill in your email and the public key
   terraform init && terraform apply
   ```

   OpenTofu (`tofu`) works the same way. Terraform prints `server_ip` and `api_host`.
4. In GitHub, under Settings, Secrets and variables, Actions, add:
   - secrets `DEPLOY_HOST` (the `server_ip`) and `DEPLOY_SSH_KEY` (the contents of `walletwise-deploy`)
   - secrets `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` for website deploys (`terraform output web_deploy_access_key_id`, and `terraform output -raw web_deploy_secret_access_key`)
   - variables `AMPLIFY_APP_ID` (from `terraform output amplify_app_id`), `VITE_API_URL` (`https://` plus the `api_host`) and `WEB_APP_URL` (the `web_url`)
   - for Gmail sync, secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, see [`docs/google-setup.md`](../docs/google-setup.md)
5. Push to `main`, or run the **Deploy API** and **Deploy website** workflows by hand. The website goes to Amplify as a zip, so Amplify never needs access to your GitHub account. The first API deploy builds the image, creates the Web Push keys on the server and starts everything. Caddy gets the HTTPS certificate by itself.

The workflows do nothing until their secrets exist, so merging this early is safe.

## What runs on the server

`/opt/walletwise` holds `docker-compose.prod.yml`, `Caddyfile` and a `.env` that was created at first boot with random secrets. Nothing secret is in git.

- `api` applies database migrations on start, then serves `/api/v1`.
- `worker` checks budgets every 15 minutes and sends Web Push alerts at 50, 80 and 100%, and syncs connected Gmail accounts every 30 minutes.
- `postgres` keeps data in a Docker volume. `scripts/backup.sh` runs at 02:00 India time and uploads a dump to S3. The server's key can only add files to the bucket.
- `caddy` terminates HTTPS.

## Day to day

```bash
ssh ubuntu@SERVER_IP
cd /opt/walletwise
docker compose -f docker-compose.prod.yml logs -f api worker
docker compose -f docker-compose.prod.yml ps
```

Restore a backup: download the `.sql.gz` from S3 with your own AWS login, then
`gunzip -c backup.sql.gz | docker compose -f docker-compose.prod.yml exec -T postgres psql -U money -d money_tracker`.

## Own domain later

Set `api_host` (and `web_url`) in `terraform.tfvars` to your domains, point the API domain's A record at `server_ip`, and edit `API_HOST` in `/opt/walletwise/.env`. Add the new callback address to the Google client too. In Amplify, add the custom domain under Hosting. Until then the free `<ip>.sslip.io` name works. Certificates for that shared name can occasionally hit a rate limit, and a real domain removes that.

## Cost guard

`monthly_budget_usd` (default 12) emails you at 80% of the limit and when the month is forecast to pass it. Stopping everything is `terraform destroy`.

## Not tested from this repository

Terraform was validated with `tofu validate` and the compose and workflow files were parsed, but nothing was applied to a real AWS account, and the Docker image was not built on the machine that wrote this. Expect to fix small things on the first real deploy.
