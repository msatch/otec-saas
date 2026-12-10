# Plan CI/CD — GitHub Actions + AWS OIDC

Owners: workflows in `.github/workflows/` (owned by the infra/CI agent). This document is the plan they follow.

## 1. Pipelines

| Workflow | Trigger | Jobs |
|---|---|---|
| `ci.yml` | PR, push | **backend**: `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test` (Postgres service container for RLS/integration tests). **infra**: `npm ci`, `npm test`, `cdk synth` (both stages). **frontend**: `npm ci`, `tsc --noEmit`, `eslint`, `vite build`. |
| `deploy-dev.yml` | push to `main` (after CI) | build Lambda (`cargo lambda build --release --arm64`), `cdk deploy otec-aldia-dev -c stage=dev`, run migrations, build + sync frontend, CloudFront invalidation, smoke test `/api/health`. |
| `deploy-prod.yml` | tag `v*` or `workflow_dispatch` | same as dev targeting `otec-aldia-prod -c stage=prod`; GitHub Environment `prod` with required reviewers; deploys the exact tagged commit; runs `cdk diff` first as a job summary. |

Concurrency group per stage; no overlapping deploys.

## 2. AWS OIDC (no static keys)

Workflows use `permissions: id-token: write, contents: read` and `aws-actions/configure-aws-credentials` with `role-to-assume`. Roles: `otec-aldia-${stage}-github-deploy` (`otec-aldia-dev-github-deploy`, `otec-aldia-prod-github-deploy`); trust policy conditions:
- `token.actions.githubusercontent.com:aud = sts.amazonaws.com`
- `...:sub`: currently scoped to `repo:msatch/otec-saas:*` in CDK `cicd-oidc-stack.ts` (tighten to `ref:refs/heads/main` for `dev` and `environment:prod` for `prod` when hardening).

Permissions: assume the CDK bootstrap roles (`cdk-hnb659fds-*`) rather than broad admin; plus `ssm:GetParameter` on `/otec-aldia/<stage>/*`.

## 3. Bootstrap (one time, AWS CLI)

> The target AWS account is **already CDK-bootstrapped** — skip `cdk bootstrap` unless onboarding a fresh AWS account/region (`scripts/bootstrap-aws.{ps1,sh}` skips it by default unless `-RunBootstrap` / `--run-bootstrap` is passed).

```bash
aws sts get-caller-identity
export AWS_REGION=us-east-1    # or sa-east-1
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)

# 1. (Only if onboarding a fresh AWS account/region) CDK bootstrap
# cd infra && npm ci && npx cdk bootstrap aws://$ACCOUNT/$AWS_REGION

# 2. Seed DB master password (never in git)
aws ssm put-parameter --name /otec-aldia/dev/db/password --type SecureString \
  --value "$(openssl rand -base64 32 | tr -d '/+=')"

# 3. Deploy the unified stack `otec-aldia-dev` (creates the GitHub OIDC provider/role `otec-aldia-dev-github-deploy` + app resources)
cd infra && npm ci
npx cdk deploy otec-aldia-dev -c stage=dev
# If the GitHub OIDC provider already exists in the account, pass:
#   -c existingOidcProviderArn=arn:aws:iam::$ACCOUNT:oidc-provider/token.actions.githubusercontent.com
```
4. In GitHub: set repo/environment variables `AWS_DEPLOY_ROLE_ARN` (from stack output `DeployRoleArn`) and `AWS_REGION`; create Environments `dev`, `prod` (reviewers on `prod`). Other SSM parameters are written by CDK.

> If the DB password parameter is created before the first deploy, CDK reads it via the SSM-backed secret reference; otherwise CDK stack generates it in Secrets-free fashion and writes it to SSM — infra agent decides, but the contract path `db/password` is fixed.

## 4. Environment promotion

`feature → PR (CI) → main → auto-deploy dev → smoke → tag vX.Y.Z → prod (manual approval)`. Same artifacts and CDK code, different `stage` context. `prod` has `deletionProtection`, `RETAIN` policies, PITR, and (optionally) `vpcIsolated`.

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
