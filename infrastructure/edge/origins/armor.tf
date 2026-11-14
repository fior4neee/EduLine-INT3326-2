resource "google_compute_security_policy" "api" {
  name = "eduline-edge-armor"
  type = "CLOUD_ARMOR"

  advanced_options_config {
    json_parsing = "STANDARD"
    log_level    = "NORMAL"
  }

  # A single synthetic User-Agent exercises a native OWASP signature without running a scanner.
  dynamic "rule" {
    for_each = var.http_lab ? [1] : []
    content {
      description = "HTTP lab native scanner-signature canary"
      priority    = 900
      action      = "deny(403)"
      match {
        expr {
          expression = "request.method == 'GET' && request.path == '/api/v1/edge-test/waf' && evaluatePreconfiguredWaf('scannerdetection-v33-stable', {'sensitivity': 1})"
        }
      }
    }
  }

  dynamic "rule" {
    for_each = var.http_lab ? [1] : []
    content {
      description = "HTTP lab low-volume rate threshold"
      priority    = 910
      action      = "throttle"
      match {
        expr {
          expression = "request.method == 'GET' && request.path == '/api/v1/edge-test/rate'"
        }
      }
      rate_limit_options {
        conform_action = "allow"
        exceed_action  = "deny(429)"
        enforce_on_key = "IP"
        rate_limit_threshold {
          count        = 2
          interval_sec = 60
        }
      }
    }
  }

  dynamic "rule" {
    for_each = { sqli = 1000, xss = 1010 }
    content {
      description = "${upper(rule.key)} WAF, sensitivity 1"
      priority    = rule.value
      preview     = !contains(var.enforced_rules, rule.key)
      action      = "deny(403)"
      match {
        expr {
          expression = "evaluatePreconfiguredWaf('${rule.key}-v33-stable', {'sensitivity': 1})"
        }
      }
    }
  }

  rule {
    description = "Throttle authentication POST requests by client IP"
    priority    = 2000
    preview     = !contains(var.enforced_rules, "auth-rate")
    action      = "throttle"
    match {
      expr {
        expression = "request.method == 'POST' && request.path.lower().matches('^/api/v1/auth/(?:login|register|refresh)/?$')"
      }
    }
    rate_limit_options {
      conform_action = "allow"
      exceed_action  = "deny(429)"
      enforce_on_key = "IP"
      rate_limit_threshold {
        count        = 60
        interval_sec = 60
      }
    }
  }

  rule {
    description = "Allow remaining requests to reach application authorization"
    priority    = 2147483647
    action      = "allow"
    match {
      versioned_expr = "SRC_IPS_V1"
      config {
        src_ip_ranges = ["*"]
      }
    }
  }
}
