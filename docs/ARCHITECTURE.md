# Arquitectura — OTEC Al Día (AWS Serverless)

> Supersedes the Supabase/Next.js stack of earlier drafts. Product scope lives in [`FOUNDATION.md`](../FOUNDATION.md); schema in [`DATA_MODEL.md`](DATA_MODEL.md); delivery in [`CICD_PLAN.md`](CICD_PLAN.md).

## 1. Stack

| Layer | Choice |
|---|---|
| IaC / Cloud | AWS CDK (TypeScript) in `infra/` + AWS CLI. Single environment: `prod` (`otec-aldia-prod`, overridable via `-c stage=...`). Default region `us-west-2` (configurable; `sa-east-1` is the lower-latency option for Chile at higher cost). |
| Backend | Single Rust Lambda ("Lambdalith") in `backend/`: Axum + `lambda_http`, ARM64/Graviton2, runtime `provided.al2023`, built with `cargo-lambda`. |
| Relational DB | RDS PostgreSQL 16, `db.t4g.micro`, Single-AZ, 20 GB `gp3`, encrypted, TLS enforced. |
| NoSQL | DynamoDB single table `otec-aldia-${stage}-core`, `PAY_PER_REQUEST`. |
| Storage | S3 Evidence bucket (private) + S3 Frontend bucket (private, CloudFront OAC). |
| Edge / API | CloudFront: `/*` → SPA, `/api/*` → API Gateway HTTP API v2 → Lambda. |
| Config | SSM Parameter Store Standard tier under `/otec-aldia/${stage}/...`. |
| Frontend | React + TypeScript + Vite + Material UI in `frontend/` (neutral MUI shell; visual design defined later). |
| CI/CD | GitHub Actions + IAM OIDC (no static keys). |

## 2. System diagram

```mermaid
flowchart LR
  U[Coordinador / Relator / Auditor] --> CF[CloudFront]
  CF -- "/*" --> FE[(S3 Frontend\nOAC)]
  CF -- "/api/*" --> APIGW[API Gateway HTTP API v2]
  APIGW --> L[Rust Lambdalith\nAxum on ARM64]
  L --> RDS[(RDS PostgreSQL 16\nRLS por organization_id)]
  L --> DDB[(DynamoDB core\naudit, tokens, readiness, rate-limit)]
  L --> S3E[(S3 Evidence\npresigned URLs)]
  L --> SSM[SSM Parameter Store]
  U -. "presigned PUT/GET" .-> S3E
```

### Network (no NAT Gateway by default)
- **Default (`vpcIsolated: false`)**: the Lambda runs **outside the VPC** (so it has internet access to SSM/S3/DynamoDB without a ~$32/mo NAT Gateway). RDS sits in public subnets with `publiclyAccessible=true`; because Lambda egress IPs are not fixed, the security group allows 5432 from `0.0.0.0/0`, compensated by `rds.force_ssl=1` (TLS enforced), a long random password in SSM SecureString, a dedicated non-owner app role, and no superuser use from the app. This is a conscious cost/risk trade-off.
- **`vpcIsolated: true` (recommended for `prod` once revenue allows)**: RDS in private isolated subnets (not public); Lambda attached to the VPC; S3 and DynamoDB via free Gateway endpoints; SSM via an Interface endpoint (~$7/mo). Still no NAT. SG allows 5432 only from the Lambda SG.
## 3. Backend: Clean / Hexagonal

```
backend/src/
  domain/        # entities, value objects (Rut, Uf, ClauseRef), pure rules (computeReadinessScore)
  ports/         # traits: repositories, EvidenceStore, AuditLog, TokenStore, Clock, Config
  application/   # use cases (one struct per command/query); depend only on ports
  adapters/      # postgres (sqlx), dynamodb, s3, ssm/env config, system clock
  http/          # Axum routers, extractors (auth, tenant), DTOs, error mapping
  main.rs        # composition root, lambda_http::run
```
Rules: `domain` has no I/O crates; `application` depends on `domain`+`ports`; only `main.rs` wires adapters; HTTP DTOs never leak into domain; errors via `thiserror` → typed `AppError` → RFC 7807 responses. Standards: `cargo fmt`, `clippy -D warnings`, no `unwrap` in non-test code, small functions, tests next to use cases with in-memory fakes.

## 4. Multi-tenancy & security

- **JWT** (issuer/audience from SSM `auth/jwt-issuer`, `auth/jwt-audience`) validated in an Axum extractor; membership lookup gives `organization_id` and `role` (`owner`, `quality_coordinator`, `admin`, `consultant`). Consultants only access OTECs linked in `memberships`.
- **RLS**: every request opens a transaction and runs `SET LOCAL app.current_organization_id = '<uuid>'` (via `set_config(..., true)`). All tenant tables have `organization_id` policies reading `current_setting('app.current_organization_id')`. The app DB role is not table owner and has no `BYPASSRLS`. Repositories also take `OrgId` explicitly (defense in depth).
- **DynamoDB** keys always begin with `ORG#<org_id>` (except hashed tokens), **S3** keys with `orgs/{organization_id}/`.
- **Zero-login tokens**: random 256-bit, only SHA-256 hash stored (`TOKEN#<hash>`), TTL `expires_at`, scoped to one purpose (`relator_upload`, `survey`, `diploma_verify`, `audit_room`); Sala de Auditoría additionally requires PIN (argon2 hash, attempt limiting via rate-limit items).
- **Audit trail**: `audit_events` in DynamoDB are append-only (conditional put `attribute_not_exists(PK)`; the application port exposes only `append`, and the Lambda IAM role is granted `PutItem`/`Query`/`GetItem` but not `UpdateItem`/`DeleteItem`/`BatchWrite` on the table, with TTL-based expiry reserved for token/rate-limit items). Server-side timestamps only.
- TLS everywhere; S3 block-public-access; evidence via presigned URLs (≤5 min); CORS from SSM `app/cors-allowed-origins`.

## 5. SSM parameter contract

Prefix `/otec-aldia/${stage}/`:

| Key | Type | Notes |
|---|---|---|
| `app/environment` | String | `prod` (default single environment) |
| `app/cors-allowed-origins` | StringList | CloudFront domain / custom domain |
| `db/host`, `db/port`, `db/name`, `db/username` | String | |
| `db/password` | SecureString | |
| `dynamodb/table-name` | String | `otec-aldia-${stage}-core` |
| `s3/evidence-bucket` | String | `otec-aldia-${stage}-evidence` |
| `s3/frontend-bucket` | String | |
| `cloudfront/distribution-id`, `cloudfront/domain-name` | String | |
| `auth/jwt-issuer`, `auth/jwt-audience` | String | |

Local dev: `CONFIG_SOURCE=env` reads the same keys from `.env` (see `.env.example`); `CONFIG_SOURCE=ssm` (default in Lambda) reads SSM.

## 6. API route map (`/api/v1` + `/api/health` + `/api/public`)

| Area | Routes |
|---|---|
| Health | `GET /api/health` |
| Session | `GET /me`, `GET /organizations/current`, `PUT /organizations/current` |
| SGC (Cl. 5–7) | `/sgc/documents` (CRUD, `POST /:id/approve`, `/:id/versions`), `/sgc/objectives` |
| Cursos (Cl. 8) | `/courses`, `/course-runs`, `/course-runs/:id/participants`, `/course-runs/:id/close`, `/course-runs/:id/diplomas`, `/evidence/presign` |
| Relatores (Cl. 7) | `/relators`, `/relators/:id/evaluations`, `/suppliers`, `/suppliers/:id/evaluations` |
| Encuestas (Cl. 9) | `/surveys/results`, `/indicators`, `/complaints` |
| Mejora (Cl. 10) | `/nonconformities`, `/nonconformities/:id/efficacy`, `/internal-audits`, `/management-reviews` |
| Modo Auditoría | `/audit/readiness`, `/audit/rooms` (create/revoke), `/audit/export` |
| Public (token) | `GET/POST /api/public/relator-upload/{token}`, `GET/POST /api/public/surveys/{token}`, `POST /api/public/complaints/{org_slug}`, `GET /api/public/verify/{diploma_code}`, `GET/POST /api/public/audit-room/{token}` |

Public routes are rate-limited and idempotent via DynamoDB TTL items.

## 7. Cost baseline (us-west-2, approx.)

| Item | $/mo |
|---|---|
| RDS db.t4g.micro Single-AZ | ~12–13 |
| RDS 20 GB gp3 | ~2.3 |
| Backups (within free allocation) | 0 |
| Lambda, API GW, DynamoDB on-demand, SSM Standard, CloudFront, S3 (low volume) | ~1–5 |
| NAT Gateway (avoided) | 0 (vs ~32) |
| **Total** | **~$15–20** |

Optional prod hardening: Interface endpoints (~$7 each), Multi-AZ (2×), custom domain/Route 53 (~$0.50).

## 8. Environment, Stack & Tagging

- **Single unified CDK Stack**: `otec-aldia-prod` (`OtecStack`, default stage `prod`, overridable via `-c stage=...`), composed of 5 modular L3 constructs (`Network`, `Data`, `Backend`, `Frontend`, `CicdOidc`).
- **Mandatory resource tag policy**: every taggable AWS resource automatically receives `"Name": "arrenda-stack-{resource_name}"` via a CDK Aspect (`NameTagAspect`, kebab-case `{resource_name}` derived from the construct path/role).
- **Single environment (`prod`, `us-west-2`)**: deploys from `main` (and `workflow_dispatch`) via `.github/workflows/deploy.yml`, with RDS `deletionProtection`, S3/DynamoDB `RETAIN`, and point-in-time recovery.
