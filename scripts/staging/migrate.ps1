# Apply schema to the staging Supabase database only, then rotate the seeded admin password.

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Assert-StagingTarget.ps1')

$repoRoot = Get-RepoRoot
$stateDir = Join-Path $repoRoot '.staging'
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null

$databaseUrl = Get-StagingDatabaseUrl

$env:DATABASE_URL = $databaseUrl
Push-Location (Join-Path $repoRoot 'backend')
try {
  npx tsx src/scripts/assertStagingDatabase.ts
  if ($LASTEXITCODE -ne 0) { throw 'Staging database guard failed.' }
  npm run db:migrate
  if ($LASTEXITCODE -ne 0) { throw 'Staging migrate failed.' }

  $adminPasswordFile = Join-Path $stateDir 'admin-password.txt'
  if (-not (Test-Path $adminPasswordFile)) {
    [System.IO.File]::WriteAllText($adminPasswordFile, (New-StagingSecretValue -Length 18))
  }
  $env:STAGING_ADMIN_PASSWORD = [System.IO.File]::ReadAllText($adminPasswordFile).Trim()
  npx tsx src/scripts/rotateStagingAdmin.ts
  if ($LASTEXITCODE -ne 0) { throw 'Failed to rotate staging admin password.' }
} finally {
  Pop-Location
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  Remove-Item Env:STAGING_ADMIN_PASSWORD -ErrorAction SilentlyContinue
}

Write-Host 'Staging migrate complete on the Supabase database.'
