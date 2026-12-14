# Seeds SSM SecureString secrets before first cdk deploy (and optionally updates auth/jwt-* and billing secrets).
param(
  [string]$Stage = 'prod',
  [string]$Region = $(if ($env:AWS_REGION) { $env:AWS_REGION } else { 'us-west-2' }),
  [string]$DbAdminPassword = '',
  [string]$DbPassword = '',
  [string]$JwtIssuer = '',
  [string]$JwtAudience = '',
  [string]$JwtSecret = '',
  [string]$GoogleClientId = '',
  [string]$GoogleAllowedHd = '',
  [string]$FlowApiKey = '',
  [string]$FlowSecretKey = '',
  [string]$MpAccessToken = '',
  [string]$MpWebhookSecret = '',
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
$p = "/otec-aldia/$Stage"

function New-RandomSecret([int]$Length) {
  $chars = [char[]]'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  $bytes = New-Object byte[] $Length
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes); $rng.Dispose()
  -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}

function Put-Param([string]$Name, [string]$Type, [string]$Value) {
  $mode = if ($Force) { '--overwrite' } else { '--no-overwrite' }
  $out = aws ssm put-parameter --region $Region --name $Name --type $Type --value $Value $mode 2>&1
  if ($LASTEXITCODE -eq 0) { Write-Host "created/updated $Name" }
  elseif ("$out" -match 'ParameterAlreadyExists') { Write-Host "exists, skipped $Name (use -Force)" }
  else { throw "$out" }
}

if (-not $DbAdminPassword) { $DbAdminPassword = New-RandomSecret 32 }
if (-not $DbPassword) { $DbPassword = New-RandomSecret 32 }

# Separate DB credentials: admin (RDS master & infra/migration/index.cjs) vs runtime NOBYPASSRLS otec_app.
Put-Param "$p/db/admin-password" 'SecureString' $DbAdminPassword
Put-Param "$p/db/password" 'SecureString' $DbPassword

# Phase 6 Billing SecureStrings.
Put-Param "$p/billing/flow-api-key" 'SecureString' $(if ($FlowApiKey) { $FlowApiKey } else { 'REPLACE_ME_FLOW_API_KEY' })
Put-Param "$p/billing/flow-secret-key" 'SecureString' $(if ($FlowSecretKey) { $FlowSecretKey } else { New-RandomSecret 32 })
Put-Param "$p/billing/mercado-pago-access-token" 'SecureString' $(if ($MpAccessToken) { $MpAccessToken } else { 'REPLACE_ME_MP_ACCESS_TOKEN' })
Put-Param "$p/billing/mercado-pago-webhook-secret" 'SecureString' $(if ($MpWebhookSecret) { $MpWebhookSecret } else { New-RandomSecret 32 })

# JWT HS256 secret SecureString.
Put-Param "$p/auth/jwt-secret" 'SecureString' $(if ($JwtSecret) { $JwtSecret } else { New-RandomSecret 32 })
if ($GoogleClientId) { Put-Param "$p/auth/google-client-id" 'String' $GoogleClientId }
if ($GoogleAllowedHd) { Put-Param "$p/auth/google-allowed-hd" 'String' $GoogleAllowedHd }

# auth/jwt-issuer and auth/jwt-audience are created by CDK DataConstruct; only update when explicitly provided.
if ($JwtIssuer) { Put-Param "$p/auth/jwt-issuer" 'String' $JwtIssuer }
if ($JwtAudience) { Put-Param "$p/auth/jwt-audience" 'String' $JwtAudience }
Write-Host 'Done. CDK DataConstruct creates String params (db/username=otec_app, db/admin-username=otec_admin, billing/uf-clp-rate, auth/jwt-*); pass flags with -Force to rotate secrets.'
