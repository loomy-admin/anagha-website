# Create isolated staging resources. Database is a free Supabase project.
# Never touches production Cloud Run, Cloud SQL database `anagha`, the production bucket, or live domains.
#
# Usage (from repo root, after `gcloud auth login`):
#   powershell -File scripts/staging/setup.ps1

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Assert-StagingTarget.ps1')

Assert-StagingName -Name $StagingBucket -Kind 'bucket'
Assert-StagingService -Service $StagingBackendService
Assert-StagingService -Service $StagingFrontendService
Assert-StagingName -Name $StagingSchedulerJob -Kind 'scheduler job'
Assert-GcloudReady

$repoRoot = Get-RepoRoot
$stateDir = Join-Path $repoRoot '.staging'
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null

$databaseUrl = Get-StagingDatabaseUrl
[System.IO.File]::WriteAllText((Join-Path $stateDir 'database-url.txt'), $databaseUrl)

Write-Host "Enabling APIs on $StagingProject..."
gcloud services enable `
  run.googleapis.com `
  artifactregistry.googleapis.com `
  storage.googleapis.com `
  secretmanager.googleapis.com `
  iam.googleapis.com `
  cloudbuild.googleapis.com `
  cloudscheduler.googleapis.com `
  --project=$StagingProject
if ($LASTEXITCODE -ne 0) { throw 'Failed to enable GCP APIs.' }

function Ensure-Secret {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$Value,
    [switch]$UpdateIfExists
  )
  if (-not $Value) { throw "Secret $Name has an empty value." }
  $tmp = Join-Path $stateDir "$Name.tmp"
  [System.IO.File]::WriteAllText($tmp, $Value)
  $exists = Invoke-GcloudAllowFail secrets describe $Name --project=$StagingProject --format='value(name)'
  if ($exists.Code -eq 0) {
    if ($UpdateIfExists) {
      gcloud secrets versions add $Name --project=$StagingProject --data-file=$tmp | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Failed to update secret $Name." }
      Write-Host "Updated secret $Name."
    } else {
      Write-Host "Secret $Name already exists; leaving current version in place."
    }
  } else {
    gcloud secrets create $Name --project=$StagingProject --data-file=$tmp | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Failed to create secret $Name." }
    Write-Host "Created secret $Name."
  }
  Remove-Item $tmp -Force -ErrorAction SilentlyContinue
}

Ensure-Secret -Name 'anagha-staging-database-url' -Value $databaseUrl -UpdateIfExists
Ensure-Secret -Name 'anagha-staging-session-secret' -Value (New-StagingSecretValue -Length 32)
Ensure-Secret -Name 'anagha-staging-catalog-sync-secret' -Value (New-StagingSecretValue -Length 32)

$backendEnv = Join-Path $repoRoot 'backend\.env'
$webstoreSecret = Read-DotEnvValue -Path $backendEnv -Key 'WEBSTORE_SECRET'
if (-not $webstoreSecret) { throw 'backend/.env is missing WEBSTORE_SECRET for the develop ERP webstore.' }
Ensure-Secret -Name 'anagha-staging-webstore-secret' -Value $webstoreSecret

$razorpayKeyId = Read-DotEnvValue -Path $backendEnv -Key 'RAZORPAY_KEY_ID'
$razorpayKeySecret = Read-DotEnvValue -Path $backendEnv -Key 'RAZORPAY_KEY_SECRET'
if ($razorpayKeyId -and $razorpayKeyId -notlike 'rzp_test_*') {
  throw 'Refusing to copy a non-test Razorpay key into staging.'
}
if ($razorpayKeySecret) {
  Ensure-Secret -Name 'anagha-staging-razorpay-key-secret' -Value $razorpayKeySecret
}

$repo = Invoke-GcloudAllowFail artifacts repositories describe $StagingArtifactRepo --location=$StagingRegion --project=$StagingProject --format='value(name)'
if ($repo.Code -ne 0) {
  Write-Host "Creating Artifact Registry repo $StagingArtifactRepo..."
  gcloud artifacts repositories create $StagingArtifactRepo --repository-format=docker --location=$StagingRegion --project=$StagingProject
  if ($LASTEXITCODE -ne 0) { throw "Failed to create Artifact Registry repo $StagingArtifactRepo." }
}

$runtimeSa = "$StagingRuntimeSaName@$StagingProject.iam.gserviceaccount.com"
$saExists = Invoke-GcloudAllowFail iam service-accounts describe $runtimeSa --project=$StagingProject --format='value(email)'
if ($saExists.Code -ne 0) {
  Write-Host "Creating staging runtime service account $runtimeSa..."
  gcloud iam service-accounts create $StagingRuntimeSaName --project=$StagingProject --display-name='Anagha staging Cloud Run'
  if ($LASTEXITCODE -ne 0) { throw "Failed to create service account $runtimeSa." }
}

$account = (gcloud config get-value account).Trim()
gcloud iam service-accounts add-iam-policy-binding $runtimeSa `
  --project=$StagingProject `
  --member="user:$account" `
  --role='roles/iam.serviceAccountUser' `
  --quiet | Out-Null

$storageKeyFile = Join-Path $stateDir 'supabase-service-role.txt'
if (Test-Path $storageKeyFile) {
  Ensure-Secret -Name 'anagha-staging-supabase-service-role' -Value (Get-StagingSupabaseServiceRole) -UpdateIfExists
}

foreach ($secretName in @(
  'anagha-staging-database-url',
  'anagha-staging-session-secret',
  'anagha-staging-catalog-sync-secret',
  'anagha-staging-webstore-secret',
  'anagha-staging-razorpay-key-secret',
  'anagha-staging-supabase-service-role'
)) {
  $secret = Invoke-GcloudAllowFail secrets describe $secretName --project=$StagingProject --format='value(name)'
  if ($secret.Code -eq 0) {
    gcloud secrets add-iam-policy-binding $secretName `
      --project=$StagingProject `
      --member="serviceAccount:$runtimeSa" `
      --role='roles/secretmanager.secretAccessor' `
      --quiet | Out-Null
  }
}

Write-Host ''
Write-Host 'Staging resources are ready.'
Write-Host '  Database : free Supabase project (Session pooler)'
Write-Host '  Storage  : Supabase Storage bucket on anagha develop'
Write-Host "  Services : $StagingBackendService / $StagingFrontendService"
Write-Host 'Next: powershell -File scripts/staging/deploy.ps1'
