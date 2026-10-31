$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node.exe -ErrorAction Stop).Source
$configPath = Join-Path $env:USERPROFILE ".config\omp-remote\config.json"

if (-not (Test-Path $configPath)) {
    throw "Missing config: $configPath. Run windows\Install-OmpMobile.ps1 first."
}

Set-Location $RepoRoot
$logDir = Join-Path $PSScriptRoot "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logPath = Join-Path $logDir "bridge.log"

& $node "src\index.js" 2>&1 | Tee-Object -FilePath $logPath -Append
