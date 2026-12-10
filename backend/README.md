# OTEC Al Día — Backend (Rust Lambdalith)

Axum 0.8 + `lambda_http` single Lambda, PostgreSQL (RLS) + DynamoDB + S3 + SSM.

- Local: `CONFIG_SOURCE=env RUN_LOCAL=1 cargo run` -> http://127.0.0.1:8080/api/health
  (env: `APP_ENVIRONMENT, APP_CORS_ALLOWED_ORIGINS, DB_HOST, DB_PORT, DB_NAME, DB_USERNAME, DB_PASSWORD, DYNAMODB_TABLE_NAME, S3_EVIDENCE_BUCKET, AUTH_JWT_ISSUER, AUTH_JWT_AUDIENCE`; `DEV_AUTH=1` enables `x-dev-org-id`/`x-dev-user-id`/`x-dev-role` headers, never in prod).
- AWS: reads SSM under `SSM_PREFIX` (default `/otec-aldia/${STAGE}`) on cold start. Binary is named `bootstrap`.
- Checks: `cargo fmt --check && cargo clippy -- -D warnings && cargo test`.
- Migrations in `migrations/` (`sqlx migrate run`). RLS uses `app.current_organization_id` / `app.current_user_id`, set via `with_tenant_tx`.
- Status: not compiled locally (cargo absent); verify in CI. Domain routes for V1 modules are authenticated stubs returning 501 or tenant-scoped reads.
