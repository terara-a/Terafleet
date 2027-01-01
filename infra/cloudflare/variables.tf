variable "account_id" {
  type = string
  validation {
    condition     = can(regex("^[a-f0-9]{32}$", var.account_id))
    error_message = "Cloudflare アカウント ID を指定してください。"
  }
}

variable "zone_id" {
  type = string
  validation {
    condition     = can(regex("^[a-f0-9]{32}$", var.zone_id))
    error_message = "管理ホストのゾーン ID を指定してください。"
  }
}

variable "hostname" {
  type = string
  validation {
    condition     = length(var.hostname) <= 253 && can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$", var.hostname))
    error_message = "ワイルドカードやパスを含まない小文字のホスト名を指定してください。"
  }
}

variable "team_domain" {
  type = string
  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.cloudflareaccess\\.com$", var.team_domain))
    error_message = "Access のチームドメインを指定してください。"
  }
}

variable "admin_email" {
  type      = string
  sensitive = true
  validation {
    condition     = can(regex("^[^@[:space:],*]+@[^@[:space:],*]+$", var.admin_email))
    error_message = "管理者本人のメールアドレスを1件指定してください。"
  }
}

variable "publish_domain" {
  type        = bool
  description = "Worker 配置と Access 確認後に独自ドメインを接続する"
  default     = false
}
