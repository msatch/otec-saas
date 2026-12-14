#!/usr/bin/env bash
# Seeds SSM SecureString secrets before first cdk deploy (and optionally updates auth/jwt-* and billing secrets).
# Usage: scripts/seed-ssm.sh [--stage prod] [--region us-west-2] [--db-admin-password X] [--db-password X]
#                            [--jwt-issuer URL] [--jwt-audience AUD] [--jwt-secret X]
#                            [--google-client-id X] [--google-allowed-hd DOMAIN]
#                            [--flow-api-key X] [--flow-secret-key X]
#                            [--mp-access-token X] [--mp-webhook-secret X] [--force]
set -euo pipefail
STAGE=prod; REGION="${AWS_REGION:-us-west-2}"
DB_ADMIN_PW=""; DB_APP_PW=""; ISSUER=""; AUDIENCE=""; JWT_SECRET=""
GOOGLE_CLIENT_ID=""; GOOGLE_ALLOWED_HD=""
FLOW_API_KEY=""; FLOW_SECRET_KEY=""; MP_ACCESS_TOKEN=""; MP_WEBHOOK_SECRET=""
FORCE=0

while [ $# -gt 0 ]; do
  case "$1" in
    --stage) STAGE="$2"; shift 2;;
    --region) REGION="$2"; shift 2;;
    --db-admin-password) DB_ADMIN_PW="$2"; shift 2;;
    --db-password) DB_APP_PW="$2"; shift 2;;
    --jwt-issuer) ISSUER="$2"; shift 2;;
    --jwt-audience) AUDIENCE="$2"; shift 2;;
    --jwt-secret) JWT_SECRET="$2"; shift 2;;
    --google-client-id) GOOGLE_CLIENT_ID="$2"; shift 2;;
    --google-allowed-hd) GOOGLE_ALLOWED_HD="$2"; shift 2;;
    --flow-api-key) FLOW_API_KEY="$2"; shift 2;;
    --flow-secret-key) FLOW_SECRET_KEY="$2"; shift 2;;
    --mp-access-token) MP_ACCESS_TOKEN="$2"; shift 2;;
    --mp-webhook-secret) MP_WEBHOOK_SECRET="$2"; shift 2;;
    --force) FORCE=1; shift;;
    *) echo "unknown arg $1" >&2; exit 2;;
  esac
done

P="/otec-aldia/$STAGE"
OW=(); [ "$FORCE" = 1 ] && OW=(--overwrite) || OW=(--no-overwrite)

rand_secret() {
  openssl rand -base64 36 | tr -dc 'A-Za-z0-9' | head -c 32
}

put() { # name type value
  if out=$(aws ssm put-parameter --region "$REGION" --name "$1" --type "$2" --value "$3" "${OW[@]}" 2>&1); then
    echo "created/updated $1"
  elif echo "$out" | grep -q ParameterAlreadyExists; then
    echo "exists, skipped $1 (use --force)"
  else
    echo "$out" >&2; exit 1
  fi
}

[ -z "$DB_ADMIN_PW" ] && DB_ADMIN_PW=$(rand_secret)
[ -z "$DB_APP_PW" ] && DB_APP_PW=$(rand_secret)

# Separate DB credentials: admin (RDS master & infra/migration/index.cjs) vs runtime NOBYPASSRLS otec_app.
put "$P/db/admin-password" SecureString "$DB_ADMIN_PW"
put "$P/db/password" SecureString "$DB_APP_PW"

# Phase 6 Billing SecureStrings (placeholder/random secrets on bootstrap; rotate with --force before live billing).
put "$P/billing/flow-api-key" SecureString "${FLOW_API_KEY:-REPLACE_ME_FLOW_API_KEY}"
put "$P/billing/flow-secret-key" SecureString "${FLOW_SECRET_KEY:-$(rand_secret)}"
put "$P/billing/mercado-pago-access-token" SecureString "${MP_ACCESS_TOKEN:-REPLACE_ME_MP_ACCESS_TOKEN}"
put "$P/billing/mercado-pago-webhook-secret" SecureString "${MP_WEBHOOK_SECRET:-$(rand_secret)}"

# JWT HS256 secret SecureString (random on bootstrap; rotate with --force when integrating IdP).
put "$P/auth/jwt-secret" SecureString "${JWT_SECRET:-$(rand_secret)}"

# Google OAuth 2.0 / OIDC Web Client ID (Google Identity Services) & optional Workspace domain restriction.
[ -n "$GOOGLE_CLIENT_ID" ] && put "$P/auth/google-client-id" String "$GOOGLE_CLIENT_ID"
[ -n "$GOOGLE_ALLOWED_HD" ] && put "$P/auth/google-allowed-hd" String "$GOOGLE_ALLOWED_HD"

# auth/jwt-issuer and auth/jwt-audience are created by CDK DataConstruct; only update when explicitly provided.
[ -n "$ISSUER" ] && put "$P/auth/jwt-issuer" String "$ISSUER"
[ -n "$AUDIENCE" ] && put "$P/auth/jwt-audience" String "$AUDIENCE"
echo "Done. CDK DataConstruct creates String params (db/username=otec_app, db/admin-username=otec_admin, billing/uf-clp-rate, auth/jwt-*); pass flags with --force to rotate secrets."
