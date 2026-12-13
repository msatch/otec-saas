# 05 — Module 5: CAPA 4-Step Loop, Internal Audit, *Revisión por la Dirección* & *Modo Auditoría* (Clauses 4–10)

> **Routes (Frontend):** `/app/mejora`, `/app/auditoria`, `/sala-auditoria/:token` (public)  
> **NCh 2728:2015 Clauses:** 4–10 (9.2 Auditoría Interna, 9.3 Revisión por la Dirección, 10 Mejora / CAPA)

---

## 1. Domain Behavior

### 1.1 Guided 4-Step CAPA Workflow (`/api/v1/capa`)
Strict state machine for `non_conformities`:
1. **`open` (*Hallazgo*):** Created with `origin` (`complaint` | `survey` | `internal_audit` | `external_audit` | `other`), `clause` (4–10), `description`, optional `course_run_id`, `due_on`.
2. **`in_progress` (*Causa Raíz y Plan de Acción*):** Requires `root_cause_5_whys` (array of 1–5 strings) and `action_plan_json` (array of `{ action, owner, due_date, evidence_key?, completed }`), plus `owner_name`.
3. **`pending_efficacy` (*Esperando Verificación de Eficacia*):** Transitioned when actions are implemented; requires `efficacy_check_due_at` scheduled **30 to 60 days** in the future (`today + 30d <= efficacy_check_due_at <= today + 60d`).
4. **`closed` (*Verificación de Eficacia Completada*):** Records `efficacy_result` (non-empty), sets `efficacy_verified_at = now()`, `resolved_at = now()`, appends immutable `audit_event` (`action = "capa_efficacy_verified"`, `clause = 10`), and invalidates readiness cache.

### 1.2 Guided Internal Audit (`/api/v1/internal-audits`)
- Pre-loaded with the canonical NCh 2728:2015 clause checklist (Clauses 4 through 10).
- Each finding in `findings` JSONB has: `{ "id", "clause": 4..10, "requirement", "status": "conforme" | "nc_menor" | "nc_mayor" | "oportunidad_mejora", "notes", "evidence_ref?", "promoted_capa_id?" }`.
- **1-Click Promote to CAPA (`POST /api/v1/internal-audits/{id}/findings/{finding_id}/promote-capa`):** Creates a `non_conformities` record (`origin = 'internal_audit'`, `clause = finding.clause`, `description = finding.notes`), links `promoted_capa_id`, and appends `audit_event`.
- Printable *Informe de Auditoría Interna* view/export.

### 1.3 1-Click Annual *Revisión por la Dirección* (`/api/v1/management-reviews`)
- `POST /api/v1/management-reviews/generate` (body: `{ "year": 2026 }`):
  - Auto-aggregates a live `inputs` JSONB snapshot for `year`: total `course_runs` (closed/total), total `participants`, all 5 KPIs, survey averages, complaint count & SLA %, CAPA breakdown by status, relator average & compliance %, and internal audit summary.
  - Upserts `management_reviews` for `(organization_id, year)`.
- `PUT /api/v1/management-reviews/{id}`: Director edits `held_on` and `decisions` (`[{ "topic", "decision", "owner", "due_date" }]`). Forbidden (`409 CONFLICT`) once `approved_at IS NOT NULL`.
- `POST /api/v1/management-reviews/{id}/approve`: Requires `owner` or `admin`. Locks the record (`approved_by`, `approved_at = now()`), appends `audit_event` (`action = "management_review_approved"`, `clause = 9`), and invalidates readiness cache.

### 1.4 Deterministic Audit-Readiness Engine (`GET /api/v1/readiness`)
- Read the current year from the DynamoDB cache at `ORG#<org_id>#READINESS` / `CYCLE#<year>#v2` (TTL 300s), invalidated on any write to SGC, courses, relators, suppliers, surveys, CAPA, internal audits, or management reviews.
- Computes weighted score `0..=100` across Clauses 4–10:
  - **Cl. 4–6 (15 pts):** Onboarding completed (5), approved `POL-01` & `MTZ-01` (5), `quality_objectives` configured (5).
  - **Cl. 7 (20 pts):** % of active relators with `status = 'habilitado'` (12), % of critical suppliers with valid annual evaluation (8).
  - **Cl. 8 (25 pts):** Share of all executions starting in the selected year satisfying [the six checks](02-courses-diplomas.md). The gap links to `/cursos?year=YYYY&incomplete=true`. Historical and future cycles and annual exports compute readiness directly from PostgreSQL.
  - **Cl. 9 (20 pts):** Participant surveys collected (6), completed Internal Audit for current year (7), approved Management Review for current year (7).
  - **Cl. 10 (20 pts):** Zero overdue open CAPAs (12), zero overdue efficacy checks (8).
- Traffic light: `verde` (`>= 85`), `amarillo` (`60..=84`), `rojo` (`< 60`).
- Returns `days_until_audit` (from `organizations.next_audit_date`), per-clause status array, and clickable `gaps[]`: `{ "clause", "severity": "high"|"medium", "message", "action_route" }`.

### 1.5 Read-Only PIN-Protected **"Sala de Auditoría"**
The public Clause 8 tab distinguishes executions by date and client. *Revisar respaldos* shows all six checks and aggregate counts as of PIN entry. It does not open files, identify participants or link to internal actions. Reopening the room with the PIN loads fresh evidence. Changing the token resets the view. The client hides the room at expiry and rechecks metadata every minute while visible and on focus. Server access checks still apply to every metadata request and unlock.

- `POST /api/v1/audit-room`: Body `{ "auditor_label", "cycle_year", "expires_in_days": 14, "pin": "123456" }` (6-digit PIN).
  - Generates 256-bit random token, hashes PIN with Argon2id, stores metadata in `audit_rooms` + `TOKEN#<sha256>` in DynamoDB (`kind = "audit_room"`, `pin_hash`, `expires_at`).
  - Appends `audit_event` (`action = "audit_room_created"`, `clause = 9`).
  - Returns `{ "data": { "id", "share_url": "/sala-auditoria/<raw_token>", "expires_at" } }`.
- `GET /api/v1/audit-room` & `POST /api/v1/audit-room/{id}/revoke`: list and revoke rooms.
- **Public Zero-Login Access:**
  - `GET /api/public/audit-room/{token}`: returns `{ "data": { "otec_legal_name", "cycle_year", "auditor_label", "expires_at", "pin_required": true } }` (410 if expired/revoked).
  - `POST /api/public/audit-room/{token}/unlock`: Body `{ "pin": "123456" }`.
    - Rate-limited via DynamoDB (`RATELIMIT#audit_pin#<token_hash>`, max 5 attempts per 15 min → `429 RATE_LIMITED`).
    - Verifies Argon2id PIN (`403 INVALID_PIN` on mismatch).
    - Returns complete **read-only Clauses 4–10 Evidence Bundle**: organization summary, approved *Lista Maestra* (`sgc_documents`), `course_runs` containing nested `course_run`, `course`, optional `relator`, counts and a 6-item `checklist`, `relators` & `suppliers` status, `kpis` & survey summary, `non_conformities` (CAPAs), `internal_audits`, `management_reviews`, and chronological `audit_events` timeline from DynamoDB!

---

## 2. REST API Contracts

| Method & Path | Purpose |
|---|---|
| `GET /api/v1/capa` | List CAPAs (filter: `status`, `origin`, `clause`) |
| `POST /api/v1/capa` | Create CAPA (`open`) |
| `PUT /api/v1/capa/{id}` | Advance CAPA (`in_progress` / `pending_efficacy` with 30–60d check) |
| `POST /api/v1/capa/{id}/verify-efficacy` | Close CAPA with `efficacy_result` + `audit_event` |
| `GET /api/v1/internal-audits` | List internal audits |
| `POST /api/v1/internal-audits` | Create internal audit with pre-loaded NCh 2728 checklist |
| `PUT /api/v1/internal-audits/{id}` | Update findings / status |
| `POST /api/v1/internal-audits/{id}/findings/{finding_id}/promote-capa` | 1-click promote finding to CAPA |
| `GET /api/v1/management-reviews` | List management reviews |
| `POST /api/v1/management-reviews/generate` | 1-click auto-aggregate annual *Revisión por la Dirección* |
| `PUT /api/v1/management-reviews/{id}` | Update strategic decisions (while unlocked) |
| `POST /api/v1/management-reviews/{id}/approve` | Lock & sign *Acta* (`owner`/`admin`) + `audit_event` |
| `GET /api/v1/readiness` | Deterministic NCh 2728 readiness score + countdown + clickable gaps |
| `GET /api/v1/audit-room` | List created audit rooms |
| `POST /api/v1/audit-room` | Create PIN-protected *Sala de Auditoría* |
| `POST /api/v1/audit-room/{id}/revoke` | Revoke active audit room |
| `GET /api/public/audit-room/{token}` | Public audit room metadata |
| `POST /api/public/audit-room/{token}/unlock` | Verify PIN (rate-limited) → read-only Clauses 4–10 bundle |

---

## 3. Frontend MUI Screens & Acceptance Criteria

- **Screen `/app/mejora` (*Mejora Continua — CAPA, Auditoría Interna y Revisión por la Dirección*):**
  - 3 MUI Tabs: *No Conformidades y CAPA* (4-step stepper drawer with 5 Porqués + efficacy check), *Auditoría Interna* (Clauses 4–10 checklist + 1-click promote to CAPA + print report), *Revisión por la Dirección* (1-click generate + decisions editor + lock/print *Acta*).
- **Screen `/app/auditoria` (*Modo Auditoría*):**
  - Hero *Semáforo NCh 2728* score card + audit countdown + per-clause breakdown + clickable gap list.
  - *Sala de Auditoría* manager: create PIN-protected link, copy URL, revoke link.
- **Screen `/sala-auditoria/:token` (Public Read-Only):**
  - PIN entry gate → clean read-only Clauses 4–10 tabbed portal + chronological *Historial de Auditoría* timeline.
- **Acceptance Criteria:**
  1. CAPA cannot close without `efficacy_result`; transitioning to `pending_efficacy` enforces 30–60 day window.
  2. Readiness score updates deterministically when gaps are fixed and caches in DynamoDB.
  3. Wrong PINs on *Sala de Auditoría* hit `429 RATE_LIMITED` after 5 attempts; valid PIN returns full Clauses 4–10 evidence bundle without login.
