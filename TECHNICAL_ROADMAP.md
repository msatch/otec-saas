# OTEC Al Día (NCh 2728 Workspace) — Technical Roadmap & Agent Workstreams

> **Companion to:** [`FOUNDATION.md`](FOUNDATION.md) (source of truth for product scope, UX, and non-goals).  
> **Goal:** Rock-solid, deterministic B2B workflow architecture split into strict module contracts so multiple coding agents can build phases in parallel with minimal risk.

---

## 1. Recommended Stack (Solo-Dev, Deterministic, High-Reliability)

| Layer | Choice | Why |
|---|---|---|
| **Web App & API** | Next.js (App Router) + TypeScript | Unified app for OTEC workspace, zero-login relator/survey links, and read-only *Sala de Auditoría*. |
| **UI System** | Tailwind CSS + shadcn/ui | Clean Linear/Vanta-style operational clarity, tables, checklists, and live readiness meters. |
| **Database & Auth** | Supabase (Postgres + Auth + RLS) | Multi-tenant isolation per `organization_id`, immutable audit timestamps, and consultant multi-org access. |
| **File Storage** | Supabase Storage (private buckets) | Organized 3-year retention for course dossiers, relator CVs/degrees, SGC procedures, and audit evidence. |
| **QR & Diplomas / PDFs** | `qrcode` + React-PDF (`@react-pdf/renderer`) or Playwright HTML-to-PDF | Instant branded course diplomas (bulk ZIP), *Informe de Auditoría Interna*, and *Acta de Revisión por la Dirección*. |
| **Charts & Analytics** | Recharts (or Tremor) | Live NCh 2728 Quality Objectives / KPI trends by month, course, modality, and relator. |
| **Billing (Chile)** | Flow.cl / Mercado Pago Subscriptions | Native UF-indexed CLP recurring billing (Base 1.5 UF / Pro 3.0 UF). |
| **Background Jobs** | Supabase Cron / Trigger.dev / Inngest | Expiry alerts (relator evaluations, supplier reviews, 30–60 day CAPA efficacy verification reminders, audit countdown). |

> **V1 Simplicity Advantage:** No fragile OCR/AI pipeline is needed for V1. Every core value prop—course dossiers, QR surveys that unlock diplomas, relator self-upload, CAPA efficacy loops, and *Modo Auditoría*—is 100% deterministic.

---

## 2. Core Data Model (Phase 0 Contract)

All agents code against these canonical tables (enforcing `organization_id` RLS + append-only `audit_events` timestamps):

- `organizations`: `id`, `rut`, `legal_name`, `brand_name`, `logo_url`, `director_name`, `director_signature_url`, `modalities` (`presencial` | `sincronico` | `elearning`[]), `certifying_body`, `next_audit_date`, `plan_tier`, `created_at`
- `memberships`: `id`, `user_id`, `organization_id`, `role` (`owner` | `quality_coordinator` | `admin` | `consultant`)
- `courses` *(Catalog)*: `id`, `organization_id`, `sence_code`, `title`, `modality`, `hours`, `syllabus_storage_path`, `objectives`, `evaluation_method`, `active`
- `course_runs` *(Carpeta del Curso — Clause 8)*: `id`, `organization_id`, `course_id`, `client_company`, `otic_name`, `start_date`, `end_date`, `relator_id`, `attendance_storage_path`, `grades_storage_path`, `survey_token`, `unlock_diploma_on_survey`, `status` (`planned` | `running` | `closed`)
- `participants`: `id`, `course_run_id`, `full_name`, `rut`, `email`, `whatsapp_phone`, `final_grade`, `attendance_pct`, `passed`, `diploma_code`, `survey_completed_at`
- `relators` *(Clause 7)*: `id`, `organization_id`, `full_name`, `rut`, `email`, `whatsapp_phone`, `specialties`, `upload_token`, `cv_path`, `degrees_path`, `contract_path`, `reuf_path`, `last_evaluated_at`, `status`
- `suppliers` *(Clause 7)*: `id`, `organization_id`, `name`, `rut`, `category`, `selection_criteria`, `last_evaluated_at`, `last_score`, `next_review_date`
- `sgc_documents` *(Lista Maestra — Clauses 5, 6, 7)*: `id`, `organization_id`, `code`, `clause_ref`, `title`, `version`, `status` (`draft` | `approved` | `obsolete`), `content_md_or_path`, `approved_by`, `approved_at`
- `quality_objectives` *(Clauses 6 & 9)*: `id`, `organization_id`, `metric_key`, `title`, `target_value`, `operator` (`gte` | `lte`), `period_year`
- `survey_responses` *(Clause 9)*: `id`, `course_run_id`, `participant_id`, `respondent_type` (`participant` | `corporate_client`), `scores_json`, `overall_score`, `comment`, `submitted_at`
- `non_conformities` *(CAPA & Reclamos — Clause 10)*: `id`, `organization_id`, `origin` (`complaint` | `low_survey` | `internal_audit` | `operation`), `course_run_id`, `description`, `root_cause_5_whys`, `action_plan_json`, `owner_name`, `due_date`, `efficacy_check_due_at`, `efficacy_verified_at`, `efficacy_result`, `status` (`open` | `in_progress` | `pending_efficacy` | `closed`)
- `internal_audits` & `management_reviews` *(Clause 9.2 & 9.3)*: structured clause findings, annual aggregated snapshot JSON, approval date, exported PDF path.
- `audit_rooms` *(Modo Auditoría)*: `id`, `organization_id`, `share_token`, `pin_hash`, `cycle_year`, `expires_at`, `created_at`
- `audit_events`: immutable timestamped log (`organization_id`, `actor`, `entity_type`, `entity_id`, `action`, `created_at`) proving continuous chronological activity.

---

## 3. Phased Multi-Agent Build Plan

### Phase 0 — Project Foundation, Schema & NCh 2728 Seed *(Lead / Setup Agent)*
**Deliverables:**
- Next.js + TypeScript + Tailwind/shadcn + Supabase project scaffold with `.env.example`.
- SQL migrations + multi-tenant RLS policies (`organization_id`, including consultant multi-org access) + private storage buckets.
- Seed data module (`src/lib/nch2728/`): official **NCh 2728:2015 clause map (Clauses 4–10)**, Chilean RUT formatter/validator, UF/CLP helpers, and modality-aware starter SGC document templates (*Presencial / Sincrónico / E-learning*).
- **Done when:** Migrations and RLS tests pass cleanly and `tsc --noEmit` passes with `strict: true`.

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
