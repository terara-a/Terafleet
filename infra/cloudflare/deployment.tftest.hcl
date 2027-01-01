mock_provider "cloudflare" {}

variables {
  account_id  = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  zone_id     = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  hostname    = "admin.example.test"
  team_domain = "example.cloudflareaccess.com"
  admin_email = "admin@example.test"
}

run "private_setup" {
  command = plan
  assert {
    condition     = length(cloudflare_workers_custom_domain.admin) == 0
    error_message = "初回は公開しない"
  }
  assert {
    condition     = one(one(cloudflare_zero_trust_access_application.admin.policies).include).email.email == var.admin_email
    error_message = "Access と Worker の管理者を一致させる"
  }
}

run "publish" {
  command = plan
  variables {
    publish_domain = true
  }
  assert {
    condition     = one(cloudflare_workers_custom_domain.admin).hostname == cloudflare_zero_trust_access_application.admin.domain
    error_message = "管理画面のホストだけを接続する"
  }
}

run "reject_wildcard" {
  command = plan
  variables {
    hostname = "*.example.test"
  }
  expect_failures = [var.hostname]
}

run "workers_private" {
  command = plan
  variables {
    workers_subdomain = "example"
    hostname          = null
    zone_id           = null
  }
  assert {
    condition     = !local.publish_workers_dev && cloudflare_zero_trust_access_application.admin.domain == "terafleet-poc.example.workers.dev" && length(cloudflare_workers_custom_domain.admin) == 0
    error_message = "公開前に workers.dev のホストを保護する"
  }
}

run "workers_publish" {
  command = plan
  variables {
    workers_subdomain = "example"
    hostname          = null
    zone_id           = null
    publish_domain    = true
  }
  assert {
    condition     = local.publish_workers_dev && length(cloudflare_workers_custom_domain.admin) == 0
    error_message = "workers.dev の公開には Custom Domain を作成しない"
  }
}

run "reject_mixed_hosts" {
  command = plan
  variables {
    workers_subdomain = "example"
  }
  expect_failures = [cloudflare_zero_trust_access_application.admin]
}

run "reject_missing_zone" {
  command = plan
  variables {
    zone_id = null
  }
  expect_failures = [cloudflare_zero_trust_access_application.admin]
}

run "reject_workers_as_custom_domain" {
  command = plan
  variables {
    hostname = "terafleet-poc.example.workers.dev"
  }
  expect_failures = [var.hostname]
}
