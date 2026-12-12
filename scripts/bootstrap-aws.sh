#!/usr/bin/env bash
# Deploys the unified CDK stack (otec-aldia-${stage}) and prints the GitHub OIDC DeployRoleArn.
# The target AWS account is already CDK-bootstrapped; pass --run-bootstrap only on a fresh account.
# Usage: scripts/bootstrap-aws.sh [--stage prod] [--region us-west-2] [--existing-oidc-provider-arn ARN] [--run-bootstrap]
set -euo pipefail
STAGE=prod; REGION="${AWS_REGION:-us-west-2}"; OIDC_ARN=""; RUN_BOOTSTRAP=0
while [ $# -gt 0 ]; do
  case "$1" in
    --stage) STAGE="$2"; shift 2;;
    --region) REGION="$2"; shift 2;;
    --existing-oidc-provider-arn) OIDC_ARN="$2"; shift 2;;
    --run-bootstrap) RUN_BOOTSTRAP=1; shift;;
    *) echo "unknown arg $1" >&2; exit 2;;
  esac
done

export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STACK="otec-aldia-$STAGE"

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
echo "Account: $ACCOUNT  Region: $REGION  Stack: $STACK"

cd "$ROOT/infra"
npm ci
if [ "$RUN_BOOTSTRAP" = 1 ]; then
  npx cdk bootstrap "aws://$ACCOUNT/$REGION" -c "stage=$STAGE"
else
  echo "Skipping cdk bootstrap (AWS account already CDK-bootstrapped; pass --run-bootstrap to force)."
fi

CTX=(-c "stage=$STAGE")
[ -n "$OIDC_ARN" ] && CTX+=(-c "existingOidcProviderArn=$OIDC_ARN")

npx cdk deploy "$STACK" --require-approval never "${CTX[@]}"

ARN=$(aws cloudformation describe-stacks --stack-name "$STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='DeployRoleArn' || contains(OutputKey,'DeployRoleArn') || contains(OutputKey,'Role')].OutputValue | [0]" --output text)
echo
echo "DeployRoleArn: $ARN"
echo "Set in GitHub (msatch/otec-saas) Environment ($STAGE) variables:"
echo "  AWS_DEPLOY_ROLE_ARN = $ARN"
echo "  AWS_REGION          = $REGION"
