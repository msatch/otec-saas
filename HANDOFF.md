# HANDOFF.md — OTEC Al Día (NCh 2728:2015 SaaS)

> **Last updated:** 2026-12-12  
> **Repository:** `https://github.com/msatch/otec-saas` (branch `main`, direct-to-`main` workflow)

---

## 1. Current Status

- **Phases 0–6 + V1 P0/P1 Hardening:** Implemented and merged on `main`.
- **CI (`CI` workflow, 5/5 jobs green):**
  - `backend-rust`: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (**70/70 passed**).
  - `postgres-rls-check`: Live PostgreSQL 16 applies `0001`–`0004`, provisions `otec_app` (`NOSUPERUSER`, `NOBYPASSRLS`), verifies `ENABLE`/`FORCE ROW LEVEL SECURITY` + `pg_policies` on all tenant tables, and asserts unset-context, cross-tenant `INSERT` rejection, and consultant scoping under `otec_app`.
  - `frontend-mui`: `npm run typecheck`, `npm run lint`, `npm test` (**13 files, 27/27 passed**), `npm run build`.
  - `infra-cdk`: `npm run typecheck`, `npm test` (**10/10 passed**), `cdk synth -c stage=prod`.
  - `sql-migrations-check`: Sequential numbering & non-empty SQL verified (`0001`–`0004`).
- **Production Stack (`otec-aldia-prod`, `us-west-2`):** Deployed via `.github/workflows/deploy.yml` (ARM64 Rust Lambdalith + RDS PostgreSQL 16 with migrations `0001`–`0004` + `otec_app` `NOBYPASSRLS` + DynamoDB + S3/CloudFront + EventBridge Scheduler + frontend SPA smoke test).

---

## 2. What Was Completed This Session

### Phase 6 — Billing, Consultant Multi-OTEC View & Public Lead Magnet (`specs/06-phase6-gtm-launch.md`)
- **Database Migration (`backend/migrations/0004_phase6_billing_and_leads.sql`):**
  - Added billing/trial columns and CHECK constraints on `organizations`.
  - Added RLS-protected `billing_events` (`UNIQUE (provider, external_event_id)`).
  - Added global non-tenant `self_assessment_leads` (`report_token_hash UNIQUE`, `idempotency_key UNIQUE`).
  - Added narrow `SECURITY DEFINER` `app_list_active_organization_ids()` (`SET search_path = public`) so `daily_reminders` respects `organizations` RLS under `otec_app`.
- **Billing & Plan Gating (`backend/` & `frontend/`):**
  - UF-indexed Chilean plans: Prueba Gratis (14 días / 2 cursos), Plan OTEC Base (1,5 UF/mes · 60 cursos/año), Plan OTEC Pro (3,0 UF/mes · ilimitado · 8 usuarios · ZIP anual).
  - Pure-Rust RFC 2104 HMAC-SHA256 constant-time verification for Flow.cl (`X-Flow-Signature` / `s`) and Mercado Pago (`x-signature` `ts`/`v1` + `x-request-id`) with DynamoDB + PostgreSQL dual idempotency and immutable Clause 4 `audit_events`.
  - Plan gating (`402 PLAN_LIMIT_EXCEEDED` / `402 TRIAL_EXPIRED`) enforced on `POST /api/v1/course-runs`, diploma issuance, audit-room creation, and Pro `GET /api/v1/audit/export`; frontend `/suscripcion` + `PlanGatingBanner` + `UpgradePlanDialog`.
- **Consultant Partner Switcher & Multi-OTEC Dashboard:**
  - Extended `GET /api/v1/organizations` (`role`, `plan`, `plan_status`, `brand_name`) and added `GET /api/v1/consultant/organizations` (strictly `memberships.role = 'consultant'`, per-org isolated RLS transactions, sorted by lowest readiness score first).
  - Frontend `TenantContext` (`X-Organization-Id` + `localStorage` + React Query invalidation), live `AppShell` OTEC switcher, and `/consultor` dashboard with 1-click **"Entrar a OTEC"**.
- **Public Lead Magnet (`/autodiagnostico`):**
  - *"Autodiagnóstico NCh 2728: ¿Tu OTEC pasa la auditoría de seguimiento hoy?"* — canonical 15-question bank (Clauses 4–10, weight 100), rate-limited/idempotent lead capture (`POST /api/public/self-assessment`), and pure-Rust deterministic `%PDF-1.4` gap-report download (`GET /api/public/self-assessment/{report_token}/report.pdf`).

### V1 P0+P1 Hardening Pass
- **Backend↔Frontend DTO Alignment (Phases 1–5):** Aligned `POST /api/v1/evidence/presign` (`{module, entity_id, filename, content_type, operation}` with path-traversal guards & RBAC), Courses (`course_run`, `participants`, `skipped`, `passed_count`, `survey_response_count`), KPIs (`KpiSummary.kpis`, `LowScoreAlert.starts_on`), Surveys (`submitted`, `overall_score`, `expires_at`, `otec_legal_name`), and Readiness (`year`, `clauses[].traffic_light`, read-through DynamoDB `ReadinessCache`, removed dead `ReadinessService`/`CourseService` stubs).
- **Production JWT Auth (`backend/src/domain/jwt.rs`, `http/middleware.rs`):** Pure-Rust constant-time HS256 JWT verification (`auth/jwt-secret`, `iss`, `aud`, `exp`, `nbf`, `sub`, fail-closed when unset) followed by authoritative PostgreSQL `memberships` check (`403 FORBIDDEN` on unlinked orgs).
- **1-Click Annual Audit ZIP Export (`GET /api/v1/audit/export?year=YYYY`):** Pro-gated pure-Rust PKZIP builder (`domain/zip.rs`, STORE + IEEE 802.3 CRC-32) structured by NCh 2728 Clauses 4–10 + embedded `%PDF-1.4` executive readiness summary (`render_audit_export_summary_pdf`) + Clause 9 `audit_events`.
- **EventBridge Daily Reminders (`{"task":"daily_reminders"}`):** `ReminderService` + `PgReminderRepository` scanning relator/supplier expiries, 30–60d CAPA efficacy checks, overdue CAPAs, and ≤30d audit countdown (daily idempotency + Clause 9 `audit_events`), dispatched alongside API Gateway HTTP events in `backend/src/main.rs` (with automatic `isBase64Encoded` for PDF/ZIP).

### Personal Profiles, Multi-OTEC Hub, Team Management & Per-RUT Billing Guardrails (`0006`)
- **Database Migration (`backend/migrations/0006_profiles_team_and_billing_guardrails.sql`):**
  - Added personal profile fields (`phone`, `onboarding_intent`, `notification_prefs`, `app_update_user_profile`) on `users`.
  - Added `created_by_user_id`, SII *Factura Electrónica* metadata (`billing_rut`, `billing_legal_name`, `billing_giro`, `billing_email`), and `pending_payment` status on `organizations` (enforcing max 1 free trial per user; 2nd+ OTEC starts in `pending_payment`).
  - Added `app_invite_org_member` (immediate link for registered users or pending invite) and atomic `app_transfer_organization_ownership`.
- **Backend APIs & Tests (`backend/`):**
  - Added `GET`/`PATCH /api/v1/profile`, `GET /api/v1/team`, `POST /api/v1/team/invite`, `PATCH`/`DELETE /api/v1/team/{membership_id}`, `POST /api/v1/team/transfer-ownership`, and `PATCH /api/v1/billing/invoice-details`.
  - Enforced internal seat caps (`Base: 2`, `Pro: 8`) while keeping `consultant` seats unlimited and free; added unit tests in `application/team.rs` and `domain/billing.rs`.
- **Frontend Hub, Profile, Team & Billing UI (`frontend/`):**
  - Added `/mis-otecs` (`MyOtecsHubPage`), `/perfil` (`ProfilePage`), `/equipo` (`TeamPage`), consultant-first onboarding path on `/crear-otec`, and per-RUT SII billing metadata form on `/suscripcion`, plus Vitest coverage (`ProfileAndTeam.test.tsx`).

### Infra, Scripts, CI/CD & Local Dev
- Added EventBridge Scheduler (`otec-aldia-prod-daily-reminders`, `cron(0 8 * * ? *)`, `America/Santiago`), `DailyRemindersRole` + `NameTagAspect`, CORS `idempotency-key`, Phase 6 SSM parameters, and `otec_app` vs `otec_admin` role separation.
- Fixed `scripts/migrate.mjs` for AWS RDS idempotency (`ALTER ROLE` omits superuser-only flags while post-check strictly verifies `rolsuper = false && rolbypassrls = false`; grants `EXECUTE` on functions in `public` to `otec_app`).
- Added root `docker-compose.yml` (PostgreSQL 16 + DynamoDB Local), synced `.env.example`, `scripts/seed-ssm.{sh,ps1}`, `README.md`, and `docs/{ARCHITECTURE,DATA_MODEL,CICD_PLAN}.md`.

---

## 3. Immediate Next Steps for Next Session

1. **Seed Production SSM Secrets & Wire Live Providers:**
   - Run `scripts/seed-ssm.sh --stage prod --region us-west-2` (with `--force` where rotating placeholders) to populate `auth/jwt-secret`, `auth/jwt-issuer`, `auth/jwt-audience`, `billing/flow-api-key`, `billing/flow-secret-key`, `billing/mercado-pago-access-token`, and `billing/mercado-pago-webhook-secret`.
   - Connect production IdP (or upgrade `domain/jwt.rs` to Cognito RS256 JWKS if using Cognito User Pools) and configure live Flow.cl & Mercado Pago webhook endpoints pointing to `https://<cloudfront-domain>/api/public/webhooks/{flow,mercado-pago}`.
2. **Live Production E2E Smoke Test:**
   - Verify end-to-end against the deployed CloudFront URL: onboarding wizard, course run + participant import + diplomas, public portals (`/relator-upload`, `/encuesta`, `/reclamos`, `/verificar`, `/sala-auditoria`), consultant switcher (`/consultor`), `/autodiagnostico` + PDF download, and Pro `GET /api/v1/audit/export` ZIP download.
3. **Optional Next-Phase Polish & GTM Launch:**
   - Server-side `%PDF-1.4` generators for Branded Diplomas, *Informe de Auditoría Interna*, and *Acta de Revisión por la Dirección* (currently print-based on frontend; Self-Assessment & Annual ZIP summary are already server-side PDF).
   - Visual design polish on the neutral MUI shell, custom domain + Route 53 + ACM certificate, `vpcIsolated: true` RDS hardening once revenue allows, and SENCE RUDO / NCh 2728 consultant GTM outreach.

---

## 4. Environment & Workflow Guardrails

- **Direct-to-`main` Git workflow (`AGENTS.md`):** Always commit and push directly to `main` in this repository; do not open feature or PR branches unless explicitly requested.
- **Local WSL environment:** Node v20.20 is available (`frontend/` & `infra/` checks run locally), while local `cargo`/`rustc` and Docker Desktop WSL integration are not enabled in this WSL distro—rely on GitHub Actions `backend-rust` and `postgres-rls-check` for Rust compile/fmt/clippy/test and live Postgres 16 RLS checks.
- **Zero secrets in git:** Never commit `.env` or live SSM credentials.
