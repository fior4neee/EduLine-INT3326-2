<#
.SYNOPSIS
Review a built EduLine frontend, or publish it to the project's dedicated web bucket.
.DESCRIPTION
Build frontend with VITE_API_BASE_URL=/api/v1 and keep the approved dist as a
private release artifact. No cloud call is made without -Publish. Run one release
at a time. Uploads keep existing objects, so old pages can still load their bundles.
To roll back, republish the previous complete dist with the current index generation.
For the first publish the expected generation is 0. For an update, obtain it with
gcloud storage objects describe gs://gen-lang-client-0192726533-eduline-web/index.html --format="value(generation)"
.PARAMETER GcloudPath
Path to the Google Cloud CLI if gcloud is not on PATH. Only used with -Publish.
.EXAMPLE
.\infrastructure\scripts\publish-edge-web.ps1
.EXAMPLE
.\infrastructure\scripts\publish-edge-web.ps1 -Publish -ExpectedIndexGeneration 0
#>
[CmdletBinding()]
param(
    [string]$DistPath = (Join-Path $PSScriptRoot '../../frontend/dist'),
    [switch]$Publish,
    [string]$GcloudPath = 'gcloud',
    [ValidatePattern('^(0|[1-9][0-9]*)$')]
    [string]$ExpectedIndexGeneration = '0'
)
$ErrorActionPreference = 'Stop'
$project = 'gen-lang-client-0192726533'
$bucket = "gs://${project}-eduline-web"
$frontend = Join-Path $PSScriptRoot '../../frontend'
$types = @{
    '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'
    '.css' = 'text/css; charset=utf-8'; '.woff2' = 'font/woff2'; '.woff' = 'font/woff'
    '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.ico' = 'image/x-icon'
    '.webp' = 'image/webp'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'
}

$root = Get-Item -LiteralPath $DistPath
if (!$root.PSIsContainer -or ($root.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Provide a local Vite dist directory.'
}
$publicFiles = @(git -C $frontend ls-files -- public)
if ($LASTEXITCODE -ne 0) { throw 'Cannot determine the tracked frontend/public asset paths.' }
$pending = [Collections.Generic.Stack[IO.DirectoryInfo]]::new()
$pending.Push($root)
$files = @(
    while ($pending.Count) {
        foreach ($item in (Get-ChildItem -LiteralPath $pending.Pop().FullName -Force)) {
            if ($item.Name.StartsWith('.') -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw 'Unexpected dotfile or link in dist. Review the build before publishing.'
            }
            $name = $item.FullName.Substring($root.FullName.Length).TrimStart('\', '/').Replace('\', '/')
            if ($name -cnotmatch '^[a-zA-Z0-9_-][a-zA-Z0-9_./-]*$') { throw 'Unexpected object name in dist.' }
            if ($item.PSIsContainer) {
                $pending.Push($item)
                continue
            }
            $hashed = $name -cmatch '^assets/[a-zA-Z0-9_-]+-[a-zA-Z0-9_-]{8,}\.(js|css|woff2?|png|jpe?g|webp|svg)$'
            if ($name -ceq 'index.html') {
                $cache = 'no-store'
            } elseif ($hashed) {
                $cache = 'public,max-age=31536000,immutable'
            } elseif ($publicFiles -ccontains "public/$name" -and $item.Extension -cmatch '^\.(svg|png|ico|webp|jpg|jpeg)$') {
                $cache = 'public,max-age=300'
            } else {
                throw 'Unexpected artifact in dist. Only the Vite entry, hashed assets and tracked public images are permitted.'
            }
            [pscustomobject]@{ Name = $name; Path = $item.FullName; Cache = $cache; Type = $types[$item.Extension]; Hashed = $hashed }
        }
    }
)
$index = @($files | Where-Object Name -CEQ 'index.html')
if ($index.Count -ne 1) { throw 'Missing Vite index.html.' }
$html = [IO.File]::ReadAllText($index[0].Path)
$refs = [regex]::Matches($html, '(?:src|href)=["'']/([^"''?#]+)["'']')
if (!($refs | Where-Object { $_.Groups[1].Value -cmatch '^assets/[^/]+\.js$' })) {
    throw 'index.html must reference the built Vite JavaScript entry.'
}
foreach ($ref in $refs) {
    if ($files.Name -cnotcontains $ref.Groups[1].Value) { throw 'index.html references a missing file.' }
}
$ordered = @($files | Where-Object Name -CNE 'index.html' | Sort-Object Name) + $index
if (!$Publish) {
    Write-Output "Local review for $bucket"
    $ordered | Select-Object Name, Cache, Type
    return
}

$previousHttpLog = $env:CLOUDSDK_CORE_LOG_HTTP
$previousFileLogging = $env:CLOUDSDK_CORE_DISABLE_FILE_LOGGING
try {
    $env:CLOUDSDK_CORE_LOG_HTTP = 'false'
    $env:CLOUDSDK_CORE_DISABLE_FILE_LOGGING = 'true'
    $owner = & $GcloudPath storage buckets describe $bucket --raw '--format=value(projectNumber)' "--project=$project" --quiet
    if ($LASTEXITCODE -ne 0 -or "$owner".Trim() -ne '1050071283478') { throw 'Web bucket project ownership could not be verified.' }
    foreach ($file in $ordered) {
        $flags = @("--project=$project", '--quiet', "--cache-control=$($file.Cache)", "--content-type=$($file.Type)")
        if ($file.Hashed) { $flags += '--no-clobber' }
        if ($file.Name -ceq 'index.html') { $flags += "--if-generation-match=$ExpectedIndexGeneration" }
        & $GcloudPath storage cp $file.Path "$bucket/$($file.Name)" @flags
        if ($LASTEXITCODE -ne 0) { throw "Upload stopped at $($file.Name). Check the live index generation before retrying." }
    }
} finally {
    $env:CLOUDSDK_CORE_LOG_HTTP = $previousHttpLog
    $env:CLOUDSDK_CORE_DISABLE_FILE_LOGGING = $previousFileLogging
}
