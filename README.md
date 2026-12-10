# OTEC Al Día (NCh 2728 Workspace)

Daily course operations and continuous **NCh 2728:2015** audit readiness for Chilean OTECs—turning every course run into timestamped, auditor-ready evidence automatically.

## Stack
AWS CDK (TypeScript) · Rust Lambdalith (Axum, ARM64) · RDS PostgreSQL 16 (RLS) · DynamoDB · S3 + CloudFront · SSM Parameter Store · React + Vite + Material UI · GitHub Actions (OIDC).

## Layout
- `backend/` Rust Lambda (hexagonal) · `frontend/` React SPA · `infra/` CDK · `scripts/` helpers · `.github/` workflows · `docs/` architecture.

## Project Docs
- **[FOUNDATION.md](FOUNDATION.md)** — Product vision, personas, core functionalities, V1 scope, UF pricing, GTM.
- **[TECHNICAL_ROADMAP.md](TECHNICAL_ROADMAP.md)** — Stack and 6-phase build plan.
- **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** — System design, cost, security, SSM contract, API map.
- **[docs/DATA_MODEL.md](docs/DATA_MODEL.md)** — PostgreSQL + RLS, DynamoDB access patterns, S3 layout by NCh 2728 clause.
- **[docs/CICD_PLAN.md](docs/CICD_PLAN.md)** — CI/CD, OIDC bootstrap, migrations, rollback, local dev.
- **[AGENTS.md](AGENTS.md)** — Guardrails for coding agents.

## Quick start (local)
`cp .env.example .env`, then see [Local development](docs/CICD_PLAN.md#7-local-development).

## Current Stage
- [x] Product foundation (`FOUNDATION.md`)
- [x] Technical roadmap and AWS architecture docs
- [ ] Pre-code validation (50 OTECs from SENCE RUDO list + 10 NCh 2728 consultants)
- [ ] Phase 0–6 implementation
