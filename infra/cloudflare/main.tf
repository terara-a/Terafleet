locals {
  worker              = jsondecode(file("${path.module}/../../wrangler.jsonc"))
  db                  = one(local.worker.d1_databases)
  use_workers_dev     = var.workers_subdomain != null
  hostname            = local.use_workers_dev ? "${local.worker.name}.${var.workers_subdomain}.workers.dev" : var.hostname
  publish_workers_dev = local.use_workers_dev && var.publish_domain
}

resource "cloudflare_d1_database" "setup" {
  account_id = var.account_id
  name       = local.db.database_name

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_zero_trust_access_application" "admin" {
  account_id       = var.account_id
  name             = local.worker.name
  type             = "self_hosted"
  domain           = local.hostname
  destinations     = [{ type = "public", uri = local.hostname }]
  session_duration = "1h"
  policies = [{
    name       = "Administrator"
    precedence = 1
    decision   = "allow"
    include    = [{ email = { email = var.admin_email } }]
  }]

  lifecycle {
    prevent_destroy = true
    precondition {
      condition     = local.use_workers_dev ? (var.hostname == null && var.zone_id == null) : (var.hostname != null && var.zone_id != null)
      error_message = "workers_subdomain のみ、または独自 hostname と zone_id の組を指定してください。"
    }
  }
}

# Custom Domain が DNS と証明書を管理する。Worker 本体は Wrangler で先に作成する。
resource "cloudflare_workers_custom_domain" "admin" {
  count       = var.publish_domain && !local.use_workers_dev ? 1 : 0
  account_id  = var.account_id
  zone_id     = var.zone_id
  hostname    = local.hostname
  service     = local.worker.name
  environment = "production"

  depends_on = [cloudflare_zero_trust_access_application.admin]
}

output "deployment" {
  sensitive = true
  value = jsonencode({
    account_id    = var.account_id
    database_id   = cloudflare_d1_database.setup.id
    database_name = local.db.database_name
    worker_name   = local.worker.name
    workers_dev   = local.publish_workers_dev
    hostname      = local.hostname
    admin_email   = var.admin_email
    team_domain   = var.team_domain
    audience      = cloudflare_zero_trust_access_application.admin.aud
  })
}
