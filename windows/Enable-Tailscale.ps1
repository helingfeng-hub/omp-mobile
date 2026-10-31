param(
    [int]$Port = 8787
)

$ErrorActionPreference = "Stop"
$candidates = @(
    (Get-Command tailscale.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue),
    "$env:ProgramFiles\Tailscale\tailscale.exe"
)
$tailscale = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $tailscale) {
    throw "Tailscale was not found. Install it from https://tailscale.com/download"
}

& $tailscale status *> $null
if ($LASTEXITCODE -ne 0) {
    throw "Tailscale is not logged in. Run 'tailscale up' and finish the browser login."
}

& $tailscale serve --bg $Port
if ($LASTEXITCODE -ne 0) {
    & $tailscale serve --bg "http://127.0.0.1:$Port"
}
if ($LASTEXITCODE -ne 0) {
    throw "tailscale serve failed. Check that HTTPS certificates are enabled for the tailnet."
}

& $tailscale serve status
Write-Host "Open https://<host>.<tailnet>.ts.net/ on the phone and paste the bridge token."
