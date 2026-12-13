# AGENTS.md — OTEC Al Día (NCh 2728 Workspace)

## Context Pointers
- [`HANDOFF.md`](HANDOFF.md) — Read first at the start of a new session for current deployment/CI status, completed work inventory, and immediate next steps.
- [`FOUNDATION.md`](FOUNDATION.md) — Read when deciding product scope, NCh 2728:2015 domain workflows, user roles, UI tone, pricing, or V1 boundaries.
- [`TECHNICAL_ROADMAP.md`](TECHNICAL_ROADMAP.md) — Read when choosing stack, modifying database schema, defining module contracts, or picking up a build phase.

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/DATA_MODEL.md`](docs/DATA_MODEL.md), [`docs/CICD_PLAN.md`](docs/CICD_PLAN.md) — Read for AWS architecture, schemas/access patterns, SSM contract, and CI/CD.

## Stack
AWS CDK (TypeScript, `infra/`) · Rust Lambdalith with Axum, hexagonal layers `domain/ ports/ application/ adapters/ http/` (`backend/`) · RDS PostgreSQL 16 · DynamoDB single-table (audit events, magic tokens, readiness cache, rate limits) · S3 + CloudFront · SSM Parameter Store (`/otec-aldia/${stage}/...`) · React + Vite + Material UI (`frontend/`) · GitHub Actions with AWS OIDC. No static AWS keys; never commit `.env`.

## Project Invariants
- **Chilean OTEC & NCh 2728 vocabulary:** All user-facing copy, templates, surveys, and PDFs use natural Chilean OTEC terminology (`OTEC`, `SENCE`, `Código SENCE`, `Franquicia Tributaria`, `OTIC`, `Relator`, `Carpeta del Curso`, `Lista Maestra`, `No Conformidad`, `Acción Correctiva`, `Verificación de Eficacia`, `Auditoría de Seguimiento`, `Revisión por la Dirección`, `UF`, `RUT`).
- **Operational UI, NCh 2728 structure underneath:** Keep daily navigation practical for coordinators (`Cursos`, `Relatores`, `Encuestas`, `Mejora`, `Modo Auditoría`), while mapping every record to its exact NCh 2728:2015 clause (Clauses 4–10) for the read-only *Sala de Auditoría*.
- **Authentic chronological audit trail:** Record immutable timestamps in `audit_events` for document approvals, survey submissions, course closures, and CAPA efficacy checks so evidence holds up under external INN-accredited audits.
- **Strict multi-tenant isolation:** Scope every query and storage object to `organization_id` via PostgreSQL RLS (`SET LOCAL app.current_organization_id`) plus application guardrails, DynamoDB keys prefixed `ORG#<org_id>`, and S3 keys `orgs/{organization_id}/...`; allow `consultant` memberships to access only explicitly linked OTECs.
- **Strict V1 scope:** Build only the 5 core modules defined in `FOUNDATION.md`; keep SIRA/SIGECA biometric replacement, Moodle LMS hosting, SII invoicing, and OTIC billing outside V1.
- **Test-first development** — Follow [docs/TDD.md](docs/TDD.md). For each feature or fix, run a failing automated test before implementation, make it pass and refactor. Include tests and verification evidence in the same PR.
- **Git workflow** — Work on a branch and open a pull request against `main`. Resolve review conversations and wait for the required `CI gate` before merging.
