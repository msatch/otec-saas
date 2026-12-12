#!/usr/bin/env bash
# Seeds SSM secrets before first cdk deploy (and optionally updates auth/jwt-* after deploy).
# Usage: scripts/seed-ssm.sh [--stage prod] [--region us-west-2] [--db-password X] [--jwt-issuer URL] [--jwt-audience AUD] [--force]
set -euo pipefail
STAGE=prod; REGION="${AWS_REGION:-us-west-2}"; DBPW=""; ISSUER=""; AUDIENCE=""; FORCE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --stage) STAGE="$2"; shift 2;;
    --region) REGION="$2"; shift 2;;
    --db-password) DBPW="$2"; shift 2;;
    --jwt-issuer) ISSUER="$2"; shift 2;;
    --jwt-audience) AUDIENCE="$2"; shift 2;;
    --force) FORCE=1; shift;;
    *) echo "unknown arg $1" >&2; exit 2;;
  esac
done
P="/otec-aldia/$STAGE"
OW=(); [ "$FORCE" = 1 ] && OW=(--overwrite) || OW=(--no-overwrite)

put() { # name type value
  if out=$(aws ssm put-parameter --region "$REGION" --name "$1" --type "$2" --value "$3" "${OW[@]}" 2>&1); then
    echo "created/updated $1"
  elif echo "$out" | grep -q ParameterAlreadyExists; then
    echo "exists, skipped $1 (use --force)"
  else
    echo "$out" >&2; exit 1
  fi
}

if [ -z "$DBPW" ]; then
  DBPW=$(openssl rand -base64 36 | tr -dc 'A-Za-z0-9' | head -c 32)
fi
put "$P/db/password" SecureString "$DBPW"

# auth/jwt-issuer and auth/jwt-audience are created by CDK DataStack; only update when explicitly provided.
[ -n "$ISSUER" ] && put "$P/auth/jwt-issuer" String "$ISSUER"
[ -n "$AUDIENCE" ] && put "$P/auth/jwt-audience" String "$AUDIENCE"
echo "Done. CDK DataStack creates placeholder auth/jwt-issuer and auth/jwt-audience; pass --jwt-issuer/--jwt-audience with --force after deploy."
