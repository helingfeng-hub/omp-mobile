[CmdletBinding()]
param(
    [string]$Distro = "Ubuntu",
    [string]$Roots = "",
    [int]$Port = 8787,
    [switch]$RegisterTask,
    [switch]$ConfigureTailscale
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot

function Fail([string]$Message) {
    throw $Message
}

if (-not $env:OS -or $env:OS -ne "Windows_NT") {
    Fail "This script must be run on Windows."
}

$node = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $node) {
    Fail "Node.js 20+ is required. Install it from https://nodejs.org/ and reopen PowerShell."
}
$nodeVersion = (& $node.Source --version).Trim()
if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.') {
    Fail "Could not read the Node.js version."
}
if ([int]$Matches[1] -lt 20) {
    Fail "Node.js 20+ is required; found $nodeVersion."
}

$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npm) {
    Fail "npm.cmd was not found. Reinstall Node.js with npm."
}

$wsl = Get-Command wsl.exe -ErrorAction SilentlyContinue
if (-not $wsl) {
    Fail "WSL is not installed. Run: wsl --install -d $Distro"
}
& $wsl.Source -d $Distro -- true
if ($LASTEXITCODE -ne 0) {
    Fail "WSL distro '$Distro' is not available. Run: wsl --install -d $Distro"
}

$wslHome = (& $wsl.Source -d $Distro -- printenv HOME).Trim()
if ($LASTEXITCODE -ne 0 -or -not $wslHome.StartsWith("/")) {
    Fail "Could not read HOME from WSL distro '$Distro'."
}

$wslOmp = (& $wsl.Source -d $Distro -- sh -c "command -v omp 2>/dev/null || true").Trim()
if (-not $wslOmp) {
    $candidate = "$wslHome/.local/bin/omp"
    & $wsl.Source -d $Distro -- test -x $candidate
    if ($LASTEXITCODE -eq 0) {
        $wslOmp = $candidate
    }
}
if (-not $wslOmp) {
    Fail "omp is not installed in WSL. Run: wsl -d $Distro -- bash -lc 'curl -fsSL https://omp.sh/install | sh'"
}

$wslTmux = (& $wsl.Source -d $Distro -- sh -c "command -v tmux 2>/dev/null || true").Trim()
$wslFuser = (& $wsl.Source -d $Distro -- sh -c "command -v fuser 2>/dev/null || true").Trim()
if (-not $wslTmux) {
    Fail "tmux is not installed in WSL. Run: wsl -d $Distro -- sudo apt install -y tmux"
}
if (-not $wslFuser) {
    Fail "fuser is not installed in WSL. Run: wsl -d $Distro -- sudo apt install -y psmisc"
}

if (-not $Roots) {
    $Roots = "$wslHome/projects"
}
& $wsl.Source -d $Distro -- mkdir -p $Roots
if ($LASTEXITCODE -ne 0) {
    Fail "Could not create the roots directory in WSL: $Roots"
}

$sessionDir = "\\wsl$\$Distro" + $wslHome.TrimEnd("/").Replace("/", "\") + "\.omp\agent\sessions"
$configDir = Join-Path $env:USERPROFILE ".config\omp-remote"
New-Item -ItemType Directory -Force -Path $configDir | Out-Null
$configPath = Join-Path $configDir "config.json"
if (Test-Path $configPath) {
    Copy-Item $configPath "$configPath.bak-$(Get-Date -Format yyyyMMddHHmmss)"
}

$config = [ordered]@{
    adapter = "wsl"
    wslDistro = $Distro
    roots = @($Roots)
    ompBin = $wslOmp
    sessionDir = $sessionDir
    host = "127.0.0.1"
    port = $Port
    displayName = $env:COMPUTERNAME
}
$json = $config | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText($configPath, $json, (New-Object System.Text.UTF8Encoding($false)))

Push-Location $RepoRoot
try {
    & $npm.Source ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) {
        Fail "npm ci failed."
    }
} finally {
    Pop-Location
}

$tokenScript = @'
import { loadConfig } from "./src/config.js";
const config = loadConfig();
process.stdout.write(config.token);
'@
$token = (& $node.Source --input-type=module -e $tokenScript).Trim()
if ($LASTEXITCODE -ne 0 -or -not $token) {
    Fail "Could not create the bridge token."
}

Write-Host ""
Write-Host "omp mobile bridge configured."
Write-Host "  config:  $configPath"
Write-Host "  token:   $token"
Write-Host "  roots:   $Roots"
Write-Host "  session: $sessionDir"
Write-Host "  start:   powershell -ExecutionPolicy Bypass -File `"$PSScriptRoot\Start-OmpMobile.ps1`""
Write-Host ""
Write-Host "Next:"
Write-Host "  1. Start the bridge with the command above."
Write-Host "  2. Install Tailscale on Windows and the phone, same tailnet."
Write-Host "  3. Run: tailscale serve --bg $Port"
Write-Host "  4. Open https://<host>.<tailnet>.ts.net/ on the phone and paste the token."
Write-Host ""

if ($RegisterTask) {
    try {
        & "$PSScriptRoot\Register-OmpMobileTask.ps1" -TaskName "omp-mobile"
    } catch {
        Write-Warning "Task registration failed. Run Register-OmpMobileTask.ps1 from an elevated PowerShell."
    }
}
if ($ConfigureTailscale) {
    try {
        & "$PSScriptRoot\Enable-Tailscale.ps1" -Port $Port
    } catch {
        Write-Warning $_.Exception.Message
    }
}
