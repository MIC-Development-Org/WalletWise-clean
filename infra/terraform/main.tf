# Cheapest setup that still has real backups and a spending alarm:
#   - one Lightsail server (API, Postgres, worker and Caddy in Docker), about $7 a month
#   - one S3 bucket for nightly backups, a few cents
#   - an AWS Budget that emails you before the bill gets surprising
# The website is a static build on AWS Amplify Hosting, which has a free tier that a student project
# will not leave. Deploys are plain zip uploads from GitHub Actions, so Amplify needs no GitHub login.
terraform {
  required_version = ">= 1.6"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 5.0" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "walletwise" }
  }
}

resource "random_id" "suffix" {
  byte_length = 4
}

/* ---------- server ---------- */

resource "aws_lightsail_static_ip" "api" {
  name = "walletwise-ip"
}

locals {
  # A free name that points at the IP, so HTTPS works before you own a domain.
  api_host = var.api_host != "" ? var.api_host : "${replace(aws_lightsail_static_ip.api.ip_address, ".", "-")}.sslip.io"
  web_url  = var.web_url != "" ? var.web_url : "https://main.${aws_amplify_app.web.default_domain}"
  # The website and the Android app (https://localhost) may call the API.
  cors = join(",", compact([local.web_url, "https://localhost", var.cors_origins]))
}

resource "aws_lightsail_instance" "api" {
  name              = "walletwise-api"
  availability_zone = "${var.region}a"
  blueprint_id      = "ubuntu_24_04"
  bundle_id         = var.bundle_id
  user_data = templatefile("${path.module}/user-data.sh.tftpl", {
    api_host      = local.api_host
    cors_origins  = local.cors
    web_url       = local.web_url
    api_image     = var.api_image
    vapid_subject = "mailto:${var.alert_email}"
    deploy_pubkey = var.deploy_public_key
    backup_bucket = aws_s3_bucket.backups.bucket
    backup_key_id = aws_iam_access_key.backup.id
    backup_secret = aws_iam_access_key.backup.secret
    backup_region = var.region
    mail_from     = var.mail_from
    mail_region   = var.region
    mail_key_id   = try(aws_iam_access_key.mail[0].id, "")
    mail_secret   = try(aws_iam_access_key.mail[0].secret, "")
  })
}

resource "aws_lightsail_static_ip_attachment" "api" {
  static_ip_name = aws_lightsail_static_ip.api.name
  instance_name  = aws_lightsail_instance.api.name
}

resource "aws_lightsail_instance_public_ports" "api" {
  instance_name = aws_lightsail_instance.api.name
  port_info {
    protocol  = "tcp"
    from_port = 22
    to_port   = 22
    cidrs     = var.ssh_cidrs
  }
  port_info {
    protocol  = "tcp"
    from_port = 80
    to_port   = 80
  }
  port_info {
    protocol  = "tcp"
    from_port = 443
    to_port   = 443
  }
}

/* ---------- backups ---------- */

resource "aws_s3_bucket" "backups" {
  bucket = "walletwise-backups-${random_id.suffix.hex}"
}

resource "aws_s3_bucket_public_access_block" "backups" {
  bucket                  = aws_s3_bucket.backups.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "backups" {
  bucket = aws_s3_bucket.backups.id
  rule {
    id     = "expire-old-backups"
    status = "Enabled"
    filter {}
    expiration {
      days = var.backup_days
    }
  }
}

# The server can add backups and nothing else. It cannot read or delete them.
resource "aws_iam_user" "backup" {
  name = "walletwise-backup-writer"
}

resource "aws_iam_user_policy" "backup" {
  name = "put-backups"
  user = aws_iam_user.backup.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["s3:PutObject"]
      Resource = "${aws_s3_bucket.backups.arn}/db/*"
    }]
  })
}

resource "aws_iam_access_key" "backup" {
  user = aws_iam_user.backup.name
}

/* ---------- spending alarm ---------- */

resource "aws_budgets_budget" "monthly" {
  name         = "walletwise-monthly"
  budget_type  = "COST"
  limit_amount = var.monthly_budget_usd
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.alert_email]
  }
}

/* ---------- website ---------- */

resource "aws_amplify_app" "web" {
  name     = "walletwise"
  platform = "WEB"

  # Single page app: send any path that is not a file to index.html.
  custom_rule {
    source = "</^[^.]+$|\\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json|webp|xml|webmanifest|apk)$)([^.]+$)/>"
    target = "/index.html"
    status = "200"
  }

  # The service worker and the page must always be fresh, or an update never reaches installed apps.
  custom_headers = <<-YAML
    customHeaders:
      - pattern: '/sw.js'
        headers:
          - key: Cache-Control
            value: 'no-cache'
      - pattern: '/index.html'
        headers:
          - key: Cache-Control
            value: 'no-cache'
      - pattern: '/assets/*'
        headers:
          - key: Cache-Control
            value: 'public, max-age=31536000, immutable'
  YAML
}

resource "aws_amplify_branch" "main" {
  app_id            = aws_amplify_app.web.id
  branch_name       = "main"
  stage             = "PRODUCTION"
  enable_auto_build = false
}

# The deploy workflow can publish this one app and nothing else.
resource "aws_iam_user" "web_deploy" {
  name = "walletwise-web-deploy"
}

resource "aws_iam_user_policy" "web_deploy" {
  name = "publish-site"
  user = aws_iam_user.web_deploy.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["amplify:CreateDeployment", "amplify:StartDeployment", "amplify:GetJob", "amplify:ListJobs"]
      Resource = [aws_amplify_app.web.arn, "${aws_amplify_app.web.arn}/branches/main", "${aws_amplify_app.web.arn}/branches/main/*"]
    }]
  })
}

resource "aws_iam_access_key" "web_deploy" {
  user = aws_iam_user.web_deploy.name
}

/* ---------- password reset email (SES) ---------- */

# One sender address, which AWS asks you to confirm by email. A domain with DKIM is better once you own one.
resource "aws_sesv2_email_identity" "sender" {
  count          = var.mail_from == "" ? 0 : 1
  email_identity = var.mail_from
}

# The server can send from that one address and nothing else.
resource "aws_iam_user" "mail" {
  count = var.mail_from == "" ? 0 : 1
  name  = "walletwise-mail-sender"
}

resource "aws_iam_user_policy" "mail" {
  count = var.mail_from == "" ? 0 : 1
  name  = "send-from-one-address"
  user  = aws_iam_user.mail[0].name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["ses:SendEmail"]
      Resource = aws_sesv2_email_identity.sender[0].arn
    }]
  })
}

resource "aws_iam_access_key" "mail" {
  count = var.mail_from == "" ? 0 : 1
  user  = aws_iam_user.mail[0].name
}
