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
