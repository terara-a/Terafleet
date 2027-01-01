terraform {
  required_version = ">= 1.7.0"
  required_providers {
    cloudflare = {
      source  = "registry.terraform.io/cloudflare/cloudflare"
      version = "5.10.1"
    }
  }
}
