variable "account_id" {
  type = string
  validation {
    condition     = can(regex("^[a-f0-9]{32}$", var.account_id))
    error_message = "Cloudflare アカウント ID を指定してください。"
  }
}

variable "zone_id" {
  default = null
  type    = string
  validation {
    condition     = var.zone_id == null || can(regex("^[a-f0-9]{32}$", var.zone_id))
    error_message = "管理ホストのゾーン ID を指定してください。"
  }
}

variable "hostname" {
  default = null
  type    = string
  validation {
    condition     = var.hostname == null ? true : var.hostname != "workers.dev" && !endswith(var.hostname, ".workers.dev") && length(var.hostname) <= 253 && can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$", var.hostname))
    error_message = "ワイルドカードやパスを含まない小文字の独自ホスト名を指定してください。"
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
  description = "独自ドメインを接続する、または次回配置用に workers.dev を有効にする"
  default     = false
}

variable "workers_subdomain" {
  type        = string
  default     = null
  description = "アカウントの workers.dev サブドメイン（単一ラベル）"
  validation {
    condition     = var.workers_subdomain == null || can(regex("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$", var.workers_subdomain))
    error_message = "workers.dev の直前のラベルだけを指定してください。"
  }
}
