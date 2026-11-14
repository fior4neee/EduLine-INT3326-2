terraform {
  required_version = ">= 1.5, < 2.0"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 7.0"
    }
  }
  backend "local" {}
}

variable "project_id" {
  type    = string
  default = "gen-lang-client-0192726533"
}

variable "region" {
  type    = string
  default = "asia-southeast1"
}

variable "http_lab" {
  description = "Create two synthetic objects and two GET-only Armor rules for a short HTTP lab."
  type        = bool
  default     = false
}

variable "enable_preview_logging" {
  description = "Enable API LB request logs for an isolated canary using synthetic, non-secret URLs."
  type        = bool
  default     = false
}

variable "enforced_rules" {
  description = "Rules individually promoted after observing preview results."
  type        = set(string)
  default     = []
  validation {
    condition     = length(setsubtract(var.enforced_rules, ["sqli", "xss", "auth-rate"])) == 0
    error_message = "Use only sqli, xss and auth-rate."
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

resource "google_compute_global_address" "edge" {
  name         = "eduline-edge-ip"
  address_type = "EXTERNAL"
  ip_version   = "IPV4"
}

resource "google_compute_region_network_endpoint_group" "api" {
  name                  = "eduline-edge-neg"
  region                = var.region
  network_endpoint_type = "SERVERLESS"
  cloud_run {
    service = "api"
  }
}

resource "google_compute_backend_service" "api" {
  name                  = "eduline-edge-api"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  protocol              = "HTTP"
  enable_cdn            = false
  security_policy       = google_compute_security_policy.api.id

  backend {
    group = google_compute_region_network_endpoint_group.api.id
  }

  # Some URLs contain bearer tokens in their path. Use request logs only with test URLs.
  log_config {
    enable      = var.http_lab || var.enable_preview_logging
    sample_rate = var.http_lab || var.enable_preview_logging ? 1.0 : 0.0
  }
}

# This bucket is reserved exclusively for reviewed public Vite build artifacts.
resource "google_storage_bucket" "web" {
  name                        = "${var.project_id}-eduline-web"
  location                    = upper(var.region)
  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  force_destroy               = false

  website {
    main_page_suffix = "index.html"
  }
  dynamic "soft_delete_policy" {
    for_each = var.http_lab ? [1] : []
    content {
      retention_duration_seconds = 0
    }
  }
}

# Destroy removes exactly these managed files. force_destroy=false protects other objects.
resource "google_storage_bucket_object" "index" {
  count         = var.http_lab ? 1 : 0
  name          = "index.html"
  bucket        = google_storage_bucket.web.name
  content       = "<!doctype html><title>EduLine HTTP lab</title><p>EDULINE-HTTP-LAB-V1</p>"
  content_type  = "text/html"
  cache_control = "no-store"
}

resource "google_storage_bucket_object" "probe" {
  count         = var.http_lab ? 1 : 0
  name          = "assets/eduline-cdn-probe-v1.txt"
  bucket        = google_storage_bucket.web.name
  content       = "EDULINE-CDN-PROBE-V1"
  content_type  = "text/plain"
  cache_control = "public,max-age=3600,immutable"
}

resource "google_storage_bucket_iam_member" "public_web_read" {
  bucket = google_storage_bucket.web.name
  role   = "roles/storage.objectViewer"
  member = "allUsers"
}

resource "google_compute_backend_bucket" "web" {
  name        = "eduline-edge-web"
  bucket_name = google_storage_bucket.web.name
  enable_cdn  = true
  cdn_policy {
    cache_mode       = "USE_ORIGIN_HEADERS"
    negative_caching = false
  }
  custom_response_headers = [
    "Referrer-Policy: no-referrer",
    "Strict-Transport-Security: max-age=86400",
    "X-Content-Type-Options: nosniff"
  ]
}

output "ipv4" {
  value = google_compute_global_address.edge.address
}

output "web_bucket" {
  value = google_storage_bucket.web.name
}
