<# Inspect only a saved Terraform plan for the EduLine HTTP lab. A mismatch terminates the script. #>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$PlanFile,
    [Parameter(Mandatory)][ValidateSet('origins', 'frontend')][string]$Root,
    [Parameter(Mandatory)][ValidateSet('Create', 'Destroy')][string]$Operation,
    [string]$TerraformPath = 'terraform'
)
$ErrorActionPreference = 'Stop'
$project = 'gen-lang-client-0192726533'
$bucket = "$project-eduline-web"
$rootPath = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "../edge/$Root")).Path
$planPath = (Resolve-Path -LiteralPath $PlanFile).Path
$planJson = & $TerraformPath "-chdir=$rootPath" show -json $planPath
if ($LASTEXITCODE -ne 0) { throw 'Could not read saved plan with this root and provider.' }
$plan = ($planJson -join "`n") | ConvertFrom-Json
if ($plan.variables.project_id.value -cne $project) { throw 'Unexpected project in saved plan.' }

# Values are the exact expected remote names for these two roots in HTTP lab mode.
$names = if ($Root -eq 'origins') {
    if (!$plan.variables.http_lab.value -or $plan.variables.region.value -cne 'asia-southeast1') {
        throw 'Expected HTTP lab in asia-southeast1.'
    }
    @{
        'google_compute_global_address.edge' = 'eduline-edge-ip'
        'google_compute_region_network_endpoint_group.api' = 'eduline-edge-neg'
        'google_compute_backend_service.api' = 'eduline-edge-api'
        'google_compute_security_policy.api' = 'eduline-edge-armor'
        'google_compute_backend_bucket.web' = 'eduline-edge-web'
        'google_storage_bucket.web' = $bucket
        'google_storage_bucket_iam_member.public_web_read' = $bucket
        'google_storage_bucket_object.index[0]' = 'index.html'
        'google_storage_bucket_object.probe[0]' = 'assets/eduline-cdn-probe-v1.txt'
    }
} else {
    if ($plan.variables.hostname.value -or $plan.variables.redirect_http_to_https.value) {
        throw 'Expected HTTP only.'
    }
    @{
        'google_compute_url_map.app' = 'eduline-edge-app'
        'google_compute_target_http_proxy.edge' = 'eduline-edge-http'
        'google_compute_global_forwarding_rule.http' = 'eduline-edge-http'
    }
}
$allowedAction = if ($Operation -eq 'Create') { 'create' } else { 'delete' }
$writes = 0
foreach ($row in $plan.resource_changes) {
    if ($row.mode -eq 'data') { continue }
    $action = $row.change.actions -join ','
    if (!$names.ContainsKey($row.address)) { throw "Unexpected managed address: $($row.address)" }
    if ($action -notin @($allowedAction, 'no-op')) { throw "Unexpected action $action on $($row.address)." }
    $v = if ($action -eq 'delete') { $row.change.before } else { $row.change.after }
    if ($v.project -and $v.project -cne $project) { throw 'Unexpected resource project.' }
    # Google serializes the bucket IAM resource using "b/<name>" after creation.
    $name = if ($row.type -eq 'google_storage_bucket_iam_member') { $v.bucket -creplace '^b/', '' } else { $v.name }
    if ($name -cne $names[$row.address]) { throw "Unexpected target for $($row.address)." }
    if ($row.type -eq 'google_storage_bucket_iam_member' -and
        ($v.role -ne 'roles/storage.objectViewer' -or $v.member -ne 'allUsers')) { throw 'Unexpected bucket IAM.' }
    if ($row.type -eq 'google_storage_bucket_object' -and $v.bucket -cne $bucket) { throw 'Unexpected object bucket.' }
    if ($row.type -eq 'google_storage_bucket' -and $v.force_destroy) { throw 'Unsafe force_destroy.' }
    if ($action -ne 'no-op') { $writes++ }
    Write-Output "$action $($row.address)  $name"
}
Write-Output "Checked $writes planned changes for $Root ($Operation)."
