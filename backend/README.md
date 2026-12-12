# OTEC Al Día — Backend (Rust Lambdalith)

Axum 0.8 + `lambda_http` single ARM64 Lambda (`provided.al2023`, binary `bootstrap`), hexagonal architecture (`domain/ ports/ application/ adapters/ http/`), PostgreSQL 16 (RLS with `otec_app` `NOBYPASSRLS`) + DynamoDB single-table + S3 + SSM Parameter Store + EventBridge Scheduler.

## Implemented Capabilities (Phases 0–6 + V1 Hardening)
- **Auth & Multi-Tenancy:** Constant-time pure-Rust HS256 JWT verification (`domain/jwt.rs`, `auth/jwt-secret` / `AUTH_JWT_SECRET`, fail-closed when unset) + authoritative PostgreSQL `memberships` verification on `X-Organization-Id` (`403 FORBIDDEN` if unlinked) + `SET LOCAL app.current_organization_id` / `app.current_user_id` RLS transactions.
- **Core Modules (Phases 1–5):** Onboarding & *Lista Maestra* SGC (Cl. 4–7), Course Catalog / *Carpeta del Curso* / Diplomas & public verification (Cl. 8), Relator self-service magic upload & Critical Suppliers (Cl. 7), QR/WhatsApp Surveys, *Buzón de Reclamos* & Live KPIs (Cl. 6, 9), 4-step CAPA, Internal Audits, *Revisión por la Dirección*, read-through cached *Semáforo NCh 2728*, PIN-protected *Sala de Auditoría*, and Pro 1-click annual ZIP export (`GET /api/v1/audit/export`, pure-Rust PKZIP + `%PDF-1.4` summary).
- **Phase 6 GTM & Launch:** UF-indexed Billing & Plan Gating (Trial 14d/2 runs → Base 1.5 UF / Pro 3.0 UF, Flow.cl & Mercado Pago constant-time HMAC-SHA256 webhooks with dual DynamoDB+PG idempotency), Consultant Multi-OTEC Portfolio (`GET /api/v1/consultant/organizations`), and public *Autodiagnóstico NCh 2728* (`GET/POST /api/public/self-assessment*` + deterministic `%PDF-1.4` gap report).
- **EventBridge Scheduler (`main.rs`):** Handles both API Gateway HTTP v2 events (auto-base64 for `application/pdf` & `application/zip`) and scheduled `{"task":"daily_reminders"}` payloads (relator/supplier expiries, 30–60d CAPA efficacy checks, audit countdown) via narrow `SECURITY DEFINER` `app_list_active_organization_ids()` + isolated per-org RLS transactions.

## Local Development & Quality Gates
- Start local Postgres 16 + DynamoDB Local: `docker compose up -d` (see `.env.example`).
- Run locally: `CONFIG_SOURCE=env RUN_LOCAL=1 cargo run` → `http://127.0.0.1:8080/api/health` (`DEV_AUTH=1` enables dev headers, rejected in `prod`).
- Quality gates (enforced in GitHub Actions `backend-rust` & `postgres-rls-check`, **70/70 unit tests**):
  `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`.
- Migrations live in `migrations/` (`0001`–`0004`) and are applied in production via `scripts/migrate.mjs`.
