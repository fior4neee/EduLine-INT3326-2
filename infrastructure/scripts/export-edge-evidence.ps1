#requires -Version 7.2
<#
.SYNOPSIS
Save GCP metadata for the EduLine HTTP lab before creation, while running, or after teardown.
.EXAMPLE
./export-edge-evidence.ps1 -Stage Live -EvidenceDir ./docs/evidence/2026-11-14
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Before','Live','After')][string]$Stage,
    [Parameter(Mandatory)][string]$EvidenceDir,
    [string]$GcloudPath = 'gcloud'
)

$ErrorActionPreference = 'Stop'
$project = 'gen-lang-client-0192726533'
$region = 'asia-southeast1'
$bucket = "$project-eduline-web"
$cli = Get-Command $GcloudPath -ErrorAction Stop | Select-Object -First 1
$fileName = @{ Before='01-before.json'; Live='02-live.json'; After='09-after.json' }[$Stage]
$directory = [IO.Directory]::CreateDirectory($EvidenceDir).FullName
$path = Join-Path $directory $fileName
if (Test-Path -LiteralPath $path) { throw "Evidence already exists: $path. Use a new directory for another capture." }

$report = [ordered]@{
    project = $project
    region = $region
    stage = $Stage
    startedUtc = [DateTime]::UtcNow.ToString('o')
    inventory = [ordered]@{}
    details = [ordered]@{}
}

function Read-Metadata([string[]]$Arguments) {
    # Any CLI warning can mean a partial list. Do not leak full diagnostic messages.
    $ErrorActionPreference = 'Continue'
    $lines = @(& $cli @Arguments "--project=$project" --quiet --verbosity=warning 2>&1)
    $errors = @($lines | Where-Object { $_ -is [Management.Automation.ErrorRecord] })
    if ($LASTEXITCODE -ne 0 -or $errors.Count) {
        throw "Could not verify gcloud $($Arguments[0..2] -join ' '); check API, IAM and network access."
    }
    $json = ($lines -join "`n").Trim()
    if (!$json.StartsWith('{') -and !$json.StartsWith('[')) { throw 'Incomplete CLI response; expected JSON.' }
    $json | ConvertFrom-Json -AsHashtable
}

function Write-Snapshot($Destination) {
    $data = [Text.Encoding]::UTF8.GetBytes(($report | ConvertTo-Json -Depth 35) + [Environment]::NewLine)
    $stream = [IO.File]::Open($Destination, 'CreateNew', 'Write', 'None')
    try { $stream.Write($data, 0, $data.Length) } finally { $stream.Dispose() }
}

$collections = @(
    @{type='addresses';              name='eduline-edge-ip';    fields='name,address,addressType,ipVersion,status,networkTier,users'}
    @{type='forwarding-rules';       name='eduline-edge-http';  fields='name,IPAddress,IPProtocol,portRange,target,networkTier,loadBalancingScheme'}
    @{type='target-http-proxies';    name='eduline-edge-http';  fields='name,urlMap'}
    @{type='url-maps';               name='eduline-edge-app';   fields='name,defaultService,hostRules,pathMatchers'}
    @{type='backend-services';       name='eduline-edge-api';   fields='name,protocol,loadBalancingScheme,enableCDN,securityPolicy,backends,logConfig'}
    @{type='backend-buckets';        name='eduline-edge-web';   fields='name,bucketName,enableCdn,cdnPolicy'}
    @{type='network-endpoint-groups';name='eduline-edge-neg';   fields='name,region,networkEndpointType,cloudRun'}
    @{type='security-policies';      name='eduline-edge-armor'; fields='name,type,rules'}
)
$currentHttpLog = $env:CLOUDSDK_CORE_LOG_HTTP
$currentFileLog = $env:CLOUDSDK_CORE_DISABLE_FILE_LOGGING
try {
    $env:CLOUDSDK_CORE_LOG_HTTP = 'false'
    $env:CLOUDSDK_CORE_DISABLE_FILE_LOGGING = 'true'
    $issues = [Collections.Generic.List[string]]::new()
    foreach ($item in $collections) {
        $isNeg = $item.type -eq 'network-endpoint-groups'
        $scopeId = if ($isNeg) { "regions/$region" } else { 'global' }
        # Filtering empty lists in gcloud can produce a warning for missing filter keys.
        # Select exact resource links locally; publish only matches within this project and scope.
        $rows = @(Read-Metadata @('compute',$item.type,'list','--format=json(name,selfLink)'))
        $expectedPath = "/projects/$project/$scopeId/"
        $actual = @(foreach ($row in $rows) {
            if (!$row.name -or !$row.selfLink) { throw 'Compute list missing required identity metadata.' }
            if ($row.name -ceq $item.name -and $row.selfLink.Contains($expectedPath)) { $row.name }
        })
        $report.inventory[$item.type] = @{target=$item.name; scope=$scopeId; found=$actual}
        if ($Stage -eq 'Live' -and $actual.Count -eq 1) {
            $scope = if ($isNeg) { "--region=$region" } else { '--global' }
            $report.details[$item.type] = Read-Metadata @('compute',$item.type,'describe',$item.name,$scope,"--format=json($($item.fields))")
        } elseif ($Stage -eq 'Live' -or $actual.Count) {
            $issues.Add("$($item.type)/$($item.name): $($actual.Count) found")
        }
    }
    $buckets = @(Read-Metadata @('storage','buckets','list','--raw','--format=json(name)'))
    $bucketNames = @(foreach ($row in $buckets) {
        if (!$row.name) { throw 'Storage list missing bucket name.' }
        if ($row.name -ceq $bucket) { $row.name }
    })
    $report.inventory['storage-buckets'] = @{target=$bucket; found=$bucketNames}
    if ($Stage -eq 'Live' -and $bucketNames.Count -eq 1) {
        $report.details['storage-bucket'] = Read-Metadata @('storage','buckets','describe',"gs://$bucket",'--raw','--format=json(name,location,storageClass,iamConfiguration.uniformBucketLevelAccess.enabled,softDeletePolicy.retentionDurationSeconds)')
        $report.details['objects'] = @(foreach ($key in 'index.html','assets/eduline-cdn-probe-v1.txt') {
            Read-Metadata @('storage','objects','describe',"gs://$bucket/$key",'--raw','--format=json(name,bucket,generation,size,cacheControl,contentType)')
        })
    } elseif ($Stage -eq 'Live' -or $bucketNames.Count) {
        $issues.Add("storage-buckets/${bucket}: $($bucketNames.Count) found")
    }

    if ($Stage -ne 'Live') {
        # The GA storage ls command uses a specific no-match error for an empty provider listing.
        $ErrorActionPreference = 'Continue'
        $raw = @(& $cli storage ls --buckets --soft-deleted --exhaustive 'gs://' "--project=$project" --quiet --verbosity=warning 2>&1)
        $code = $LASTEXITCODE
        $ErrorActionPreference = 'Stop'
        $diagnostics = @($raw | Where-Object { $_ -is [Management.Automation.ErrorRecord] })
        if (($code -ne 0 -or $diagnostics.Count) -and
            !(($raw -join "`n").Trim() -ceq 'ERROR: (gcloud.storage.ls) One or more URLs matched no objects.')) {
            throw 'Soft-deleted bucket inventory is incomplete.'
        }
        $softMatches = @($raw | Where-Object { "$_".Trim() -cmatch "^gs://$([regex]::Escape($bucket))(?:/?#\d+)?/?$" })
        $report.inventory['soft-deleted-buckets'] = @{target=$bucket; count=$softMatches.Count}
        if ($softMatches.Count) { $issues.Add("Soft-deleted bucket $bucket still exists.") }
    }
    if ($issues.Count) { throw ($issues -join '; ') }
    $report.result = if ($Stage -eq 'Live') { 'Expected HTTP lab resources found' } else { 'All listed HTTP lab targets absent' }
    $report.finishedUtc = [DateTime]::UtcNow.ToString('o')
    Write-Snapshot $path
    Write-Output $path
} catch {
    $report.result = 'INCOMPLETE'
    $report.finishedUtc = [DateTime]::UtcNow.ToString('o')
    $partial = Join-Path $directory ("{0}-incomplete-{1}.json" -f [IO.Path]::GetFileNameWithoutExtension($fileName), [Guid]::NewGuid().ToString('N').Substring(0,8))
    Write-Snapshot $partial
    throw
} finally {
    $env:CLOUDSDK_CORE_LOG_HTTP = $currentHttpLog
    $env:CLOUDSDK_CORE_DISABLE_FILE_LOGGING = $currentFileLog
}
