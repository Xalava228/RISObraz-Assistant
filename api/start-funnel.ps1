param(
    [Parameter(Mandatory)]
    [string] $Origin,
    [Parameter(Mandatory)]
    [string] $NodePath,
    [int] $Port = 4188
)

$ErrorActionPreference = 'Stop'
$env:RISOBRAZ_PUBLIC_ORIGIN = $Origin
$env:RISOBRAZ_PUBLIC_PROXY = 'tailscale'
$env:RISOBRAZ_API_PORT = [string] $Port

& $NodePath (Join-Path $PSScriptRoot 'server.mjs')
exit $LASTEXITCODE
