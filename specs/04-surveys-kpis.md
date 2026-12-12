# 04 — Module 4: QR/WhatsApp Surveys, *Buzón de Reclamos* & Live Quality KPIs (Clauses 6 & 9)

> **Routes (Frontend):** `/encuesta/:token` (public), `/reclamos/:orgSlug` (public), `/app/encuestas`, `/app/indicadores`  
> **NCh 2728:2015 Clauses:** 6.2 (Objetivos de Calidad), 9.1 (Seguimiento, Medición, Análisis y Evaluación)

---

## 1. Domain Behavior

### 1.1 Course QR Code & WhatsApp Share Links
- Every `course_run` has two zero-login survey links:
  - **Participant survey:** `/encuesta/{raw_token}` (`kind = "qr_survey"`) + WhatsApp deep link `https://wa.me/?text=...` + printable QR code (rendered client-side or SVG).
  - **Corporate Client (*Empresa Mandante*) survey:** `/encuesta/{raw_client_token}` (`kind = "client_survey"`).
- `POST /api/v1/course-runs/{id}/survey-links` generates/rotates active tokens and returns both URLs.

### 1.2 Public Zero-Login Survey Flow & Diploma Unlock
- `GET /api/public/surveys/{token}`:
  - Resolves `TOKEN#<sha256>` in DynamoDB (`qr_survey` or `client_survey`).
  - Returns OTEC name, course title, dates, relator name, `respondent_type`, `unlock_diploma_on_survey` flag, and structured 1–5 questions:
    - For `participant`: `instructor_mastery`, `content_relevance`, `materials_platform`, `logistics` + optional `comment` + optional `participant_rut` or `participant_email` (for diploma unlock).
    - For `corporate_client`: `overall_quality`, `coordination` + optional `comment`.
- `POST /api/public/surveys/{token}`:
  - Rate-limited via DynamoDB (`RATELIMIT#survey#<ip_or_token>`).
  - Validates all required scores are integers `1..=5`.
  - Computes `overall_score` (rounded average `1..=5`) and `relator_score = scores.instructor_mastery` (for participants).
  - Inserts into `survey_responses` and appends `audit_event` (`action = "survey_submitted"`, `clause = 9`).
  - **Diploma Unlock:** If `respondent_type == 'participant'` and `participant_rut` (normalized) or `participant_email` matches a participant in `course_run_id`:
    - Sets `participants.survey_completed_at = now()`.
    - If `course_run.unlock_diploma_on_survey == true` and participant is eligible (`passed != false`), ensures `diploma_code` is generated and returns `{ "unlocked_diploma_code": "OTEC-...", "verify_url": "/verificar/OTEC-..." }` in the response!

### 1.3 Public *Buzón de Reclamos y Sugerencias*
- `GET /api/public/complaints/{org_slug}`: returns `{ "data": { "slug", "legal_name", "brand_name" } }` (404 if unknown).
- `POST /api/public/complaints/{org_slug}`:
  - Rate-limited via DynamoDB (`RATELIMIT#complaint#<ip>`, max 5/min).
  - Body: `{ "kind": "reclamo" | "sugerencia" | "felicitacion", "description": "...", "contact": "email o teléfono", "course_run_id?": "uuid" }`.
  - Logs directly into `non_conformities` with `origin = 'complaint'`, `clause = 10`, `status = 'open'`, `due_on = today + 15 days` (default SLA), `complainant_contact = contact`.
  - Appends immutable `audit_event` (`action = "complaint_received"`, `clause = 10`) and invalidates readiness cache.
  - Returns `{ "data": { "ticket_id": "uuid", "received_at": "...", "sla_due_on": "YYYY-MM-DD" } }`.

### 1.4 Live Quality Objectives & 5 Canonical Chilean OTEC KPIs
`GET /api/v1/kpis/summary?year=2026` computes live values from PostgreSQL:
1. `participant_satisfaction` — Avg participant `overall_score` converted to `%` (`(avg / 5.0) * 100`), default target `>= 85%`.
2. `client_satisfaction` — Avg `corporate_client` `overall_score` in `%`, default target `>= 85%`.
3. `folder_completeness` — `%` of closed `course_runs` in `year` with all 6 Clause 8 checklist items complete, default target `>= 100%`.
4. `complaint_sla` — `%` of `origin = 'complaint'` non-conformities resolved on or before `due_on`, default target `>= 95%`.
5. `relator_avg_score` — Avg `relator_score` across all participant surveys in `%`, default target `>= 85%`.

Also returns:
- `monthly_trend`: array of `{ month, participant_pct, response_count }`.
- `by_modality`: array of `{ modality, participant_pct, run_count }`.
- `low_score_alerts`: list of `course_runs` where participant satisfaction `< 75%` (and no linked CAPA exists yet), enabling the 1-click **"Abrir No Conformidad"** button.

---

## 2. REST API Contracts

| Method & Path | Purpose |
|---|---|
| `POST /api/v1/course-runs/{id}/survey-links` | Generate/rotate participant & client survey links |
| `GET /api/public/surveys/{token}` | Public survey metadata & questions |
| `POST /api/public/surveys/{token}` | Public submit survey (returns `unlocked_diploma_code` if applicable) |
| `GET /api/public/complaints/{org_slug}` | Public OTEC info for *Buzón de Reclamos* |
| `POST /api/public/complaints/{org_slug}` | Public submit complaint → creates `non_conformities` (`origin = 'complaint'`) |
| `GET /api/v1/kpis/summary` | Live 5 canonical KPIs + monthly/modality breakdown + `<75%` alerts |
| `GET /api/v1/quality-objectives` | List editable `quality_objectives` for `year` |
| `PUT /api/v1/quality-objectives/{id}` | Update `target_value`, `name`, or `operator` |

---

## 3. Frontend MUI Screens & Acceptance Criteria

- **Screen `/encuesta/:token` (Public Mobile-First):** 5-star MUI `Rating` controls for each dimension, optional RUT input for diploma unlock, comment box. On submit, if `unlocked_diploma_code` is returned, displays a prominent **"Descargar / Verificar Diploma"** button.
- **Screen `/reclamos/:orgSlug` (Public):** Clean *Buzón de Reclamos y Sugerencias* form returning a confirmation ticket ID and SLA date.
- **Screen `/app/indicadores` (*Indicadores y Objetivos de Calidad*):**
  - 5 KPI cards comparing live value vs editable target (`Meta >= 85%`), with green/amber/red status chips.
  - Monthly trend & modality bar/line chart (Recharts or MUI X Charts).
  - **Alertas de Baja Satisfacción (<75%)** section with 1-click **"Abrir No Conformidad"** button (prefills Module 5 CAPA modal with `origin = 'survey'` and `course_run_id`).
- **Acceptance Criteria:**
  1. Submitting a participant survey with matching RUT unlocks `diploma_code` when `unlock_diploma_on_survey = true`.
  2. Submitting a public complaint creates an `open` non-conformity with SLA due date and writes an `audit_event`.
  3. Courses scoring `< 75%` appear in `low_score_alerts` with a 1-click CAPA trigger.
