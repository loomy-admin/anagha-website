# Build and deploy the current working tree to staging Cloud Run only.
# Does not deploy production services and does not migrate the production database.
#
# Usage (from repo root, after setup.ps1):
#   powershell -File scripts/staging/deploy.ps1

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Assert-StagingTarget.ps1')

Assert-StagingService -Service $StagingBackendService
Assert-StagingService -Service $StagingFrontendService
Assert-StagingName -Name $StagingBucket -Kind 'bucket'
Assert-GcloudReady
Get-StagingDatabaseUrl | Out-Null
$supabaseBucket = Get-StagingSupabaseBucket
$supabaseServiceRole = Get-StagingSupabaseServiceRole

$repoRoot = Get-RepoRoot
$stateDir = Join-Path $repoRoot '.staging'
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
$backendEnv = Join-Path $repoRoot 'backend\.env'

$erpApiUrl = Read-DotEnvValue -Path $backendEnv -Key 'ERP_API_URL'
if (-not $erpApiUrl) { $erpApiUrl = $DevelopErpApiUrl }
if ($erpApiUrl -notmatch 'gold-develop-backend') {
  throw "Staging must use the develop ERP. Current ERP_API_URL is not the develop backend."
}
$erpStoreSlug = Read-DotEnvValue -Path $backendEnv -Key 'ERP_STORE_SLUG'
if (-not $erpStoreSlug) { $erpStoreSlug = 'test1' }
$erpBranchId = Read-DotEnvValue -Path $backendEnv -Key 'ERP_BRANCH_ID'
$erpPublicSite = Read-DotEnvValue -Path $backendEnv -Key 'ERP_PUBLIC_SITE_URL'
$razorpayKeyId = Read-DotEnvValue -Path $backendEnv -Key 'RAZORPAY_KEY_ID'
$razorpayDisplay = Read-DotEnvValue -Path $backendEnv -Key 'RAZORPAY_DISPLAY_NAME'
$googleClientId = Read-DotEnvValue -Path $backendEnv -Key 'GOOGLE_CLIENT_ID'
if ($razorpayKeyId -and $razorpayKeyId -notlike 'rzp_test_*') {
  throw 'Refusing to deploy staging with a non-test Razorpay key.'
}

$runtimeSa = "$StagingRuntimeSaName@$StagingProject.iam.gserviceaccount.com"
$imageBase = "$StagingRegion-docker.pkg.dev/$StagingProject/$StagingArtifactRepo"
$sha = (git -C $repoRoot rev-parse --short HEAD).Trim()
$backendImage = "$imageBase/anagha-develop-backend:$sha"
$frontendImage = "$imageBase/anagha-develop-frontend:$sha"

Write-Host "Building staging backend image $backendImage..."
gcloud builds submit (Join-Path $repoRoot 'backend') --project=$StagingProject --tag=$backendImage
if ($LASTEXITCODE -ne 0) { throw 'Staging backend image build failed.' }

$secretMap = @(
  'DATABASE_URL=anagha-staging-database-url:latest',
  'SESSION_SECRET=anagha-staging-session-secret:latest',
  'CATALOG_SYNC_SECRET=anagha-staging-catalog-sync-secret:latest',
  'WEBSTORE_SECRET=anagha-staging-webstore-secret:latest'
)
$razorpaySecret = Invoke-GcloudAllowFail secrets describe anagha-staging-razorpay-key-secret --project=$StagingProject --format='value(name)'
if ($razorpaySecret.Code -eq 0) {
  $secretMap += 'RAZORPAY_KEY_SECRET=anagha-staging-razorpay-key-secret:latest'
}
$secretMap += 'SUPABASE_SERVICE_ROLE_KEY=anagha-staging-supabase-service-role:latest'

$backendEnvVars = @(
  'NODE_ENV=production',
  'COOKIE_SECURE=true',
  'DATABASE_POOL_MAX=4',
  'SUPABASE_URL=https://arroifocpupferhnntze.supabase.co',
  "SUPABASE_STORAGE_BUCKET=$supabaseBucket",
  "ERP_API_URL=$erpApiUrl",
  "ERP_STORE_SLUG=$erpStoreSlug"
)
if ($erpBranchId) { $backendEnvVars += "ERP_BRANCH_ID=$erpBranchId" }
if ($erpPublicSite) { $backendEnvVars += "ERP_PUBLIC_SITE_URL=$erpPublicSite" }
if ($razorpayKeyId) { $backendEnvVars += "RAZORPAY_KEY_ID=$razorpayKeyId" }
if ($razorpayDisplay) { $backendEnvVars += "RAZORPAY_DISPLAY_NAME=$razorpayDisplay" }
if ($googleClientId) { $backendEnvVars += "GOOGLE_CLIENT_ID=$googleClientId" }

Write-Host "Deploying $StagingBackendService..."
gcloud run deploy $StagingBackendService `
  --project=$StagingProject `
  --region=$StagingRegion `
  --image=$backendImage `
  --port=8080 `
  --allow-unauthenticated `
  --service-account=$runtimeSa `
  --timeout=300 `
  --memory=1Gi `
  --clear-cloudsql-instances `
  --set-env-vars="$($backendEnvVars -join ',')" `
  --set-secrets="$($secretMap -join ',')"
if ($LASTEXITCODE -ne 0) { throw "Failed to deploy $StagingBackendService." }

$backendUrl = (gcloud run services describe $StagingBackendService --project=$StagingProject --region=$StagingRegion --format='value(status.url)').Trim()
if (-not $backendUrl) { throw 'Staging backend URL was empty.' }
if ($backendUrl -notmatch 'anagha-develop-backend') {
  throw "Refusing backend URL that is not the develop staging service: $backendUrl"
}

Write-Host "Building staging frontend image against $backendUrl..."
$frontendSubs = "_BACKEND_URL=$backendUrl,_NEXT_PUBLIC_BASE_URL=,_NEXT_PUBLIC_GOOGLE_CLIENT_ID=$googleClientId,_IMAGE=$frontendImage"
gcloud builds submit (Join-Path $repoRoot 'frontend') `
  --project=$StagingProject `
  --config="$(Join-Path $repoRoot 'frontend\cloudbuild.staging.yaml')" `
  --substitutions="$frontendSubs"
if ($LASTEXITCODE -ne 0) { throw 'Staging frontend image build failed.' }

Write-Host "Deploying $StagingFrontendService..."
gcloud run deploy $StagingFrontendService `
  --project=$StagingProject `
  --region=$StagingRegion `
  --image=$frontendImage `
  --port=8080 `
  --allow-unauthenticated `
  --service-account=$runtimeSa `
  --update-env-vars="BACKEND_URL=$backendUrl"
if ($LASTEXITCODE -ne 0) { throw "Failed to deploy $StagingFrontendService." }

$frontendUrl = (gcloud run services describe $StagingFrontendService --project=$StagingProject --region=$StagingRegion --format='value(status.url)').Trim()
if (-not $frontendUrl) { throw 'Staging frontend URL was empty.' }

Write-Host 'Rebuilding frontend with the real staging site URL...'
$frontendSubs = "_BACKEND_URL=$backendUrl,_NEXT_PUBLIC_BASE_URL=$frontendUrl,_NEXT_PUBLIC_GOOGLE_CLIENT_ID=$googleClientId,_IMAGE=$frontendImage"
gcloud builds submit (Join-Path $repoRoot 'frontend') `
  --project=$StagingProject `
  --config="$(Join-Path $repoRoot 'frontend\cloudbuild.staging.yaml')" `
  --substitutions="$frontendSubs"
if ($LASTEXITCODE -ne 0) { throw 'Staging frontend rebuild failed.' }

gcloud run deploy $StagingFrontendService `
  --project=$StagingProject `
  --region=$StagingRegion `
  --image=$frontendImage `
  --port=8080 `
  --allow-unauthenticated `
  --service-account=$runtimeSa `
  --update-env-vars="BACKEND_URL=$backendUrl,NEXT_PUBLIC_BASE_URL=$frontendUrl"
if ($LASTEXITCODE -ne 0) { throw "Failed to update $StagingFrontendService." }

gcloud run services update $StagingBackendService `
  --project=$StagingProject `
  --region=$StagingRegion `
  --update-env-vars="CORS_ORIGIN=$frontendUrl,PUBLIC_BASE_URL=$frontendUrl,PUBLIC_API_BASE_URL=$backendUrl,COOKIE_SECURE=true"
if ($LASTEXITCODE -ne 0) { throw "Failed to update staging backend URLs." }

Write-Host 'Migrating staging database only...'
& (Join-Path $PSScriptRoot 'migrate.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Staging migrate failed.' }

$syncSecretFile = Join-Path $stateDir 'catalog-sync-secret.txt'
if (-not (Test-Path $syncSecretFile)) {
  $syncSecret = (gcloud secrets versions access latest --secret=anagha-staging-catalog-sync-secret --project=$StagingProject)
  [System.IO.File]::WriteAllText($syncSecretFile, $syncSecret.Trim())
}
$syncSecret = [System.IO.File]::ReadAllText($syncSecretFile).Trim()
$jobExists = Invoke-GcloudAllowFail scheduler jobs describe $StagingSchedulerJob --location=$StagingRegion --project=$StagingProject --format='value(name)'
$schedulerUri = "$backendUrl/api/internal/catalog-sync"
if ($jobExists.Code -eq 0) {
  gcloud scheduler jobs update http $StagingSchedulerJob `
    --location=$StagingRegion `
    --project=$StagingProject `
    --schedule='*/15 * * * *' `
    --time-zone='Asia/Kolkata' `
    --uri=$schedulerUri `
    --http-method=POST `
    --update-headers="x-sync-secret=$syncSecret" `
    --attempt-deadline=300s | Out-Null
} else {
  gcloud scheduler jobs create http $StagingSchedulerJob `
    --location=$StagingRegion `
    --project=$StagingProject `
    --schedule='*/15 * * * *' `
    --time-zone='Asia/Kolkata' `
    --uri=$schedulerUri `
    --http-method=POST `
    --headers="x-sync-secret=$syncSecret" `
    --attempt-deadline=300s | Out-Null
}

Write-Host ''
Write-Host 'Staging deploy finished.'
Write-Host "  Site : $frontendUrl"
Write-Host "  API  : $backendUrl"
Write-Host '  Smoke: curl.exe -s' "$backendUrl/health"
Write-Host 'Admin login is in .staging/admin-password.txt after migrate.'
Write-Host 'Add the staging site URL to Google OAuth origins, and point a Razorpay test webhook at:'
Write-Host "  $backendUrl/api/checkout/razorpay/webhook"
