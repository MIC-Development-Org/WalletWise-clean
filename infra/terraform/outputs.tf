output "api_host" {
  value       = local.api_host
  description = "Set the website's VITE_API_URL to https:// plus this."
}

output "server_ip" {
  value = aws_lightsail_static_ip.api.ip_address
}

output "backup_bucket" {
  value = aws_s3_bucket.backups.bucket
}

output "web_url" {
  value       = local.web_url
  description = "Where the website and the installable app live."
}

output "amplify_app_id" {
  value       = aws_amplify_app.web.id
  description = "Set as the AMPLIFY_APP_ID variable in GitHub."
}

output "web_deploy_access_key_id" {
  value       = aws_iam_access_key.web_deploy.id
  description = "Set as the AWS_ACCESS_KEY_ID secret in GitHub."
}

output "web_deploy_secret_access_key" {
  value       = aws_iam_access_key.web_deploy.secret
  sensitive   = true
  description = "Set as the AWS_SECRET_ACCESS_KEY secret in GitHub. Show it with: terraform output -raw web_deploy_secret_access_key"
}

output "mail_next_step" {
  value       = var.mail_from == "" ? "Email is off. Set mail_from to turn on password reset emails." : "AWS sent a confirmation link to ${var.mail_from}. Click it. Then, to email anyone and not only confirmed addresses, ask AWS to move SES out of the sandbox (see docs/deployment.md)."
  description = "What to do so password reset emails work."
}
