# EduLine M6 - cloud-data-plan.md 6.1 / storage-cdn-iam.md sections 1, 3, 5.
# Plan and Verify are read-only. Create and Configure change shared GCP resources.
# M1 must approve IAM. No secrets, database, CDN, deployment or deletion here.
[CmdletBinding()]
param(
    [ValidateSet('Plan', 'Create', 'Configure', 'Verify')]
    [string]$Phase = 'Plan'
)
$ErrorActionPreference = 'Stop'
$Project = 'gen-lang-client-0192726533'
$ProjectNumber = '1050071283478'
$Region = 'asia-southeast1'
$ApiSa = "sa-api@$Project.iam.gserviceaccount.com"
$Buckets = @('eduline-media', 'eduline-submissions')
$CorsFile = Join-Path $PSScriptRoot 'storage-cors.json'
$Gcloud = (Get-Command gcloud.cmd -ErrorAction Stop).Source

function Invoke-Cloud {
    param([string[]]$CloudArgs)
    & $Gcloud @CloudArgs "--project=$Project"
    if ($LASTEXITCODE -ne 0) { throw "gcloud failed (exit $LASTEXITCODE). Stop and review the error above." }
}
function Get-BucketNames {
    $out = Invoke-Cloud -CloudArgs @('storage','buckets','list','--format=value(name)')
    @($out | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}
function Assert-PrivateBucket {
    param([string]$Name)
    if ($Name -notin @(Get-BucketNames)) { throw "Bucket $Name is not listed in this project." }
    $meta = (Invoke-Cloud -CloudArgs @('storage','buckets','describe',"gs://$Name",'--raw','--format=json') | Out-String) | ConvertFrom-Json
    if ([string]$meta.projectNumber -ne $ProjectNumber -or $meta.location -ne $Region -or
        $meta.iamConfiguration.uniformBucketLevelAccess.enabled -ne $true -or
        $meta.iamConfiguration.publicAccessPrevention -ne 'enforced') {
        throw "Bucket $Name does not match approved project, region or privacy settings. Do not change it automatically."
    }
}
function Confirm-Change {
    param([string]$Action)
    Write-Host "Cloud changes: $Action in $Project. M1 approval required."
    if ((Read-Host 'Type YES to proceed') -cne 'YES') { throw 'Cancelled. No changes made by this phase.' }
}

$actual = (Invoke-Cloud -CloudArgs @('projects','describe',$Project,'--format=value(projectNumber)') | Out-String).Trim()
if ($actual -ne $ProjectNumber) { throw 'Unexpected project number.' }
Write-Host "Project: $Project; region: $Region; phase: $Phase"

switch ($Phase) {
    'Plan' {
        Invoke-Cloud -CloudArgs @('auth','list','--filter=status:ACTIVE','--format=value(account)')
        Invoke-Cloud -CloudArgs @('storage','buckets','list','--format=value(name)')
        Invoke-Cloud -CloudArgs @('iam','service-accounts','describe',$ApiSa,'--format=value(email)')
        Invoke-Cloud -CloudArgs @('services','list','--enabled','--filter=config.name=iamcredentials.googleapis.com','--format=value(config.name)')
        Write-Host 'Planned: two private STANDARD buckets; bucket-level objectAdmin for sa-api; self Token Creator; localhost CORS.'
        Write-Host 'No resources changed. If IAM Credentials API is not listed, ask M1 before enabling.'
    }
    'Create' {
        Confirm-Change 'Create only missing media and submissions buckets'
        foreach ($name in $Buckets) {
            if ($name -in @(Get-BucketNames)) {
                Assert-PrivateBucket $name
                Write-Host "Already present and private: $name"
            } else {
                # Names are globally unique. A collision stops the script; never reuse a foreign bucket.
                Invoke-Cloud -CloudArgs @('storage','buckets','create',"gs://$name","--location=$Region",'--default-storage-class=STANDARD','--uniform-bucket-level-access','--public-access-prevention')
                Assert-PrivateBucket $name
            }
        }
    }
    'Configure' {
        foreach ($name in $Buckets) { Assert-PrivateBucket $name }
        if (-not (Test-Path -LiteralPath $CorsFile -PathType Leaf)) { throw 'Missing storage-cors.json.' }
        $null = Get-Content -LiteralPath $CorsFile -Raw | ConvertFrom-Json
        Confirm-Change 'Grant sa-api scoped IAM and set CORS on both private buckets'
        foreach ($name in $Buckets) {
            Invoke-Cloud -CloudArgs @('storage','buckets','add-iam-policy-binding',"gs://$name","--member=serviceAccount:$ApiSa",'--role=roles/storage.objectAdmin','--condition=None')
            Invoke-Cloud -CloudArgs @('storage','buckets','update',"gs://$name","--cors-file=$CorsFile")
        }
        # Self-binding only, not project-wide and not a user impersonation grant.
        Invoke-Cloud -CloudArgs @('iam','service-accounts','add-iam-policy-binding',$ApiSa,"--member=serviceAccount:$ApiSa",'--role=roles/iam.serviceAccountTokenCreator','--condition=None')
    }
    'Verify' {
        foreach ($name in $Buckets) {
            Assert-PrivateBucket $name
            Invoke-Cloud -CloudArgs @('storage','buckets','describe',"gs://$name",'--raw','--format=json(name,projectNumber,location,storageClass,iamConfiguration,cors)')
            Invoke-Cloud -CloudArgs @('storage','buckets','get-iam-policy',"gs://$name",'--format=json')
        }
        Invoke-Cloud -CloudArgs @('iam','service-accounts','get-iam-policy',$ApiSa,'--format=json')
        Write-Host 'Review inherited project IAM and test effective sa-api permissions separately; this output is not runtime acceptance.'
    }
}
