# Arquitectura — OTEC Al Día (AWS Serverless)

> Supersedes the Supabase/Next.js stack of earlier drafts. Product scope lives in [`FOUNDATION.md`](../FOUNDATION.md); schema in [`DATA_MODEL.md`](DATA_MODEL.md); delivery in [`CICD_PLAN.md`](CICD_PLAN.md); REST/DTO contracts in [`specs/00-SDD-CONTRACTS.md`](../specs/00-SDD-CONTRACTS.md) through [`specs/06-phase6-gtm-launch.md`](../specs/06-phase6-gtm-launch.md).

## 1. Stack

| Layer | Choice |
|---|---|
| IaC / Cloud | AWS CDK (TypeScript) in `infra/` + AWS CLI. Single environment: `prod` (`otec-aldia-prod`, overridable via `-c stage=...`). Default region `us-west-2` (configurable; `sa-east-1` is the lower-latency option for Chile at higher cost). |
| Backend | Single Rust Lambda ("Lambdalith") in `backend/`: Axum + `lambda_http`, ARM64/Graviton2, runtime `provided.al2023`, built with `cargo-lambda`. |
| Relational DB | RDS PostgreSQL 16, `db.t4g.micro`, Single-AZ, 20 GB `gp3`, encrypted, TLS enforced (`rds.force_ssl=1`), non-owner `NOBYPASSRLS` runtime role `otec_app`. |
| NoSQL | DynamoDB single table `otec-aldia-${stage}-core`, `PAY_PER_REQUEST`, GSI1, TTL (`expires_at`), PITR in `prod`. |
| Storage | S3 Evidence bucket (private, versioned, 3-year noncurrent retention) + S3 Frontend bucket (private, CloudFront OAC). |
| Edge / API | CloudFront: `/*` → SPA, `/api/*` → API Gateway HTTP API v2 → Lambda. |
| Background Jobs | EventBridge Scheduler (`otec-aldia-${stage}-daily-reminders`, `cron(0 8 * * ? *)` `America/Santiago`) → same Lambda with `{"task":"daily_reminders"}`. |
| Config & Secrets | SSM Parameter Store Standard tier under `/otec-aldia/${stage}/...` (`SecureString` for DB/billing secrets). |
| Frontend | React + TypeScript + Vite + Material UI in `frontend/`. |
| CI/CD | GitHub Actions + IAM OIDC (no static keys). |

## 2. System diagram

```mermaid
flowchart LR
  U[Coordinador / Relator / Auditor / Consultor] --> CF[CloudFront]
  CF -- "/*" --> FE[(S3 Frontend\nOAC)]
  CF -- "/api/*" --> APIGW[API Gateway HTTP API v2]
  APIGW --> L[Rust Lambdalith\nAxum on ARM64]
  EB[EventBridge Scheduler\n08:00 America/Santiago] -- "daily_reminders" --> L
  L --> RDS[(RDS PostgreSQL 16\nRLS · role otec_app)]
  L --> DDB[(DynamoDB core\naudit, tokens, readiness, rate-limit, idem)]
  L --> S3E[(S3 Evidence\npresigned URLs)]
  L --> SSM[SSM Parameter Store]
  U -. "presigned PUT/GET" .-> S3E
```

### Private database access
RDS retains its existing subnet group to avoid moving the live database. Public access is disabled. Only the security group shared by the API and migration Lambdas can reach TCP 5432. TLS is required. GitHub Actions invokes the migration Lambda and checks for function errors.

Both functions use private subnets with a single NAT gateway for outbound HTTPS, including SSM, SES and payment providers. The existing subnet names still contain `isolated` to preserve CloudFormation IDs. S3 and DynamoDB use gateway endpoints. A NAT outage can interrupt external requests across both zones.

## 3. Backend: Clean / Hexagonal

```
backend/src/
  domain/        # entities, value objects (Rut, Uf, ClauseRef), pure rules (readiness, billing, self-assessment)
  ports/         # traits: repositories, EvidenceStore, AuditLog, TokenStore, RateLimiter, ReadinessCache
  application/   # use cases (services orchestrating domain + ports)
  adapters/      # postgres (sqlx), dynamodb, s3, ssm/env config
  http/          # Axum routers, extractors (auth, tenant), DTOs, error mapping
  main.rs        # composition root, lambda_http::run
```
Rules: `domain` has no I/O crates; `application` depends on `domain`+`ports`; only `app.rs`/`main.rs` wire adapters; HTTP DTOs never leak into domain; errors via `thiserror` → typed `ApiError` → uniform `{ "error": { "code", "message", "request_id", "details?" } }` responses. Standards: `cargo fmt`, `clippy -D warnings`, no `unwrap` in non-test code, tests next to use cases with in-memory fakes.

## 4. Multi-tenancy & security

- **JWT & Tenant Header**: `Authorization: Bearer <JWT>` (issuer/audience from SSM `auth/jwt-issuer`, `auth/jwt-audience`) + `X-Organization-Id: <uuid>` for multi-org/consultant switching. Roles: `owner`, `quality_coordinator`, `admin`, `consultant`. Consultants only access OTECs linked in `memberships`.
- **PostgreSQL RLS & Role Separation**:
  - The RDS master role `otec_admin` runs migrations via `infra/migration/index.cjs`. See the SSM table below for the current password references.
  - `otec_app` (runtime Lambda role, password in SSM `db/password`): provisioned & verified idempotently by `infra/migration/index.cjs` with `NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS` and DML-only grants on `public` (no access to `schema_migrations`).
  - Per request: `BEGIN; SELECT set_config('app.current_organization_id', $1, true), set_config('app.current_user_id', $2, true);` → queries → `COMMIT`. All tenant tables enforce `ENABLE` + `FORCE ROW LEVEL SECURITY`, and repositories also filter by `organization_id` explicitly (defense in depth).
- **DynamoDB**: keys begin with `ORG#<org_id>` (audit events & readiness cache), `TOKEN#<sha256>` (magic tokens), `RATELIMIT#<scope>#<key>` (counters), or `IDEM#<scope>#...` (webhook & lead idempotency).
  - **IAM least-privilege**: Lambda IAM grants `PutItem`, `GetItem`, `UpdateItem`, `Query`, `BatchGetItem` on the table and `GSI1`. `DeleteItem` and `BatchWriteItem` are deliberately **NOT** granted: `audit_events` are append-only (`ConditionExpression: attribute_not_exists(PK)`), readiness cache invalidates via overwrite marker, `UpdateItem` is used solely for atomic `ADD` rate-limit counters, and TTL handles automatic expiry on tokens/rate-limits/idempotency items.
- **S3**: keys prefixed `orgs/{organization_id}/...`, block-public-access, SSE, TLS-only, presigned URLs ≤5 min.
- **CORS**: allowed origins from SSM `app/cors-allowed-origins`; allowed headers include `authorization`, `content-type`, `x-organization-id`, and `idempotency-key`.
- **Billing Webhooks**: Flow.cl (`X-Flow-Signature` / `s`) and Mercado Pago (`x-signature` + `x-request-id`) verified via constant-time HMAC-SHA256 and deduplicated via DynamoDB `IDEM#billing#...` + PostgreSQL `billing_events` unique constraint.

## 5. SSM parameter contract

Prefix `/otec-aldia/${stage}/`:

| Key | Type | Owner / Source | Notes |
|---|---|---|---|
| `app/environment` | String | CDK `DataConstruct` | `prod` (default single environment) |
| `app/cors-allowed-origins` | String | CDK `DataConstruct` | Comma-separated allowed origins |
| `app/public-base-url` | String | CDK `FrontendConstruct` | CloudFront HTTPS URL (or `-c publicBaseUrl=...`) |
| `db/host`, `db/port`, `db/name` | String | CDK `DataConstruct` | RDS endpoint, port `5432`, `otec_aldia` |
| `db/username` | String | CDK `DataConstruct` | `otec_app` (non-owner `NOBYPASSRLS` runtime role) |
| `db/password` | SecureString | `scripts/seed-ssm.{sh,ps1}` | Password for runtime role `otec_app` |
| `db/platform-password` | SecureString | Platform provisioning | Optional credential for the separate `otec_platform` pool |
| `db/admin-username` | String | CDK `DataConstruct` | `otec_admin` (RDS master & migrations only) |
| `db/admin-password` | SecureString | `scripts/seed-ssm.{sh,ps1}` | Optional separate password for `otec_admin` (`infra/migration/index.cjs` falls back to `db/password`; RDS uses `db/password`) |
| `dynamodb/table-name` | String | CDK `DataConstruct` | `otec-aldia-${stage}-core` |
| `s3/evidence-bucket` | String | CDK `DataConstruct` | `otec-aldia-${stage}-evidence-${account}-${region}` |
| `s3/frontend-bucket` | String | CDK `FrontendConstruct` | Frontend SPA bucket |
| `cloudfront/distribution-id`, `cloudfront/domain-name` | String | CDK `FrontendConstruct` | Distribution ID & domain |
| `auth/jwt-issuer`, `auth/jwt-audience` | String | CDK `DataConstruct` | Updated via `seed-ssm` after IdP setup |
| `auth/jwt-secret` | SecureString | `scripts/seed-ssm.{sh,ps1}` | HS256 JWT verification secret (fail-closed if empty) |
| `auth/google-client-id`, `auth/google-allowed-hd` | String | OAuth setup | Optional client ID and hosted domain |
| `billing/bsale-json` | SecureString | Billing provisioning | Optional provider configuration |
| `billing/uf-clp-rate` | String | CDK `DataConstruct` | Default `"38500"` CLP/UF for deterministic CLP display |
| `billing/flow-api-key`, `billing/flow-secret-key` | SecureString | `scripts/seed-ssm.{sh,ps1}` | Flow.cl merchant key & HMAC webhook secret |
| `billing/mercado-pago-access-token`, `billing/mercado-pago-webhook-secret` | SecureString | `scripts/seed-ssm.{sh,ps1}` | Mercado Pago access token & `x-signature` HMAC secret |

Local development uses `CONFIG_SOURCE=env` with the equivalent environment variables in `.env.example`. Lambda defaults to SSM. On cold start the API requests only the names from `ENV_KEYS` and `OPTIONAL_ENV_KEYS` in `backend/src/config.rs`. It calls [GetParameters](https://docs.aws.amazon.com/systems-manager/latest/APIReference/API_GetParameters.html) with decryption in batches of up to ten. Missing required parameters stop startup and identify the key. Missing optional parameters retain their defaults. A failed request or an unexpected response name stops startup without logging values.

The API role allows `ssm:GetParameters` on the exact parameter ARNs in `infra/lib/config/runtime-parameters.json`. It excludes both admin keys and grants no path reads. The role's `kms:Decrypt` statement requires the regional SSM service and a [parameter encryption context](https://docs.aws.amazon.com/systems-manager/latest/userguide/secure-string-parameter-kms-encryption.html) matching a secure ARN on that list. When adding a setting, update the Rust mapping and the manifest together. The Rust parity test checks the names. Verify each parameter type before release.

**Release order for 01A.** Release the named loader first under the existing role, which already permits batch reads. Check fresh API and scheduled Lambda starts, application DB access and the optional platform pool when configured. Confirm only named reads occur before removing recursive permissions in a separate release. Never roll back to the path reader under the narrower policy. Keep the verified named-reader artifact as the rollback target. Separating the RDS master password reference and coordinating rotation are tracked in 01B.

## 6. API route map (`/api/health` + `/api/v1/*` + `/api/public/*`)

| Area | Routes |
|---|---|
| Health & Norm | `GET /api/health`, `GET /api/v1/nch2728/clauses` |
| Orgs & Switcher | `GET /api/v1/organizations`, `GET/PUT /api/v1/organizations/current`, `POST /api/v1/onboarding/complete`, `GET /api/v1/consultant/organizations` |
| Evidence | `POST /api/v1/evidence/presign` |
| SGC (Cl. 4–7) | `GET/POST /api/v1/sgc/documents`, `PUT /api/v1/sgc/documents/{id}`, `POST /api/v1/sgc/documents/{id}/approve`, `POST /api/v1/sgc/documents/{id}/new-version` |
| Cursos (Cl. 8) | `GET/POST /api/v1/courses`, `PUT /api/v1/courses/{id}`, `GET/POST /api/v1/course-runs`, `GET/PUT /api/v1/course-runs/{id}`, `POST /api/v1/course-runs/{id}/close`, `GET /api/v1/course-runs/{id}/participants`, `POST /api/v1/course-runs/{id}/participants/bulk`, `PUT /api/v1/course-runs/{id}/participants/{participant_id}`, `POST /api/v1/course-runs/{id}/diplomas`, `POST /api/v1/course-runs/{id}/survey-links` |
| Relatores & Proveedores (Cl. 7) | `GET/POST /api/v1/relators`, `GET/PUT /api/v1/relators/{id}`, `POST /api/v1/relators/{id}/upload-link`, `GET/POST /api/v1/relators/{id}/evaluations`, `GET/POST /api/v1/suppliers`, `PUT /api/v1/suppliers/{id}`, `GET/POST /api/v1/suppliers/{id}/evaluations` |
| Encuestas & KPIs (Cl. 6, 9) | `GET /api/v1/kpis/summary`, `GET /api/v1/quality-objectives`, `PUT /api/v1/quality-objectives/{id}` |
| Mejora & CAPA (Cl. 9–10) | `GET/POST /api/v1/capa`, `PUT /api/v1/capa/{id}`, `POST /api/v1/capa/{id}/verify-efficacy`, `GET/POST /api/v1/internal-audits`, `PUT /api/v1/internal-audits/{id}`, `POST /api/v1/internal-audits/{id}/findings/{finding_id}/promote-capa`, `GET /api/v1/management-reviews`, `POST /api/v1/management-reviews/generate`, `PUT /api/v1/management-reviews/{id}`, `POST /api/v1/management-reviews/{id}/approve` |
| Modo Auditoría | `GET /api/v1/readiness`, `GET /api/v1/audit/export`, `GET/POST /api/v1/audit-room`, `POST /api/v1/audit-room/{id}/revoke` |
| Billing & Plans (Phase 6) | `GET /api/v1/billing/subscription`, `POST /api/v1/billing/checkout` |
| Public Zero-Login (`/api/public/*`) | `GET /api/public/verify/{diploma_code}`, `GET /api/public/relator-upload/{token}`, `POST /api/public/relator-upload/{token}/presign`, `POST /api/public/relator-upload/{token}/complete`, `GET/POST /api/public/surveys/{token}`, `GET/POST /api/public/complaints/{org_slug}`, `GET /api/public/audit-room/{token}`, `POST /api/public/audit-room/{token}/unlock`, `POST /api/public/webhooks/flow`, `POST /api/public/webhooks/mercado-pago`, `GET /api/public/self-assessment/questions`, `POST /api/public/self-assessment`, `GET /api/public/self-assessment/{report_token}/report.pdf` |

Public routes are rate-limited and/or idempotent via DynamoDB TTL items.

## 7. Cost baseline (`us-west-2`, approx.)

| Item | $/mo |
|---|---|
| RDS `db.t4g.micro` Single-AZ | ~12–13 |
| RDS 20 GB `gp3` | ~2.3 |
| Backups (within free allocation) | 0 |
| Lambda, API GW, DynamoDB on-demand, EventBridge Scheduler (1/day), SSM Standard, CloudFront, S3 | ~1–5 |
| NAT Gateway (avoided) | 0 (vs ~32) |
| **Total** | **~$15–20** |

Optional prod hardening: Interface endpoints (~$7 each), Multi-AZ (2×), custom domain/Route 53 (~$0.50).

## 8. Environment, Stack & Tagging

- **Single unified CDK Stack**: `otec-aldia-prod` (`OtecStack`, default stage `prod`, overridable via `-c stage=...`), composed of 5 modular L3 constructs (`Network`, `Data`, `Backend`, `Frontend`, `CicdOidc`).
- **Mandatory resource tag policy**: every taggable AWS resource automatically receives `"Name": "otec-stack-{resource_name}"` via a CDK Aspect (`NameTagAspect`, kebab-case `{resource_name}` derived from the construct path/role).
- **Single environment (`prod`, `us-west-2`)**: deploys from `main` (and `workflow_dispatch`) via `.github/workflows/deploy.yml`, with RDS `deletionProtection`, S3/DynamoDB `RETAIN`, and point-in-time recovery.
