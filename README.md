# DOCOTEC (NCh 2728 Workspace · docotec.cl)

Daily course operations and continuous **NCh 2728:2015** audit readiness for Chilean OTECs—turning every course run into timestamped, auditor-ready evidence automatically.

## Stack
AWS CDK (TypeScript) · Rust Lambdalith (Axum, ARM64) · RDS PostgreSQL 16 (RLS) · DynamoDB · S3 + CloudFront · EventBridge Scheduler · SSM Parameter Store · React + Vite + Material UI · GitHub Actions (OIDC).

## Layout
- `backend/` Rust Lambda (hexagonal: `domain/ ports/ application/ adapters/ http/`) · `frontend/` React + MUI SPA · `infra/` AWS CDK (`OtecStack`) · `specs/` SDD module contracts (`00`–`06`) · `scripts/` AWS/SSM/migration helpers · `.github/` CI/CD workflows · `docs/` architecture.

## Project Docs
- [Test-driven development and merge requirements](docs/TDD.md)
- **[HANDOFF.md](HANDOFF.md)** — Current session status, deployed stack summary, completed work, and immediate next steps.
- **[FOUNDATION.md](FOUNDATION.md)** — Product vision, personas, core functionalities, V1 scope, UF pricing, GTM.
- **[TECHNICAL_ROADMAP.md](TECHNICAL_ROADMAP.md)** — Stack and 6-phase build plan.
- **[specs/00-SDD-CONTRACTS.md](specs/00-SDD-CONTRACTS.md)** — Canonical V1 envelopes, RBAC, RLS, DynamoDB/S3 contracts, plus module specs `01`–`06`.
- **[specs/06-phase6-gtm-launch.md](specs/06-phase6-gtm-launch.md)** — Phase 6 Billing (Flow.cl / Mercado Pago), Consultant Multi-OTEC Switcher & Public Lead Magnet contract.
- **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** — System design, cost, security, SSM contract, EventBridge Scheduler, API map.
- **[docs/DATA_MODEL.md](docs/DATA_MODEL.md)** — PostgreSQL + RLS (`0001`–`0004`), DynamoDB access patterns, S3 layout by NCh 2728 clause.
- **[docs/CICD_PLAN.md](docs/CICD_PLAN.md)** — CI/CD, OIDC bootstrap, migrations, rollback, local dev.
- **[AGENTS.md](AGENTS.md)** — Guardrails for coding agents.

## Quick start (local)
`cp .env.example .env`, then see [Local development](docs/CICD_PLAN.md#7-local-development). To configure Google OAuth Branding (`DOCOTEC`) and Web Client origins (`https://docotec.cl`), run `./scripts/setup-google-oauth.sh`.

## Current Stage
- [x] Product foundation (`FOUNDATION.md`) & SDD module contracts (`specs/00`–`06`)
- [x] Technical roadmap, AWS CDK infra (`otec-aldia-prod`), OIDC CI/CD, EventBridge Scheduler & `otec_app` NOBYPASSRLS migration provisioning
- [x] Phase 0 — Foundation, multi-tenant schema & RLS (`0001`–`0003`), NCh 2728:2015 domain rules
- [x] Phase 1 — Onboarding, Modality-Smart SGC & *Lista Maestra*
- [x] Phase 2 — Course Operations, *Carpeta del Curso* & Diplomas
- [x] Phase 3 — Relator Self-Service Portal & Critical Supplier Registry
- [x] Phase 4 — QR/WhatsApp Surveys, Public *Buzón de Reclamos* & Live KPIs
- [x] Phase 5 — CAPA 4-Step Loop, Internal Audit, *Revisión por la Dirección* & PIN-Protected *Sala de Auditoría*
- [x] Phase 6 — Billing (Flow.cl / Mercado Pago), Consultant Multi-OTEC Switcher & Public *Autodiagnóstico NCh 2728* + `%PDF-1.4` gap report
- [x] V1 P0+P1 Hardening — Backend↔Frontend DTO alignment, HS256 JWT + `memberships` enforcement, Pro 1-click annual ZIP export (`GET /api/v1/audit/export`), EventBridge `daily_reminders`, and live Postgres 16 CI RLS gate
- [ ] Production secrets & live E2E smoke test (seed SSM `auth/jwt-secret` + Flow/MP keys, wire live IdP/webhooks, RUDO/consultant GTM outreach)
