# Plan CI/CD — GitHub Actions + AWS OIDC

Owners: workflows in `.github/workflows/`. This document reflects the active pipelines, migration/RLS verification, and local development workflow.

## 1. Pipelines

| Workflow | Trigger | Jobs |
|---|---|---|
| `ci.yml` | PR, push (`main`) | **backend-rust**: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`. **infra-cdk**: `npm ci`, `node --test ../.github/scripts/deploy-policy.test.mjs`, `npm run typecheck`, `npm test`, `npx cdk synth -c stage=prod` (`CDK_DEFAULT_REGION=us-west-2`, `LAMBDA_ASSET_PATH=placeholder-lambda`). **frontend-mui**: `npm ci`, `npm run typecheck`, `npm run lint`, `npm test` (Vitest), `npm run build`. **sql-migrations-check**: sequential numbering & non-empty checks on `backend/migrations/*.sql`. **postgres-rls-check**: PostgreSQL 16 service container applies all SQL migrations, provisions `otec_app` (`NOBYPASSRLS`), verifies `ENABLE`/`FORCE ROW LEVEL SECURITY` + policies on every tenant table, and asserts cross-tenant & consultant RLS isolation live under `otec_app`. |
| `deploy.yml` | push to `main`, `workflow_dispatch` | Single environment (`prod`, `us-west-2`): `build-backend` (`cargo lambda build --release --arm64 --output-format zip`), `build-frontend`, `deploy-infra-and-backend` (`cdk deploy --all --require-approval never -c stage=prod` and the migration Lambda), `deploy-frontend` (reads `/otec-aldia/prod/*` SSM params, S3 sync, CloudFront invalidation, smoke test `https://${DOMAIN}/api/health`). |

Concurrency group on `prod`; no overlapping deploys.

### Required checks on main

All contributors, including administrators, use up-to-date PRs with resolved review conversations. The solo maintainer can merge without another approval. Force pushes and branch deletion are disabled.

GitHub requires the Actions check `CI gate`. It runs even after a dependency fails and rejects missing, skipped, cancelled or failed results. When adding a mandatory suite, update the workflow dependencies, the required jobs in `.github/scripts/ci-gate.mjs` and its tests together. See [the test-first workflow](TDD.md).

## 2. AWS OIDC (no static keys)

The deployment workflow defaults to `contents: read`. Only `deploy-infra-and-backend` and `deploy-frontend` receive `id-token: write`. Both require the repository `msatch/otec-saas` and `refs/heads/main`, including on manual dispatch. A dispatch from another ref can build artifacts but cannot run either deployment job.

The trust policy for `otec-aldia-prod-github-deploy` uses `StringEquals` for the audience `sts.amazonaws.com` and either of these exact subjects.

- `repo:msatch/otec-saas:ref:refs/heads/main`
- `repo:msatch@68572928/otec-saas@1491942463:ref:refs/heads/main`

GitHub reported default, immutable subjects for this repository on 2026-12-16. The second form uses the verified owner and repository IDs. Production CDK context can narrow `githubOidcSubs` to an approved subject. It rejects other repositories, wildcard or empty entries, and other refs. A GitHub environment would change the subject and requires a separate trust review. The branch subject identifies the repository and ref. Protect all changes to workflows on main because this subject does not identify a specific workflow. See [GitHub OIDC subjects](https://docs.github.com/en/actions/reference/security/oidc) and [AWS IAM guidance](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_create_for-idp_oidc.html).

### Release and recovery

The production owner is responsible for recovery. **Hold the merge until the owner verifies an independent AWS sign-in with permission to repair this deploy role's trust policy.** A push to main starts production deployment. The same owner can hold the recovery access. It must work if GitHub OIDC fails.

1. Record the owner and verified access method in the private release record. Use MFA and verify the authorization separately from GitHub Actions. Keep credentials and tokens out of logs and the repository.
2. Recheck the repository and OIDC settings with the read-only commands below. Confirm the IDs, protected main branch and subject format match the reviewed template. Stop on any mismatch. Keep a reviewed copy of the exact trust policy available for recovery.
3. After an approved release, verify a fresh main deployment can assume the role, including the second job after CDK changes trust. Check the health smoke test. Use the local policy tests to check other refs without requesting a token.
4. On lockout, stop further releases. Use the independent AWS access to correct the deploy role's trust for the verified main subject and STS audience. Reconcile the CDK source before retrying from main. Keep the application role unchanged and never restore wildcard trust.

```bash
gh api repos/msatch/otec-saas --jq '[.owner.login, .owner.id, .name, .id, .default_branch]'
gh api repos/msatch/otec-saas/branches/main --jq .protected
gh api repos/msatch/otec-saas/actions/oidc/customization/sub
(cd infra && npm ci)
node --test .github/scripts/deploy-policy.test.mjs
```

## 3. Bootstrap (one time, AWS CLI)

> The target AWS account is **already CDK-bootstrapped** — skip `cdk bootstrap` unless onboarding a fresh AWS account/region (`scripts/bootstrap-aws.{ps1,sh}` defaults to `prod` in `us-west-2` and skips `cdk bootstrap` unless `-RunBootstrap` / `--run-bootstrap` is passed).

```bash
aws sts get-caller-identity
export AWS_REGION=us-west-2    # or sa-east-1
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)

# 1. Seed SSM SecureStrings (db/admin-password, db/password for otec_app, and Phase 6 billing secrets)
./scripts/seed-ssm.sh --stage prod --region "$AWS_REGION"

# 2. Deploy the unified stack `otec-aldia-prod` (reuses existing GitHub OIDC provider if passed)
./scripts/bootstrap-aws.sh --stage prod --region "$AWS_REGION" \
  --existing-oidc-provider-arn "arn:aws:iam::$ACCOUNT:oidc-provider/token.actions.githubusercontent.com"

# 3. Apply SQL migrations & provision/verify the NOBYPASSRLS otec_app runtime role
aws lambda invoke --function-name otec-aldia-prod-migrate --cli-read-timeout 330 --query FunctionError --output text migration-result.json  # Expect None
```

4. In GitHub: set repo variables `AWS_DEPLOY_ROLE_ARN` (from stack output `DeployRoleArn`), `AWS_REGION` (default `us-west-2`), `EXISTING_OIDC_PROVIDER_ARN`, and (once `docotec.cl` nameservers point to Route 53) `CUSTOM_DOMAIN_NAME=docotec.cl` and `ROUTE53_HOSTED_ZONE_ID=Z00530712869WM7KVE5T1`. Run `./scripts/setup-google-oauth.sh` to wire Google OAuth Branding (`DOCOTEC`) + `https://docotec.cl` Web Client into SSM, and rotate `auth/jwt-*` and live Flow.cl / Mercado Pago secrets via `scripts/seed-ssm.{sh,ps1} --force`.

## 4. Delivery flow

`feature → PR (CI: Rust + Infra + Frontend + SQL/RLS) → main → deploy.yml → otec-aldia-prod (us-west-2) → infra/migration/index.cjs → S3/CloudFront deploy → /api/health smoke test`. Single environment (`prod`) with `deletionProtection`, `RETAIN` policies, PITR, and private RDS access.

## 5. Migrations & Runtime RLS Role

- `sqlx`-compatible forward-only SQL files in `backend/migrations/NNNN_description.sql` (`0001`–`0004`).
- Applied during deploy by `the migration Lambda`, which:
  1. Connects using `db/admin-username` (`otec_admin`) + `db/admin-password`.
  2. Tracks applied files and SHA-256 checksums in `schema_migrations`.
  3. Idempotently creates/updates the runtime role `db/username` (`otec_app`) with `NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`, password from `db/password`, DML-only grants on `public` tables/sequences, and `REVOKE ALL ON TABLE schema_migrations`.
  4. Fails the deployment if `otec_app` has `rolsuper` or `rolbypassrls`, or if any tenant table lacks `ENABLE`/`FORCE ROW LEVEL SECURITY`.
- Migrations must be backward compatible (expand → deploy → contract in a later release).
- DynamoDB has no migrations; new access patterns are additive.

## 6. Rollback

- For Lambda and frontend rollbacks, restore the previous application changes in a reviewed PR to main. Keep the current workflow and trust restrictions. A tag dispatch cannot deploy.
- **Database**: expand/contract migrations avoid destructive rollback; for disasters use RDS automated backups (7 days) / snapshot restore. Take a manual snapshot before every prod migration.
- For infrastructure, inspect CloudFormation rollback status and restore reviewed changes through main. Follow section 2 for a trust failure.

## 7. Local development

```bash
cp .env.example .env                 # CONFIG_SOURCE=env, DEV_AUTH=1, APP_ENVIRONMENT=local
docker compose up -d                 # starts PostgreSQL 16 (port 5432) + DynamoDB Local (port 8000)

# Apply migrations & provision local otec_app role (requires psql or docker exec):
for f in backend/migrations/*.sql; do
  docker compose exec -T postgres psql -U otec_admin -d otec_aldia -v ON_ERROR_STOP=1 < "$f"
done

cd backend && cargo run              # local Axum HTTP server on http://127.0.0.1:8080
cd frontend && npm run dev           # Vite dev server on http://localhost:5173 (proxies /api)
```

For DynamoDB Local, set `AWS_ENDPOINT_URL_DYNAMODB=http://localhost:8000` in `.env` (or point at an AWS `dev` stage with a personal AWS profile).
