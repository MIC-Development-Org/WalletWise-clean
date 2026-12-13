#!/usr/bin/env bash
# Nightly database backup to S3. Run from cron on the server. Keeps nothing on disk.
set -euo pipefail
cd /opt/walletwise
set -a; . ./.env; . ./backup.env; set +a
stamp="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
docker compose -f docker-compose.prod.yml exec -T postgres pg_dump -U money -d money_tracker --no-owner \
  | gzip \
  | docker run --rm -i -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_DEFAULT_REGION amazon/aws-cli \
      s3 cp - "s3://${BACKUP_BUCKET}/db/${stamp}.sql.gz"
echo "backup ${stamp} done"
