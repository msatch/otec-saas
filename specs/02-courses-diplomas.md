# 02 — Module 2: Course Catalog, *Carpeta del Curso* & 1-Click Diplomas (Clause 8)

> **Routes (Frontend):** `/app/cursos`, `/app/cursos/:runId`, `/verificar/:diplomaCode` (public)  
> **NCh 2728:2015 Clause:** 8 (Operación)

---

## 1. Domain Behavior

### 1.1 Course Catalog (*Catálogo de Cursos*)
Reusable master templates with `name`, optional `sence_code` (*Código SENCE*), `modality` (`presencial` | `sincronico` | `elearning`), `duration_hours` (> 0), optional `syllabus_key` (S3), `objectives`, `evaluation_method`, and `active` boolean.

### 1.2 Course Execution (*Carpeta del Curso*)
- Created from a `course_id`, with `relator_id` (optional), `client_company`, `otic_name`, `starts_on`, `ends_on`, `unlock_diploma_on_survey` (default `true`).
- **Relator Competency Guardrail:** When assigning or viewing a `relator_id` whose `status != 'habilitado'`, the API MUST include a non-blocking warning object:
  ```json
  "relator_warning": {
    "code": "RELATOR_NOT_HABILITADO",
    "status": "docs_pendientes",
    "message": "El relator asignado tiene documentos pendientes o evaluación vencida (Cláusula 7)."
  }
  ```
- **Auto-generated Survey Tokens:** On `course_run` creation, the backend generates:
  1. A 256-bit random `participant_survey_token` → stores `TOKEN#<sha256>` in DynamoDB (`kind = "qr_survey"`, `subject_id = run_id`, TTL = 180 days) and saves `survey_token_hash` on `course_runs`.
  2. A 256-bit random `client_survey_token` → stores `TOKEN#<sha256>` in DynamoDB (`kind = "client_survey"`, `subject_id = run_id`, TTL = 180 days) and saves `client_survey_token_hash` on `course_runs`.
  *(If the raw token is needed again, a `POST /api/v1/course-runs/{id}/survey-links` endpoint rotates/regenerates fresh links cleanly.)*

### 1.3 Bulk Participant Import & Chilean RUT Validation
- Accepts CSV/paste rows (`full_name`, `rut`, `email?`, `whatsapp_phone?`).
- **Strict Modulo-11 RUT Validation:** Normalizes to canonical format `12.345.678-K` (uppercase `K`), rejects invalid check digits with per-row error details (`{ "row": 3, "rut": "12345678-0", "error": "RUT inválido" }`).
- Deduplicates within the same `course_run_id` by normalized `rut` (upsert or skip with count).

### 1.4 Live 6-Item Clause 8 Completion Checklist
Computed deterministically from `course_runs` + `courses` + `relators` + `participants` + `survey_responses`:
1. `syllabus_linked`: `course.syllabus_key IS NOT NULL` (*Diseño instruccional vinculado*)
2. `relator_habilitado`: `relator_id IS NOT NULL AND relator.status == 'habilitado'` (*Relator asignado con carpeta vigente*)
3. `attendance_attached`: `course_run.attendance_key IS NOT NULL` (*Respaldo de asistencia adjunto — LCE/SIRA o lista firmada*)
4. `grades_recorded`: `course_run.grades_key IS NOT NULL OR EXISTS (participants WHERE final_grade IS NOT NULL)` (*Registro de evaluaciones y notas finales*)
5. `surveys_collected`: `COUNT(survey_responses WHERE respondent_type = 'participant') > 0` (*Encuestas de satisfacción recolectadas*)
6. `diplomas_issued`: `EXISTS (participants WHERE passed = true AND diploma_code IS NOT NULL)` (*Diplomas / certificados emitidos*)

The run list, readiness, audit room and closed-course KPI share these six rules. The KPI considers only closed executions. Readiness includes every execution starting in the cycle. A diploma issued through inferred eligibility counts toward `diploma_count`. Only a code attached to an explicitly approved participant satisfies the diploma check. Issuing a diploma never changes a participant’s recorded outcome.

Use `GET /api/v1/course-runs?year=2026&incomplete=true` for a Clause 8 gap. The pending filter requires a four-digit start year. False or omitted includes both complete and incomplete folders. Each list row contains its checklist. Within the selected year, status and search, `meta.cycle_total` counts all runs and `meta.complete` counts complete folders. `meta.total` counts matches after applying the pending filter and before limit and offset.

When creating a run, resolve the course and any assigned Relator in the current OTEC. A foreign course at creation or a foreign Relator at creation or update returns 404 without writing changes. In a pending folder, writers can use *Revisar Relator* to choose a habilitado from the active OTEC. Refresh the server checklist on save. Keep pending-document warnings for existing assignments.

Follow a gap to the filtered list and retain the query on the return trip. Open pending checks beside the relevant upload, survey or review action. For incomplete evidence the coordinator can review or confirm closure. Closure records the existing event independently of checklist progress. Consultants may inspect the folder without changing it.

### 1.5 1-Click Branded Diploma Issuance & Public Verification
- `POST /api/v1/course-runs/{id}/diplomas`:
  - Finds all participants in the run where `passed = true` (or `attendance_pct >= 75.0 AND (final_grade IS NULL OR final_grade >= 4.0)` if `passed` is unset).
  - For each eligible participant without a `diploma_code`, generates a deterministic/unique human-readable verification code `OTEC-{YEAR}-{8_UPPER_ALNUM}` (e.g. `OTEC-2026-A7K9M2P4`), saves it to `participants.diploma_code`, and writes `TOKEN#<sha256(diploma_code)>` (`kind = "diploma_verify"`, `org_id`, `subject_id = participant_id`, no TTL).
  - Appends `audit_event` (`action = "diplomas_issued"`, `clause = 8`, payload `{ "count": N }`).
  - Returns printable/downloadable branded diploma payload array (OTEC `legal_name`, `brand_name`, `rut`, `logo_url`, `director_name`, `director_signature_url`, `course_name`, `sence_code`, `duration_hours`, `starts_on`, `ends_on`, `participant_name`, `participant_rut`, `diploma_code`, `verify_url`).
- **Public Verification (`GET /api/public/verify/{diploma_code}`):**
  - Zero-login lookup by `diploma_code` (via DynamoDB `TOKEN#<sha256>` -> org + participant).
  - Returns `{ "data": { "valid": true, "diploma_code", "participant_name", "participant_rut_masked", "course_name", "sence_code", "duration_hours", "starts_on", "ends_on", "otec_legal_name", "otec_rut", "issued_at" } }` or `404 NOT_FOUND`.

---

## 2. REST API Contracts

| Method & Path | Purpose |
|---|---|
| `GET /api/v1/courses` | List catalog courses (filter: `active`, `modality`, `search`) |
| `POST /api/v1/courses` | Create catalog course |
| `PUT /api/v1/courses/{id}` | Update catalog course |
| `GET /api/v1/course-runs` | List runs with checklists. Filter by `status`, `search`, `year` and `incomplete` before pagination. |
| `POST /api/v1/course-runs` | Create course run (returns run + `relator_warning?` + initial survey URLs) |
| `GET /api/v1/course-runs/{id}` | Get full *Carpeta del Curso* (run, course, relator + warning, 6-item `checklist`, participant counts, `diploma_count`) |
| `PUT /api/v1/course-runs/{id}` | Update run metadata, `relator_id`, `attendance_key`, `grades_key`, `unlock_diploma_on_survey`, `status` |
| `POST /api/v1/course-runs/{id}/close` | Close run (`status = 'closed'`, `closed_at = now()`, appends `audit_event`, invalidates readiness cache) |
| `GET /api/v1/course-runs/{id}/participants` | List participants of run |
| `POST /api/v1/course-runs/{id}/participants/bulk` | Bulk import participants with modulo-11 RUT validation |
| `PUT /api/v1/course-runs/{id}/participants/{participant_id}` | Update `final_grade`, `attendance_pct`, `passed` |
| `POST /api/v1/course-runs/{id}/diplomas` | Issue/fetch branded diplomas for all passing participants |
| `GET /api/public/verify/{diploma_code}` | Public zero-login diploma authenticity check |

---

## 3. Frontend MUI Screens & Acceptance Criteria

- **Screen `/app/cursos`:** Two MUI Tabs: *Ejecuciones (Carpetas de Curso)* and *Catálogo de Cursos*. Shows SENCE code, modality chip, dates, relator badge (with amber warning icon if not `Habilitado`), and `X/6` Clause 8 checklist progress bar.
- **Screen `/app/cursos/:runId` (*Carpeta del Curso*):**
  - Top 6-item Clause 8 checklist card with live green/amber indicators.
  - Relator guardrail `Alert` banner if assigned relator is not `Habilitado`.
  - Participants table + **"Importar CSV / Pegar Nómina"** modal (with inline RUT validation errors) + inline grade/attendance/passed editing.
  - Evidence upload buttons for *Respaldo de Asistencia (LCE/SIRA)* and *Planilla de Notas*.
  - **"Emitir Diplomas (1-Clic)"** button opening a clean print/PDF-ready diploma preview modal with OTEC logo, director signature, and verification QR/code.
- **Screen `/verificar/:diplomaCode` (Public):** Clean verification card confirming diploma authenticity, OTEC name/RUT, course, hours, and dates.
- **Acceptance Criteria:**
  1. Invalid Chilean RUTs are rejected in bulk import with row-level feedback.
  2. Assigning a `docs_pendientes` relator displays the guardrail warning.
  3. Issuing diplomas generates unique `OTEC-YYYY-...` codes verifiable via `GET /api/public/verify/{code}` without login.
