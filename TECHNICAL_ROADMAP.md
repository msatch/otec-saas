# OTEC Al Día (NCh 2728 Workspace) — Technical Roadmap & Agent Workstreams

> **Companion to:** [`FOUNDATION.md`](FOUNDATION.md) (source of truth for product scope, UX, and non-goals).  
> **Goal:** Rock-solid, deterministic B2B workflow architecture split into strict module contracts so multiple coding agents can build phases in parallel with minimal risk.  
> **Implementation Status:** Phases 0–6 and V1 P0/P1 hardening are implemented on `main` and deployed to `otec-aldia-prod` (`us-west-2`); see [`HANDOFF.md`](HANDOFF.md) for current status and next steps.

---

## 1. Stack (AWS Serverless, Solo-Dev, Deterministic)

Details: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/DATA_MODEL.md`](docs/DATA_MODEL.md), [`docs/CICD_PLAN.md`](docs/CICD_PLAN.md).

| Layer | Choice | Why |
|---|---|---|
| **IaC / Cloud** | AWS CDK (TypeScript) + AWS CLI, stages `dev`/`prod`, region `us-east-1` (configurable; `sa-east-1` for Chile latency) | Reproducible, cheap (~$15–20/mo baseline). |
| **API** | Single Rust Lambda (Axum + `lambda_http`, ARM64, `provided.al2023`, `cargo-lambda`) behind API Gateway HTTP API v2, hexagonal layers | Fast cold starts, low cost, testable domain. |
| **Relational DB** | RDS PostgreSQL 16 `db.t4g.micro`, Single-AZ, 20 GB gp3, TLS enforced, no NAT; RLS per `organization_id` | Multi-tenant isolation; consultant multi-org access. |
| **NoSQL** | DynamoDB single table (`PAY_PER_REQUEST`, TTL) | Immutable `audit_events`, magic tokens, readiness cache, rate limits/idempotency. |
| **File Storage** | Private S3 evidence bucket (versioned, SSE, 3-year retention, presigned URLs) | Course dossiers, relator docs, SGC, audit evidence. |
| **Web / Edge** | React + TypeScript + Vite + Material UI on S3 + CloudFront (OAC); `/api/*` to API Gateway | Operational shell; visual design defined later. |
| **Config & Secrets** | SSM Parameter Store (`/otec-aldia/${stage}/...`), `.env` locally (`CONFIG_SOURCE=env`) | Free tier, no Secrets Manager cost. |
| **QR / PDFs** | Rust crates (`qrcode`, PDF generation in backend) | Diplomas (bulk ZIP), *Informe de Auditoría Interna*, *Acta de Revisión por la Dirección*. |
| **Charts** | MUI X Charts or Recharts | Live KPIs. |
| **Billing (Chile)** | Flow.cl / Mercado Pago Subscriptions | UF-indexed CLP billing (Base 1.5 UF / Pro 3.0 UF). |
| **Background Jobs** | EventBridge Scheduler → same Lambda | Expiry alerts, 30–60 day *Verificación de Eficacia* reminders, audit countdown. |
| **CI/CD** | GitHub Actions + AWS IAM OIDC | Quality gates; auto `dev`, gated `prod`. |

> **V1 Simplicity Advantage:** No OCR/AI pipeline in V1; every core value prop is deterministic.

---

## 2. Core Data Model (Phase 0 Contract)

Canonical schema in [`docs/DATA_MODEL.md`](docs/DATA_MODEL.md). Summary: PostgreSQL tables (`organizations`, `memberships`, `courses`, `course_runs`, `participants`, `relators`, `suppliers`, `evaluations`, `sgc_documents`, `quality_objectives`, `survey_responses`, `complaints`, `non_conformities`, `internal_audits`, `management_reviews`, `audit_rooms`, `nch_clauses`) all scoped by `organization_id` with RLS; DynamoDB holds immutable `audit_events`, zero-login tokens (relator upload, survey, diploma verification, *Sala de Auditoría* + PIN), readiness cache, and rate-limit/idempotency items; S3 keys follow `orgs/{organization_id}/{module}/{entity_id}/{filename}`.

---
## 3. Phased Multi-Agent Build Plan

### Phase 0 — Project Foundation, Schema & NCh 2728 Seed *(Lead / Setup Agent)*
**Deliverables:**
- Monorepo scaffold: `infra/` (CDK), `backend/` (Rust Lambdalith), `frontend/` (Vite + MUI), `.env.example`, GitHub Actions CI/CD.
- `sqlx` migrations + multi-tenant RLS policies (including consultant multi-org access), DynamoDB table, private S3 buckets, SSM parameters.
- Seed/domain module (`backend/src/domain/nch2728/`): official **NCh 2728:2015 clause map (Clauses 4–10)**, Chilean RUT formatter/validator, UF/CLP helpers, and modality-aware starter SGC document templates (*Presencial / Sincrónico / E-learning*).
- **Done when:** Migrations and RLS tests pass, `cargo clippy -D warnings`, `cdk synth`, and frontend `tsc --noEmit` (strict) pass in CI.

### Phase 1 — Onboarding, Modality-Smart SGC & *Lista Maestra* *(Agent A — Core SGC)*
**Scope:** `/onboarding` and `/app/sgc/*`.
- OTEC signup, branding upload (logo, RUT, Director signature), and 5-question modality onboarding wizard.
- Auto-generation of tailored Quality Policy, Risk Matrix, and core procedures into a version-controlled **Lista Maestra de Documentos y Registros** with formal approve/new-version workflow and `audit_events` timestamps.
- **Done when:** A new OTEC completes onboarding in <3 minutes and has a clean, versioned, modality-accurate *Lista Maestra*.

### Phase 2 — Course Operations, *Carpeta del Curso* & Diploma Generator *(Agent B — Daily Ops)*
**Scope:** `/app/cursos/*`.
- Reusable Course Catalog (Código SENCE, hours, modality, syllabus PDF).
- Course Execution view (`Carpeta del Curso`): CSV/Excel participant paste/import, relator selector (with guardrail badge if relator docs are incomplete/expired), Clause 8 completion checklist, and attendance (LCE/SIRA PDF) + grades upload.
- **1-click Branded PDF Diploma Generator** with unique verification code (single download + bulk ZIP) and public verification lookup (`/verificar/[diplomaCode]`).
- **Done when:** An OTEC can create a course run, paste 25 participants, attach attendance, and export 25 branded PDF diplomas in one click.

### Phase 3 — Relator Self-Service Portal & Critical Supplier Registry *(Agent C — Clause 7)*
**Scope:** `/app/relatores/*`, `/app/proveedores/*`, and public `/relator-upload/[uploadToken]`.
- Relator roster & Competency Matrix (`Habilitado` / `Docs Pendientes` / `Evaluación Vencida`).
- Zero-login mobile upload portal for freelance *relatores* to upload CV, degrees, contracts, and REUF credentials directly.
- Automated Relator Performance Evaluation view (combines live student survey averages + annual coordinator review form).
- Critical supplier directory with selection criteria, annual evaluation form, and renewal reminders.
- **Done when:** A relator completes their folder via magic link on mobile and automatically flips to `Habilitado` in the OTEC dashboard.

### Phase 4 — QR/WhatsApp Surveys, Public *Buzón de Reclamos* & Live KPIs *(Agent D — Clause 9)*
**Scope:** Public `/encuesta/[surveyToken]`, `/reclamos/[orgSlug]`, and `/app/indicadores/*`.
- Auto-generated printable/screen-shareable **QR Code + WhatsApp link** per course execution for participant satisfaction surveys, with the **"Completar encuesta → Descargar diploma"** unlock flow, plus Corporate Client (*Empresa Mandante*) survey link.
- Public/embeddable **Buzón de Reclamos y Sugerencias** feeding directly into Clause 10.
- Live **Quality Objectives & KPI Dashboard** (satisfaction averages, folder completeness %, complaint SLA, relator ratings) with 1-click **"Abrir No Conformidad"** prompts on low scores or complaints.
- **Done when:** Scanning a course QR on mobile submits a timestamped survey, unlocks the participant's diploma, and immediately updates the live KPI dashboard.

### Phase 5 — CAPA, Internal Audit, *Revisión por la Dirección* & *Modo Auditoría* *(Agent E — Audit Engine)*
**Scope:** `/app/mejora/*`, `/app/auditoria/*`, and public `/sala-auditoria/[shareToken]`.
- Guided 4-step **CAPA** workflow (*Hallazgo → 5 Porqués → Plan de Acción → Scheduled Verificación de Eficacia* with 30–60 day reminder).
- NCh 2728:2015 **Internal Audit** clause-by-clause checklist + PDF report export.
- **1-click Draft *Acta de Revisión por la Dirección*** automatically pulling annual metrics, KPI charts, CAPA summary, and relator averages into an editable executive PDF.
- Deterministic **Audit-Readiness Engine (`computeReadinessScore(orgId)`)** powering the live *Semáforo NCh 2728* and clickable gap list.
- PIN-protected, read-only **"Sala de Auditoría"** portal organized strictly by Clauses 4–10 + 1-click structured annual ZIP evidence export.
- **Done when:** The readiness score accurately reflects live missing items, and an external auditor can navigate Clauses 4–10 in read-only mode without logging in.

### Phase 6 — Billing, Consultant Multi-OTEC View & Lead Magnet *(Agent F — GTM & Launch)*
**Scope:** Billing webhooks, partner switcher, and public acquisition tool.
- Plan gating (14-day / 2-course trial → Base 1.5 UF / Pro 3.0 UF via Flow.cl or Mercado Pago).
- Lightweight **Consultant Partner Switcher** so NCh 2728 consultants can oversee 10–30 linked OTECs from one login.
- Free public lead magnet: **"Autodiagnóstico NCh 2728: ¿Tu OTEC pasa la auditoría de seguimiento hoy?"** (15-question scorer + gap-report PDF).
- **Done when:** Payment webhooks unlock plans cleanly, consultant switching honors RLS, and the public self-check captures leads end-to-end.

---

## 4. Parallel Execution Map

- **Sequential first:** Phase 0 (locks multi-tenant schema, RLS, and NCh 2728 clause seed).
- **Parallelizable right after Phase 0:** Phase 1 (SGC & *Lista Maestra*) + Phase 2 (Courses & Diplomas) + Phase 3 (Relators & Suppliers).
- **Parallelizable after Phases 2–3:** Phase 4 (QR Surveys, *Buzón* & KPIs) + Phase 5 (CAPA, *Revisión por la Dirección* & *Modo Auditoría*).
- **Final pass:** Phase 6 (Billing, Consultant View & Public Self-Check).
