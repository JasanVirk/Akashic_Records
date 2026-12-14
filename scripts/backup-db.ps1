# Creates a timestamped pg_dump of $env:DATABASE_URL into ./backups (git-ignored).
$ErrorActionPreference = "Stop"
if (-not $env:DATABASE_URL) { throw "DATABASE_URL is not set" }
if (-not (Get-Command pg_dump -ErrorAction SilentlyContinue)) { throw "pg_dump not found; install PostgreSQL client tools" }
$dir = Join-Path $PSScriptRoot "..\backups"
New-Item -ItemType Directory -Force $dir | Out-Null
$file = Join-Path $dir ("akashic-{0}.dump" -f (Get-Date -Format "yyyyMMdd-HHmmss"))
pg_dump --format=custom --no-owner --file $file $env:DATABASE_URL
Write-Host "Backup written to $file"
