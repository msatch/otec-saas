# Deploys the unified CDK stack (otec-aldia-${Stage}) and prints the GitHub OIDC DeployRoleArn.
# The target AWS account is already CDK-bootstrapped; pass -RunBootstrap only on a fresh account.
param(
  [string]$Stage = 'prod',
  [string]$Region = $(if ($env:AWS_REGION) { $env:AWS_REGION } else { 'us-west-2' }),
  [string]$ExistingOidcProviderArn = '',
  [switch]$RunBootstrap
)
$ErrorActionPreference = 'Stop'
$env:AWS_REGION = $Region; $env:AWS_DEFAULT_REGION = $Region
$root = Split-Path -Parent $PSScriptRoot
$stack = "otec-aldia-$Stage"

$account = aws sts get-caller-identity --query Account --output text
if ($LASTEXITCODE -ne 0) { throw 'aws sts get-caller-identity failed' }
Write-Host "Account: $account  Region: $Region  Stack: $stack"

Push-Location (Join-Path $root 'infra')
try {
  npm ci; if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
  if ($RunBootstrap) {
    npx cdk bootstrap "aws://$account/$Region" -c "stage=$Stage"
    if ($LASTEXITCODE -ne 0) { throw 'cdk bootstrap failed' }
  } else {
    Write-Host 'Skipping cdk bootstrap (AWS account already CDK-bootstrapped; pass -RunBootstrap to force).'
  }
  $ctx = @('-c', "stage=$Stage")
  if ($ExistingOidcProviderArn) { $ctx += @('-c', "existingOidcProviderArn=$ExistingOidcProviderArn") }
  npx cdk deploy $stack --require-approval never @ctx
  if ($LASTEXITCODE -ne 0) { throw 'cdk deploy failed' }
} finally { Pop-Location }

$arn = aws cloudformation describe-stacks --stack-name $stack `
  --query "Stacks[0].Outputs[?OutputKey=='DeployRoleArn' || contains(OutputKey,'DeployRoleArn') || contains(OutputKey,'Role')].OutputValue | [0]" --output text
Write-Host ""
Write-Host "DeployRoleArn: $arn"
Write-Host "Set in GitHub (msatch/otec-saas) Environment ($Stage) variables:"
Write-Host "  AWS_DEPLOY_ROLE_ARN = $arn"
Write-Host "  AWS_REGION          = $Region"
