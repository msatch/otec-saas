# Plan CI/CD — GitHub Actions + AWS OIDC

Owners: workflows in `.github/workflows/` (owned by the infra/CI agent). This document is the plan they follow.

## 1. Pipelines

| Workflow | Trigger | Jobs |
|---|---|---|
| `ci.yml` | PR, push | **backend**: `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test` (Postgres service container for RLS/integration tests). **infra**: `npm ci`, `npm test`, `cdk synth -c stage=prod` (`CDK_DEFAULT_REGION=us-west-2`, `LAMBDA_ASSET_PATH=placeholder-lambda`). **frontend**: `npm ci`, `tsc --noEmit`, `eslint`, `vite build`. |
| `deploy.yml` | push to `main`, `workflow_dispatch` | Single environment (`prod`, `us-west-2`): `build-backend` (`cargo lambda build --release --arm64 --output-format zip`), `build-frontend`, `deploy-infra-and-backend` (`cdk deploy otec-aldia-prod --require-approval never -c stage=prod` with `EXISTING_OIDC_PROVIDER_ARN`), `deploy-frontend` (reads `/otec-aldia/prod/*` SSM params, S3 sync, CloudFront invalidation, smoke test `https://${DOMAIN}/api/health`). |

Concurrency group on `prod`; no overlapping deploys.

## 2. AWS OIDC (no static keys)

Workflows use `permissions: id-token: write, contents: read` and `aws-actions/configure-aws-credentials` with `role-to-assume`. Role: `otec-aldia-prod-github-deploy`; trust policy conditions:
- `token.actions.githubusercontent.com:aud = sts.amazonaws.com`
- `...:sub`: currently scoped to `repo:msatch/otec-saas:*` in CDK `cicd-oidc-stack.ts` (tighten to `ref:refs/heads/main` when hardening).

Permissions: assume the CDK bootstrap roles (`cdk-hnb659fds-*`) rather than broad admin; plus `ssm:GetParameter` on `/otec-aldia/prod/*`.

## 3. Bootstrap (one time, AWS CLI)

> The target AWS account is **already CDK-bootstrapped** — skip `cdk bootstrap` unless onboarding a fresh AWS account/region (`scripts/bootstrap-aws.{ps1,sh}` defaults to `prod` in `us-west-2` and skips `cdk bootstrap` unless `-RunBootstrap` / `--run-bootstrap` is passed).

```bash
aws sts get-caller-identity
export AWS_REGION=us-west-2    # or sa-east-1
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)

# 1. (Only if onboarding a fresh AWS account/region) CDK bootstrap
# cd infra && npm ci && npx cdk bootstrap aws://$ACCOUNT/$AWS_REGION

# 2. Seed DB master password (never in git)
aws ssm put-parameter --name /otec-aldia/prod/db/password --type SecureString \
  --value "$(openssl rand -base64 32 | tr -d '/+=')"

# 3. Deploy the unified stack `otec-aldia-prod` (reuses existing GitHub OIDC provider if passed)
cd infra && npm ci
npx cdk deploy otec-aldia-prod -c stage=prod \
  -c existingOidcProviderArn=arn:aws:iam::$ACCOUNT:oidc-provider/token.actions.githubusercontent.com
```
4. In GitHub: set repo variables `AWS_DEPLOY_ROLE_ARN` (from stack output `DeployRoleArn`), `AWS_REGION` (default `us-west-2`), and `EXISTING_OIDC_PROVIDER_ARN`. Other SSM parameters are written by CDK.

> If the DB password parameter is created before the first deploy, CDK reads it via the SSM-backed secret reference; otherwise CDK stack generates it in Secrets-free fashion and writes it to SSM — infra agent decides, but the contract path `db/password` is fixed.

## 4. Delivery flow

`feature → PR (CI) → main → deploy.yml → otec-aldia-prod (us-west-2) → smoke test`. Single environment (`prod`) with `deletionProtection`, `RETAIN` policies, PITR, and optional `vpcIsolated`.

## 5. Migrations

- `sqlx` SQL files in `backend/migrations/`, forward-only, applied by the `otec_owner` role.
- Run **before** switching new Lambda code: a deploy step invokes the Lambda with a `{"task":"migrate"}` event (or a CDK custom resource) after the stack update; migrations must be backward compatible (expand → deploy → contract in a later release).
- RLS policies are part of migrations; CI fails if a tenant table lacks RLS (query on `pg_policies`).
- DynamoDB has no migrations; new access patterns are additive.

## 6. Rollback

- **Lambda**: versions + alias `live`; rollback = repoint alias to previous version (`aws lambda update-alias`) or redeploy previous tag.
- **Frontend**: previous build retained by re-running deploy for the previous tag; invalidate CloudFront.
- **Database**: expand/contract migrations avoid destructive rollback; for disasters use RDS automated backups (7 days) / snapshot restore. Take a manual snapshot before every prod migration.
- **Infra**: `cdk deploy` of the previous tag; CloudFormation auto-rollback on failure.

## 7. Local development

```bash
docker compose up -d postgres       # local Postgres 16 (compose file lives with backend)
cp .env.example .env                 # CONFIG_SOURCE=env
cd backend && cargo lambda watch     # or cargo run for the Axum dev server
cd frontend && npm run dev           # Vite proxies /api to localhost
```
DynamoDB/S3 locally: DynamoDB Local + MinIO/LocalStack via the `*_ENDPOINT_URL` variables in `.env.example`, or point at the `dev` stage with a personal AWS profile.
