#requires -Version 7.2
<# Exercises only the active EduLine forwarding rule. Saves status and selected log fields, never bodies or headers. #>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ipaddress]$EdgeIp,
    [Parameter(Mandatory)][string]$EvidencePath,
    [string]$GcloudPath = 'gcloud'
)
$ErrorActionPreference = 'Stop'
$project = 'gen-lang-client-0192726533'
$tag = 'EduLineSmoke' + [guid]::NewGuid().ToString('N')
$started = [DateTime]::UtcNow
$checks = [Collections.Generic.List[object]]::new()
$requests = [Collections.Generic.List[object]]::new()
$logs = @()
$report = [ordered]@{ project=$project; ip="$EdgeIp"; tag=$tag; utc=$started.ToString('o'); checks=$checks; requests=$requests }
if (Test-Path -LiteralPath $EvidencePath) { throw 'Choose a new evidence filename.' }
if ($EdgeIp.AddressFamily -ne 'InterNetwork') { throw 'Supply the IPv4 output from Terraform.' }
$file = [IO.Path]::GetFullPath($EvidencePath)
if (!(Test-Path -LiteralPath ([IO.Path]::GetDirectoryName($file)) -PathType Container)) { throw 'Create the evidence directory first.' }
$oldLog = $env:CLOUDSDK_CORE_LOG_HTTP
$oldFileLog = $env:CLOUDSDK_CORE_DISABLE_FILE_LOGGING
function Check($name, $ok) {
    $checks.Add([pscustomobject]@{check=$name; pass=[bool]$ok})
}
function Fetch([string]$Path, [string]$Agent = $tag) {
    $r = Invoke-WebRequest -Uri "http://$EdgeIp$Path" -UserAgent $Agent -NoProxy -MaximumRedirection 0 -SkipHttpErrorCheck -TimeoutSec 45
    $requests.Add([pscustomobject]@{path=$Path; status=[int]$r.StatusCode; age=($r.Headers.Age -join ''); cacheControl=($r.Headers.'Cache-Control' -join ',')})
    return $r
}
try {
    $env:CLOUDSDK_CORE_LOG_HTTP = 'false'
    $env:CLOUDSDK_CORE_DISABLE_FILE_LOGGING = 'true'
    $ipOnRule = & $GcloudPath compute forwarding-rules describe eduline-edge-http --global "--project=$project" --format='value(IPAddress)' --quiet
    if ($LASTEXITCODE -ne 0 -or "$ipOnRule".Trim() -cne $EdgeIp.ToString()) { throw 'IP does not match the project HTTP forwarding rule.' }
    # Allow time for the new URL map and origins to propagate before recording tests.
    $ready = $false
    for ($i = 0; $i -lt 20; $i++) {
        try {
            $root = Fetch '/'
            $ready = $root.StatusCode -eq 200 -and $root.Content -match 'EDULINE-HTTP-LAB-V1'
        } catch { $ready = $false }
        if ($ready) { break }
        if ($i -lt 19) { Start-Sleep -Seconds 12 }
    }
    Check 'HTTP serves fixture' $ready
    if (!$ready) { throw 'Frontend fixture was not ready in this window.' }
    $spa = Fetch '/courses/edge-demo'
    Check 'SPA route and uncached HTML' ($spa.StatusCode -eq 200 -and $spa.Content -match 'EDULINE-HTTP-LAB-V1' -and ($spa.Headers.'Cache-Control' -join ',') -match 'no-store')
    $docs = Fetch '/api/docs-json'
    Check 'Cloud Run API routing' ($docs.StatusCode -eq 200 -and $docs.Content -match '"openapi"' -and $docs.Content -match '/api/v1/health')
    $reserved = Fetch '/api/v1/internal/outbox/flush'
    Check 'Reserved path maps to missing API route' ($reserved.StatusCode -eq 404 -and $reserved.Content -match 'NOT_FOUND')
    $health = Fetch '/api/v1/health'
    $report.healthStatus = [int]$health.StatusCode
    $report.healthDependency = if ($health.StatusCode -eq 200 -and $health.Content -match '"up"') { 'database available' } elseif ($health.StatusCode -eq 503 -and $health.Content -match 'DATABASE_UNAVAILABLE') { 'database unavailable (application response)' } else { 'unverified; compare origin baseline' }

    $assetOK = $true
    for ($i = 0; $i -lt 4; $i++) {
        $asset = Fetch '/assets/eduline-cdn-probe-v1.txt'
        $assetOK = $assetOK -and $asset.StatusCode -eq 200 -and $asset.Content.Trim() -eq 'EDULINE-CDN-PROBE-V1' -and ($asset.Headers.'Cache-Control' -join ',') -match 'max-age=3600'
        if ($i -lt 3) { Start-Sleep -Seconds 2 }
    }
    Check 'Cacheable object and expected content' $assetOK
    $control = Fetch '/api/v1/edge-test/waf'
    $waf = Fetch '/api/v1/edge-test/waf' "Nikto/2.5.0 $tag"
    Check 'WAF control and blocked synthetic user-agent' ($control.StatusCode -eq 404 -and $waf.StatusCode -eq 403)
    $rateCodes = @(for ($i = 0; $i -lt 10; $i++) {
        $rate = Fetch '/api/v1/edge-test/rate'
        [int]$rate.StatusCode
        if ($rate.StatusCode -eq 429) { break }
    })
    Check 'Rate limit allows then throttles synthetic GET' ($rateCodes -contains 404 -and $rateCodes -contains 429)
    $filter = "resource.type=http_load_balancer AND resource.labels.forwarding_rule_name=eduline-edge-http AND httpRequest.userAgent:$tag"
    $projection = '--format=json(timestamp,insertId,httpRequest.requestUrl,httpRequest.status,httpRequest.cacheHit,jsonPayload.statusDetails,jsonPayload.enforcedSecurityPolicy.name,jsonPayload.enforcedSecurityPolicy.priority,jsonPayload.enforcedSecurityPolicy.outcome,jsonPayload.enforcedSecurityPolicy.preconfiguredExprIds,jsonPayload.enforcedSecurityPolicy.rateLimitAction.outcome)'
    for ($i = 0; $i -lt 9; $i++) {
        $raw = & $GcloudPath logging read $filter "--project=$project" --freshness=30m --limit=100 $projection --quiet
        if ($LASTEXITCODE -ne 0) { throw 'Unable to read the restricted LB test log fields.' }
        $logs = @(foreach ($entry in (($raw -join "`n") | ConvertFrom-Json)) {
            $uri = $entry.httpRequest.requestUrl -as [uri]
            if (!$uri -or !$uri.IsAbsoluteUri -or $uri.Host -ne $EdgeIp.ToString() -or $uri.AbsolutePath -notin $requests.path) { continue }
            $entry.httpRequest.PSObject.Properties.Remove('requestUrl')
            $entry | Add-Member -NotePropertyName path -NotePropertyValue $uri.AbsolutePath
            $entry
        })
        $hit = @($logs | Where-Object { $_.path -eq '/assets/eduline-cdn-probe-v1.txt' -and $_.httpRequest.cacheHit -eq $true -and $_.httpRequest.status -eq 200 }).Count -gt 0
        $policies = @($logs | ForEach-Object { $_.jsonPayload.enforcedSecurityPolicy } | Where-Object name -eq 'eduline-edge-armor')
        $signature = @($policies | Where-Object { $_.priority -eq 900 -and $_.outcome -eq 'DENY' -and $_.preconfiguredExprIds -match '913100' }).Count -gt 0
        $threshold = @($policies | Where-Object { $_.priority -eq 910 -and $_.rateLimitAction.outcome -eq 'RATE_LIMIT_THRESHOLD_EXCEED' }).Count -gt 0
        if ($hit -and $signature -and $threshold) { break }
        if ($i -lt 8) { Start-Sleep -Seconds 15 }
    }
    Check 'CDN cache hit recorded by Google' $hit
    Check 'Armor policy priority 900 and native signature 913100' $signature
    Check 'Armor policy priority 910 and exceeded rate threshold' $threshold
} catch {
    $report.error = 'Test interrupted. Inspect the failing step before retrying or teardown.'
    throw
} finally {
    $report.logs = $logs
    $report.finishedUtc = [DateTime]::UtcNow.ToString('o')
    $report | ConvertTo-Json -Depth 9 | Set-Content -LiteralPath $file -Encoding utf8
    $env:CLOUDSDK_CORE_LOG_HTTP = $oldLog
    $env:CLOUDSDK_CORE_DISABLE_FILE_LOGGING = $oldFileLog
    $checks | Format-Table
}
if (@($checks | Where-Object { !$_.pass }).Count) { throw "Some checks failed. Evidence: $file" }
