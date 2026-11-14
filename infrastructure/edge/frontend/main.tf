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

variable "hostname" {
  description = "Optional public DNS hostname. Omit to serve HTTP on the global IPv4 address."
  type        = string
  default     = null
  validation {
    condition     = var.hostname == null ? true : (length(var.hostname) <= 253 && can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$", var.hostname)))
    error_message = "Set hostname to your lower-case, fully qualified public DNS name."
  }
}

variable "redirect_http_to_https" {
  description = "Switch the existing port 80 frontend to redirect only after the optional HTTPS cert is ACTIVE."
  type        = bool
  default     = false
}

provider "google" {
  project = var.project_id
}

data "google_compute_global_address" "edge" {
  name = "eduline-edge-ip"
}

locals {
  compute_base = "https://www.googleapis.com/compute/v1/projects/${var.project_id}/global"
  api          = "${local.compute_base}/backendServices/eduline-edge-api"
  web          = "${local.compute_base}/backendBuckets/eduline-edge-web"

  # Keep this list aligned with frontend/src/App.tsx. Asset misses must retain their HTTP status.
  spa_pages = toset([
    "/", "/about", "/account", "/admin/users", "/courses", "/dashboard", "/instructor/courses",
    "/instructors", "/login", "/my-courses", "/notifications", "/register"
  ])
  spa_details = toset([
    "/courses/{course=*}", "/courses/{course=*}/lessons/{lesson=*}",
    "/instructor/courses/{course=*}", "/instructor/assignments/{assignment=*}"
  ])
}

resource "google_compute_url_map" "app" {
  name            = "eduline-edge-app"
  default_service = local.web
  host_rule {
    hosts        = ["*"]
    path_matcher = "eduline"
  }
  path_matcher {
    name            = "eduline"
    default_service = local.web

    # Scheduler uses run.app. Give these public paths no route to internal controllers or media.
    route_rules {
      priority = 10
      service  = local.api
      match_rules { full_path_match = "/api/v1/internal" }
      match_rules { prefix_match = "/api/v1/internal/" }
      match_rules { full_path_match = "/media" }
      match_rules { prefix_match = "/media/" }
      route_action {
        url_rewrite { path_prefix_rewrite = "/_eduline_unavailable/" }
      }
    }
    dynamic "route_rules" {
      for_each = var.hostname == null ? [1] : []
      content {
        priority = 15
        service  = local.api
        dynamic "match_rules" {
          for_each = toset(["/api/docs-json", "/api/v1/health", "/api/v1/edge-test/waf", "/api/v1/edge-test/rate"])
          content { full_path_match = match_rules.value }
        }
      }
    }
    route_rules {
      priority = 20
      service  = local.api
      match_rules { full_path_match = "/api" }
      match_rules { prefix_match = "/api/" }
      # With HTTP only, all other API paths map to an unregistered route at Nest.
      dynamic "route_action" {
        for_each = var.hostname == null ? [1] : []
        content {
          url_rewrite { path_prefix_rewrite = "/_eduline_unavailable/" }
        }
      }
    }

    route_rules {
      priority = 30
      service  = local.web
      dynamic "match_rules" {
        for_each = setunion(local.spa_pages, toset([for path in local.spa_pages : "${path}/" if path != "/"]))
        content { full_path_match = match_rules.value }
      }
      route_action {
        url_rewrite { path_prefix_rewrite = "/index.html" }
      }
    }
    route_rules {
      priority = 40
      service  = local.web
      dynamic "match_rules" {
        for_each = setunion(local.spa_details, toset([for path in local.spa_details : "${path}/"]))
        content { path_template_match = match_rules.value }
      }
      route_action {
        url_rewrite { path_template_rewrite = "/index.html" }
      }
    }
  }
}

resource "google_compute_url_map" "http" {
  count = var.redirect_http_to_https ? 1 : 0
  name  = "eduline-edge-http-redirect"
  lifecycle {
    precondition {
      condition     = var.hostname != null
      error_message = "Set hostname and verify the HTTPS certificate before enabling the redirect."
    }
  }
  default_url_redirect {
    host_redirect          = var.hostname
    https_redirect         = true
    redirect_response_code = "PERMANENT_REDIRECT"
    strip_query            = false
  }
}

resource "google_compute_managed_ssl_certificate" "edge" {
  count = var.hostname == null ? 0 : 1
  name  = "eduline-edge-cert-${substr(sha256(var.hostname), 0, 12)}"
  managed {
    domains = [var.hostname]
  }
  lifecycle {
    create_before_destroy = true
  }
}

resource "google_compute_ssl_policy" "edge" {
  count           = var.hostname == null ? 0 : 1
  name            = "eduline-edge-tls"
  profile         = "MODERN"
  min_tls_version = "TLS_1_2"
}

resource "google_compute_target_https_proxy" "edge" {
  count            = var.hostname == null ? 0 : 1
  name             = "eduline-edge-https"
  url_map          = google_compute_url_map.app.id
  ssl_certificates = [google_compute_managed_ssl_certificate.edge[0].id]
  ssl_policy       = google_compute_ssl_policy.edge[0].id
}

resource "google_compute_target_http_proxy" "edge" {
  name    = "eduline-edge-http"
  url_map = var.redirect_http_to_https ? google_compute_url_map.http[0].id : google_compute_url_map.app.id
}

resource "google_compute_global_forwarding_rule" "https" {
  count                 = var.hostname == null ? 0 : 1
  name                  = "eduline-edge-https"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  network_tier          = "PREMIUM"
  ip_address            = data.google_compute_global_address.edge.address
  ip_protocol           = "TCP"
  port_range            = "443"
  target                = google_compute_target_https_proxy.edge[0].id
}

resource "google_compute_global_forwarding_rule" "http" {
  name                  = "eduline-edge-http"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  network_tier          = "PREMIUM"
  ip_address            = data.google_compute_global_address.edge.address
  ip_protocol           = "TCP"
  port_range            = "80"
  target                = google_compute_target_http_proxy.edge.id
}

output "ipv4" {
  value = data.google_compute_global_address.edge.address
}

output "certificate" {
  value = one(google_compute_managed_ssl_certificate.edge[*].name)
}
