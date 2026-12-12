# Seeds SSM secrets before first cdk deploy (and optionally updates auth/jwt-* after deploy).
param(
  [string]$Stage = 'prod',
  [string]$Region = $(if ($env:AWS_REGION) { $env:AWS_REGION } else { 'us-west-2' }),
  [string]$DbPassword = '',
  [string]$JwtIssuer = '',
  [string]$JwtAudience = '',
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

if (-not $DbPassword) { $DbPassword = New-RandomSecret 32 }
Put-Param "$p/db/password" 'SecureString' $DbPassword

# auth/jwt-issuer and auth/jwt-audience are created by CDK DataStack; only update when explicitly provided.
if ($JwtIssuer) { Put-Param "$p/auth/jwt-issuer" 'String' $JwtIssuer }
if ($JwtAudience) { Put-Param "$p/auth/jwt-audience" 'String' $JwtAudience }
Write-Host 'Done. CDK DataStack creates placeholder auth/jwt-issuer and auth/jwt-audience; pass -JwtIssuer/-JwtAudience with -Force after deploy.'
