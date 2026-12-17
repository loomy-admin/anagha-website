# Shared guards so staging scripts cannot touch production names.

$script:StagingProject = 'anagha-jewellers'
$script:StagingRegion = 'asia-south1'
$script:StagingBucket = 'anagha-website-assets-staging'
$script:StagingBackendService = 'anagha-develop-backend'
$script:StagingFrontendService = 'anagha-develop-frontend'
$script:StagingSchedulerJob = 'anagha-catalog-sync-staging'
$script:StagingArtifactRepo = 'anagha-staging'
$script:StagingRuntimeSaName = 'anagha-staging-run'
$script:ProductionDatabase = 'anagha'
$script:ProductionBackendService = 'anagha-backend'
$script:ProductionFrontendService = 'anagha-frontend'
$script:ProductionBucket = 'anagha-website-assets'
$script:ProductionSchedulerJob = 'anagha-catalog-sync'
$script:ProductionSqlInstance = 'anagha-pg'
$script:ProductionSupabaseRef = 'wvuspjdlkbfjxaykqzyc'
$script:StagingSupabaseRef = 'arroifocpupferhnntze'
$script:DevelopErpApiUrl = 'https://gold-develop-backend-1006591540334.asia-south1.run.app/api'

function Assert-StagingName {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$Kind
  )
  $blocked = @(
    $script:ProductionDatabase,
    $script:ProductionBackendService,
    $script:ProductionFrontendService,
    $script:ProductionBucket,
    $script:ProductionSchedulerJob,
    $script:ProductionSqlInstance,
    'anaghajewellers.com',
    'www.anaghajewellers.com',
    'api.anaghajewellers.com'
  )
  if ($blocked -contains $Name) {
    throw "Refusing $Kind '$Name' because it is a production resource."
  }
}

function Assert-StagingService {
  param([Parameter(Mandatory = $true)][string]$Service)
  Assert-StagingName -Name $Service -Kind 'Cloud Run service'
  if ($Service -ne $script:StagingBackendService -and $Service -ne $script:StagingFrontendService) {
    throw "Refusing Cloud Run service '$Service' because staging services must be anagha-develop-backend or anagha-develop-frontend."
  }
}

function ConvertTo-StagingDatabaseUrl {
  param([Parameter(Mandatory = $true)][string]$DatabaseUrl)
  $url = $DatabaseUrl.Trim().Trim('"')
  if ($url -notmatch '^postgres(ql)?://') {
    throw 'Staging DATABASE_URL must be a Postgres URI.'
  }
  if ($url -match 'sslmode=') {
    return $url
  }
  if ($url -match '\?') {
    return ($url + '&sslmode=require')
  }
  return ($url + '?sslmode=require')
}

function Assert-StagingDatabaseUrl {
  param([Parameter(Mandatory = $true)][string]$DatabaseUrl)
  $url = ConvertTo-StagingDatabaseUrl -DatabaseUrl $DatabaseUrl
  if ($url -match 'cloudsql|anagha-pg|/anagha(\?|$)' -and $url -notmatch 'supabase') {
    throw 'Refusing DATABASE_URL that points at production Cloud SQL.'
  }
  if ($url -match [regex]::Escape($ProductionSupabaseRef)) {
    throw 'Refusing DATABASE_URL that points at the production Supabase project.'
  }
  if ($url -notmatch [regex]::Escape($StagingSupabaseRef)) {
    throw 'Staging DATABASE_URL must use the anagha develop Supabase project.'
  }
  try {
    $normalized = $url -replace '^postgresql:', 'http:' -replace '^postgres:', 'http:'
    $parsed = [uri]$normalized
  } catch {
    throw 'Staging DATABASE_URL could not be parsed.'
  }
  if ($parsed.Host -notmatch '\.pooler\.supabase\.com$') {
    throw 'Staging DATABASE_URL must use the free Supabase Session pooler host (*.pooler.supabase.com).'
  }
  $port = 5432
  if ($url -match '@[^/]+:(\d+)/') {
    $port = [int]$Matches[1]
  }
  if ($port -ne 5432) {
    throw 'Staging DATABASE_URL must use the Session pooler on port 5432, not the transaction pooler.'
  }
}

function Get-StagingSupabaseBucket {
  $repoRoot = Get-RepoRoot
  $file = Join-Path $repoRoot '.staging\supabase-bucket.txt'
  $raw = ''
  if ($env:STAGING_SUPABASE_BUCKET) {
    $raw = $env:STAGING_SUPABASE_BUCKET
  } elseif (Test-Path $file) {
    $raw = [System.IO.File]::ReadAllText($file)
  }
  $bucket = $raw.Trim()
  if (-not $bucket) {
    throw 'Missing staging Supabase bucket name. Put it in .staging/supabase-bucket.txt.'
  }
  if ($bucket -match 'anagha-website-assets|wvuspjdlkbfjxaykqzyc') {
    throw 'Refusing a production bucket name for staging.'
  }
  return $bucket
}

function Get-StagingSupabaseServiceRole {
  $repoRoot = Get-RepoRoot
  $file = Join-Path $repoRoot '.staging\supabase-service-role.txt'
  $raw = ''
  if ($env:STAGING_SUPABASE_SERVICE_ROLE) {
    $raw = $env:STAGING_SUPABASE_SERVICE_ROLE
  } elseif (Test-Path $file) {
    $raw = [System.IO.File]::ReadAllText($file)
  }
  $key = $raw.Trim()
  if (-not $key) {
    throw 'Missing staging Supabase service role key. Put it in .staging/supabase-service-role.txt.'
  }
  if ($key -notmatch '^(sb_secret_|eyJ)') {
    throw 'Staging Supabase key must be the develop secret key or the legacy service_role key.'
  }
  return $key
}

function Get-StagingDatabaseUrl {
  $repoRoot = Get-RepoRoot
  $file = Join-Path $repoRoot '.staging\database-url.txt'
  $raw = ''
  if ($env:STAGING_DATABASE_URL) {
    $raw = $env:STAGING_DATABASE_URL
  } elseif (Test-Path $file) {
    $raw = [System.IO.File]::ReadAllText($file)
  }
  if (-not $raw.Trim()) {
    throw 'Missing staging Supabase URL. Put the Session pooler URI in .staging/database-url.txt or set STAGING_DATABASE_URL.'
  }
  $url = ConvertTo-StagingDatabaseUrl -DatabaseUrl $raw
  Assert-StagingDatabaseUrl -DatabaseUrl $url
  return $url
}

function Invoke-GcloudAllowFail {
  param([Parameter(ValueFromRemainingArguments = $true)][string[]]$GcloudArgs)
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $output = & gcloud @GcloudArgs 2>&1
    return @{ Code = $LASTEXITCODE; Output = $output }
  } finally {
    $ErrorActionPreference = $prev
  }
}

function Assert-GcloudReady {
  $auth = Invoke-GcloudAllowFail auth list --filter=status:ACTIVE --format='value(account)'
  $account = (($auth.Output | Out-String).Trim() -split '\r?\n' | Select-Object -First 1)
  if (-not $account) {
    throw 'No active gcloud account. Run: gcloud auth login'
  }
  $project = Invoke-GcloudAllowFail projects describe $script:StagingProject --format='value(projectId)'
  if ($project.Code -ne 0) {
    throw "Cannot access GCP project $($script:StagingProject). Run: gcloud auth login"
  }
  gcloud config set project $script:StagingProject | Out-Null
}

function Get-RepoRoot {
  return (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
}

function New-StagingSecretValue {
  param([int]$Length = 32)
  $bytes = New-Object byte[] $Length
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  return ([Convert]::ToBase64String($bytes) -replace '[+/=]', 'x')
}

function Read-DotEnvValue {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Key
  )
  if (-not (Test-Path $Path)) { return '' }
  foreach ($line in Get-Content -Path $Path) {
    if ($line -match "^\s*$([regex]::Escape($Key))\s*=\s*(.*)$") {
      $value = $Matches[1].Trim()
      if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
        $value = $value.Substring(1, $value.Length - 2)
      }
      return $value
    }
  }
  return ''
}
