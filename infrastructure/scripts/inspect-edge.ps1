<#
.SYNOPSIS
Read-only inventory of EduLine load balancing, CDN and Cloud Armor resources.
.DESCRIPTION
Uses the active gcloud identity. Exit 0 means the requested lists completed,
2 means the Compute API is disabled, and an error means inventory is incomplete.
Compute resource selfLinks show the global or regional scope of each result.
.EXAMPLE
.\infrastructure\scripts\inspect-edge.ps1
#>
[CmdletBinding()]
param([string]$GcloudPath = 'gcloud')

$ErrorActionPreference = 'Stop'
$project = 'gen-lang-client-0192726533'
$region = 'asia-southeast1'
$gcloud = Get-Command $GcloudPath -ErrorAction Stop | Select-Object -First 1

function Read-GcloudList ([string]$Label, [string[]]$Arguments) {
    # gcloud can emit partial-list warnings on stderr even if the process succeeds.
    # Discard raw diagnostics so error pages and credential details never reach output.
    $ErrorActionPreference = 'Continue'
    $output = @(& $gcloud @Arguments "--project=$project" --quiet --verbosity=warning 2>&1)
    $code = $LASTEXITCODE
    $diagnostics = @($output | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] })
    if ($code -ne 0 -or $diagnostics.Count -gt 0) {
        $reason = if ("$diagnostics" -match 'PERMISSION_DENIED|403|does not have|forbidden') {
            'Check IAM list permissions for this project.'
        } else {
            'Check the active CLI identity, API availability, SDK version and network access.'
        }
        throw "$Label is UNKNOWN. gcloud returned exit $code or a diagnostic. $reason"
    }
    $json = ($output -join [Environment]::NewLine).Trim()
    if (!$json.StartsWith('[') -or !$json.EndsWith(']')) {
        throw "$Label is UNKNOWN. Expected a JSON list from gcloud."
    }
    try { $rows = ConvertFrom-Json -InputObject $json -ErrorAction Stop }
    catch { throw "$Label is UNKNOWN. gcloud returned an invalid JSON list." }
    # Windows PowerShell 5.1 returns the JSON array as one pipeline object.
    foreach ($row in $rows) { $row }
}

$previousHttpLog = $env:CLOUDSDK_CORE_LOG_HTTP
$previousFileLogging = $env:CLOUDSDK_CORE_DISABLE_FILE_LOGGING
try {
    $env:CLOUDSDK_CORE_LOG_HTTP = 'false'
    $env:CLOUDSDK_CORE_DISABLE_FILE_LOGGING = 'true'
    $enabled = @(Read-GcloudList 'Enabled services' @('services','list','--enabled',
        '--filter=config.name=compute.googleapis.com','--format=json(config.name)'))
    if ($enabled.Count -eq 0) {
        Write-Output "$project - compute.googleapis.com is disabled. Edge inventory is UNKNOWN. No Compute list was attempted."
        exit 2
    }
    if ($enabled.Count -ne 1 -or $enabled[0].config.name -ne 'compute.googleapis.com') {
        throw 'Compute API status is UNKNOWN. Unexpected Service Usage list result.'
    }

    # Query names and links only where richer config could contain customer-supplied data.
    $collections = [ordered]@{
        'addresses'            = 'name,selfLink,address,addressType,ipVersion,status,networkTier'
        'forwarding-rules'     = 'name,selfLink,IPAddress,loadBalancingScheme,portRange,target'
        'target-http-proxies'  = 'name,selfLink,urlMap'
        'target-https-proxies' = 'name,selfLink,urlMap,sslPolicy,sslCertificates,certificateMap'
        'url-maps'             = 'name,selfLink,defaultService'
        'ssl-certificates'     = 'name,selfLink,type,managed.status,managed.domains,expireTime'
        'ssl-policies'         = 'name,selfLink,profile,minTlsVersion'
        'backend-services'     = 'name,selfLink,loadBalancingScheme,enableCDN,securityPolicy,edgeSecurityPolicy,backends[].group'
        'backend-buckets'      = 'name,selfLink,bucketName,enableCDN,edgeSecurityPolicy'
        'security-policies'    = 'name,selfLink,type'
        'network-endpoint-groups' = 'name,selfLink,networkEndpointType,cloudRun.service'
    }
    foreach ($collection in $collections.Keys) {
        $arguments = @('compute', $collection, 'list', "--format=json($($collections[$collection]))")
        $label = $collection
        $rows = @(Read-GcloudList $label $arguments)
        if ($collection -eq 'network-endpoint-groups') {
            $rows = @($rows | Where-Object { $_.networkEndpointType -eq 'SERVERLESS' -and $_.selfLink -like "*/regions/$region/*" })
            $label = "serverless NEGs in $region"
        }
        Write-Output "$label - $($rows.Count) found"
        if ($rows.Count) { ConvertTo-Json -InputObject $rows -Depth 10 }
    }
} finally {
    $env:CLOUDSDK_CORE_LOG_HTTP = $previousHttpLog
    $env:CLOUDSDK_CORE_DISABLE_FILE_LOGGING = $previousFileLogging
}
