variable "region" {
  description = "AWS region. Mumbai is closest to VIT Chennai."
  type        = string
  default     = "ap-south-1"
}

variable "bundle_id" {
  description = "Lightsail size. micro_3_0 is 1 GB RAM and about $7 a month. nano_3_0 ($5) is too small for Postgres plus the API."
  type        = string
  default     = "micro_3_0"
}

variable "alert_email" {
  description = "Where budget alarms are sent. Also used as the contact on push notifications."
  type        = string
}

variable "monthly_budget_usd" {
  description = "You get an email at 80% of this and when it is forecast to be passed. The server itself is about 7."
  type        = string
  default     = "12"
}

variable "api_host" {
  description = "Hostname for the API. Leave empty to use a free <ip>.sslip.io name until you have a domain."
  type        = string
  default     = ""
}

variable "web_url" {
  description = "Your own domain for the website, once you have one. Leave empty to use the free Amplify address."
  type        = string
  default     = ""
}

variable "cors_origins" {
  description = "Extra websites allowed to call the API, comma separated. The website and the Android app are added for you."
  type        = string
  default     = ""
}

variable "api_image" {
  description = "Container image built by the deploy workflow."
  type        = string
  default     = "ghcr.io/prodhosh/walletwise-api:latest"
}

variable "deploy_public_key" {
  description = "SSH public key the deploy workflow logs in with. Make one with: ssh-keygen -t ed25519 -f walletwise-deploy"
  type        = string
}

variable "ssh_cidrs" {
  description = "Who may reach SSH. Keys are required either way. Narrow it if you can."
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

variable "backup_days" {
  description = "How long nightly backups are kept."
  type        = number
  default     = 30
}

variable "mail_from" {
  description = "The address password reset emails are sent from, for example the club email. AWS emails it a link to confirm it is yours. Leave empty to skip email for now."
  type        = string
  default     = ""
}
