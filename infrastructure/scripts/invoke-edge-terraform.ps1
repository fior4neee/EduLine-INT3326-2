#requires -Version 7.2
<# Runs Terraform with the active gcloud user's short-lived credential or existing ADC.
   Keeps credentials out of state, command-line arguments, plans and evidence. #>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('origins','frontend')][string]$Root,
    [Parameter(Mandatory)][ValidateSet('Init','PlanCreate','ApplyCreate','PlanDestroy','ApplyDestroy','State','IP')][string]$Step,
    [Parameter(Mandatory)][string]$StateDir,
    [string]$TerraformPath = 'terraform',
    [string]$GcloudPath = 'gcloud',
    [switch]$UseAdc,
    [string]$ProviderMirror
)
$ErrorActionPreference = 'Stop'
$project = 'gen-lang-client-0192726533'
$module = (Resolve-Path (Join-Path $PSScriptRoot "../edge/$Root")).Path
$dir = [IO.Path]::GetFullPath($StateDir)
if (![IO.Path]::IsPathRooted($StateDir)) { throw 'Use an absolute private state directory.' }
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if ($dir -eq $repo -or $dir.StartsWith($repo + [IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw 'Keep state and saved plans outside the checkout.' }
$tf = (Get-Command $TerraformPath -ErrorAction Stop | Select-Object -First 1).Source
$tfEnv = @('TF_DATA_DIR','CHECKPOINT_DISABLE','TF_IN_AUTOMATION','TF_LOG','TF_LOG_PATH','TF_LOG_CORE','TF_LOG_PROVIDER','GOOGLE_OAUTH_ACCESS_TOKEN','CLOUDSDK_CORE_LOG_HTTP','CLOUDSDK_CORE_DISABLE_FILE_LOGGING','TF_CLI_ARGS','TF_VAR_hostname','TF_VAR_http_lab','TF_VAR_redirect_http_to_https','TF_VAR_enforced_rules','TF_VAR_enable_preview_logging')
$old = @{}
foreach ($name in $tfEnv) { $old[$name] = [Environment]::GetEnvironmentVariable($name) }
try {
    foreach ($name in $tfEnv) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
    if (Get-ChildItem Env:TF_CLI_ARGS_* -ErrorAction SilentlyContinue) { throw 'Unset per-command TF_CLI_ARGS_* overrides and retry.' }
    $env:TF_DATA_DIR = Join-Path $dir "$Root-data"
    $env:CHECKPOINT_DISABLE = '1'
    $env:TF_IN_AUTOMATION = '1'
    $env:CLOUDSDK_CORE_LOG_HTTP = 'false'
    $env:CLOUDSDK_CORE_DISABLE_FILE_LOGGING = 'true'
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $destroy = $Step -like '*Destroy'
    $operation = if ($destroy) { 'Destroy' } else { 'Create' }
    $plan = Join-Path $dir "$Root-$operation.tfplan"
    if (!$UseAdc -and $Step -in 'PlanCreate','ApplyCreate','PlanDestroy','ApplyDestroy') {
        $credential = @(& $GcloudPath auth print-access-token "--project=$project" --quiet)
        if ($LASTEXITCODE -ne 0 -or $credential.Count -ne 1 -or !$credential[0]) { throw 'Cannot authenticate using the active gcloud session.' }
        $env:GOOGLE_OAUTH_ACCESS_TOKEN = $credential[0]
        $credential = $null
    }
    $argsTf = switch ($Step) {
        Init {
            @('init','-input=false','-lockfile=readonly',"-backend-config=path=$(Join-Path $dir "$Root.tfstate")")
            if ($ProviderMirror) { "-plugin-dir=$ProviderMirror" }
        }
        { $_ -in 'PlanCreate','PlanDestroy' } {
            @('plan','-input=false',"-out=$plan","-var=project_id=$project")
            if ($Root -eq 'origins') { @('-var=http_lab=true','-var=region=asia-southeast1') }
            if ($destroy) { '-destroy' }
        }
        { $_ -in 'ApplyCreate','ApplyDestroy' } {
            & (Join-Path $PSScriptRoot 'confirm-edge-plan.ps1') -PlanFile $plan -Root $Root -Operation $operation -TerraformPath $tf | Out-Host
            @('apply','-input=false',$plan)
        }
        State { @('state','list') }
        IP { @('output','-raw','ipv4') }
    }
    & $tf "-chdir=$module" @argsTf
    if ($LASTEXITCODE -ne 0) { throw "Terraform $Root $Step returned $LASTEXITCODE. Preserve state and inspect before retrying." }
    if ($Step -in 'PlanCreate','PlanDestroy') {
        & (Join-Path $PSScriptRoot 'confirm-edge-plan.ps1') -PlanFile $plan -Root $Root -Operation $operation -TerraformPath $tf
    }
} finally {
    foreach ($name in $tfEnv) {
        if ($null -eq $old[$name]) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
        else { [Environment]::SetEnvironmentVariable($name, $old[$name]) }
    }
}
