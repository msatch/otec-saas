# 00 — Shared SDD Contracts (OTEC Al Día · NCh 2728:2015)

> **Status:** Canonical V1 Contract  
> **Consumers:** `backend/` (Rust Lambdalith + Axum + SQLx + DynamoDB + S3), `frontend/` (React + TypeScript + Vite + Material UI)

---

## 1. JSON Envelopes, Pagination & Error Format

### 1.1 Success Envelopes
All `/api/v1/*` and `/api/public/*` JSON responses use a uniform envelope:

- **Single resource:**
  ```json
  { "data": { ... } }
  ```
- **List resource:**
  ```json
  {
    "data": [ ... ],
    "meta": {
      "total": 42,
      "limit": 50,
      "offset": 0
    }
  }
  ```
- **Action / Mutation with no entity body:** `200 OK` with `{ "data": { "ok": true } }` or `204 No Content`.

### 1.2 Error Envelope
All 4xx/5xx responses return:
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "El RUT ingresado no es válido (módulo 11).",
    "request_id": "01J...",
    "details": { "field": "rut" }
  }
}
```
Canonical `error.code` values:
- `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409)
- `VALIDATION_ERROR` (400 / 422), `RATE_LIMITED` (429), `TOKEN_EXPIRED` (410), `INVALID_PIN` (403)
- `INTERNAL_ERROR` (500)

### 1.3 Pagination & Filtering Conventions
- Query parameters: `limit` (default `50`, max `200`), `offset` (default `0`), `search` (optional case-insensitive substring), `status` (optional exact filter), `year` (optional `i16` cycle year).
- Dates: ISO 8601 `YYYY-MM-DD` for calendar dates (`NaiveDate`), RFC 3339 UTC `YYYY-MM-DDTHH:MM:SSZ` for timestamps (`DateTime<Utc>`).
- Identifiers: UUID v4 strings everywhere.

---

## 2. Authentication, Multi-Tenant Headers & RBAC Matrix

### 2.1 Headers
- **Production / Staging:**
  - `Authorization: Bearer <JWT>` (validated against SSM `auth/jwt-issuer` and `auth/jwt-audience`).
  - `X-Organization-Id: <uuid>` (required when user has multiple memberships, e.g., `consultant`; optional if user has exactly one membership).
- **Local Dev (`CONFIG_SOURCE=env` / `ALLOW_DEV_AUTH=true`):**
  - `X-Dev-User-Id: <uuid>`
  - `X-Dev-Email: <email>`
  - `X-Dev-Role: owner | quality_coordinator | admin | consultant`
  - `X-Organization-Id: <uuid>`
- **Public Zero-Login Routes (`/api/public/*`):** No `Authorization` header required; tenant scope is resolved strictly from the hashed token in DynamoDB (`TOKEN#<sha256>`) or `organizations.slug` (for *Buzón de Reclamos*).

### 2.2 PostgreSQL RLS Enforcement
Every authenticated or token-scoped DB transaction executes:
```sql
SELECT set_config('app.current_organization_id', $1::text, true);
```
Repositories MUST also pass `organization_id: Uuid` explicitly in `WHERE` clauses (defense in depth).

### 2.3 RBAC Matrix
| Capability | `owner` | `admin` | `quality_coordinator` | `consultant` |
|---|:---:|:---:|:---:|:---:|
| Read all modules & readiness | ✅ | ✅ | ✅ | ✅ (linked OTECs only) |
| Edit org profile / branding / onboarding | ✅ | ✅ | ❌ | ❌ |
| Manage SGC *Lista Maestra* (draft/approve/version) | ✅ | ✅ | ✅ | ✅ |
| Manage Courses, *Carpeta del Curso*, Diplomas | ✅ | ✅ | ✅ | ❌ (read-only) |
| Manage Relators, Magic Links & Suppliers | ✅ | ✅ | ✅ | ✅ (evaluations only) |
| Manage Quality Objectives & KPIs | ✅ | ✅ | ✅ | ✅ |
| Manage CAPA & Internal Audits | ✅ | ✅ | ✅ | ✅ |
| Approve & Lock *Revisión por la Dirección* | ✅ | ✅ | ❌ | ❌ |
| Create / Revoke *Sala de Auditoría* | ✅ | ✅ | ✅ | ✅ |

---

## 3. Exact Schema Delta (`backend/migrations/0003_core_modules_extensions.sql`)

Compared against `backend/migrations/0001_initial_schema.sql`, the following additive columns, tables, and constraints MUST be added in `0003_core_modules_extensions.sql` (with RLS enabled & forced on any new tenant table):

### 3.1 `organizations` (add onboarding & branding fields)
- `brand_name text`
- `logo_key text`
- `director_name text`
- `director_signature_key text`
- `modalities text[] NOT NULL DEFAULT '{}'` (elements in `'presencial' | 'sincronico' | 'elearning'`)
- `team_size text` (e.g. `'1-5' | '6-15' | '16-50' | '50+'`)
- `uses_franquicia_tributaria boolean NOT NULL DEFAULT true`
- `certifying_body text`
- `next_audit_date date`
- `onboarding_completed_at timestamptz`

### 3.2 `courses` (add catalog details)
- `syllabus_key text`
- `objectives text`
- `evaluation_method text`
- `active boolean NOT NULL DEFAULT true`

### 3.3 `course_runs` (add client/OTIC, evidence keys, survey unlock)
- `client_company text`
- `otic_name text`
- `attendance_key text`
- `grades_key text`
- `unlock_diploma_on_survey boolean NOT NULL DEFAULT true`
- `survey_token_hash text` (SHA-256 of active participant survey token, for idempotent regeneration/lookup)
- `client_survey_token_hash text` (SHA-256 of active corporate client survey token)

### 3.4 `participants` (add contact, grade, pass/fail, survey completion)
- `whatsapp_phone text`
- `final_grade numeric(3,1) CHECK (final_grade BETWEEN 1.0 AND 7.0)`
- `passed boolean`
- `survey_completed_at timestamptz`
- Index: `CREATE INDEX participants_diploma_code_idx ON participants (diploma_code) WHERE diploma_code IS NOT NULL;`

### 3.5 `relators` (add dossier keys, specialties, evaluation timestamp, canonical status)
- `whatsapp_phone text`
- `specialties text[] NOT NULL DEFAULT '{}'`
- `cv_key text`
- `degrees_key text`
- `contract_key text`
- `reuf_key text`
- `last_evaluated_at timestamptz`
- Update `status` CHECK to allow `'habilitado' | 'docs_pendientes' | 'evaluacion_vencida'` (keeping backward compatibility or migrating default `'pending'` -> `'docs_pendientes'`).

### 3.6 `suppliers` (add category, selection criteria, evaluation fields)
- `category text`
- `selection_criteria text`
- `last_evaluated_at timestamptz`
- `last_score numeric(4,2)`

### 3.7 New Table: `evaluations` (Clause 7 & 9 — Relator & Supplier Annual Evaluations)
```sql
CREATE TABLE evaluations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    subject_type text NOT NULL CHECK (subject_type IN ('relator', 'supplier')),
    subject_id uuid NOT NULL,
    period_year smallint NOT NULL CHECK (period_year BETWEEN 2000 AND 2200),
    survey_avg numeric(4,2),
    coordinator_score numeric(4,2) NOT NULL CHECK (coordinator_score BETWEEN 1.0 AND 5.0),
    form_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    notes text,
    evaluated_by uuid,
    evaluated_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX evaluations_org_subject_idx ON evaluations (organization_id, subject_type, subject_id);
```
*(Apply `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, and `tenant_isolation` policy.)*

### 3.8 `sgc_documents` (add Markdown content & approver)
- `content_md text`
- `approved_by uuid`

### 3.9 `quality_objectives` (add `metric_key` & `operator`)
- `metric_key text` (e.g. `participant_satisfaction`, `client_satisfaction`, `folder_completeness`, `complaint_sla`, `relator_avg_score`)
- `operator text NOT NULL DEFAULT 'gte' CHECK (operator IN ('gte', 'lte'))`
- Unique constraint: `UNIQUE (organization_id, metric_key, year)` (partial where `metric_key IS NOT NULL`).

### 3.10 `survey_responses` (add respondent type, participant link, detailed scores)
- `participant_id uuid REFERENCES participants(id) ON DELETE SET NULL`
- `respondent_type text NOT NULL DEFAULT 'participant' CHECK (respondent_type IN ('participant', 'corporate_client'))`
- `scores_json jsonb NOT NULL DEFAULT '{}'::jsonb` (keys: `instructor_mastery`, `content_relevance`, `materials_platform`, `logistics` for participant; `overall_quality`, `coordination` for corporate_client)

### 3.11 `non_conformities` (add CAPA 4-step structured fields & complaint metadata)
- `course_run_id uuid REFERENCES course_runs(id) ON DELETE SET NULL`
- `root_cause_5_whys jsonb NOT NULL DEFAULT '[]'::jsonb`
- `action_plan_json jsonb NOT NULL DEFAULT '[]'::jsonb`
- `owner_name text`
- `efficacy_check_due_at date`
- `efficacy_result text`
- `complainant_contact text` (populated when `origin = 'complaint'` from public *Buzón*)
- `resolved_at timestamptz`
- Update `status` CHECK to include `'pending_efficacy'` alongside `'open' | 'in_progress' | 'pending_efficacy' | 'closed'` (keeping `'implemented'`, `'verified'` if needed for compatibility, though canonical V1 flow uses `open -> in_progress -> pending_efficacy -> closed`).

### 3.12 `management_reviews` (add approval/signature & report key)
- `approved_by uuid`
- `approved_at timestamptz`
- `report_key text`

### 3.13 `audit_rooms` (add cycle year & PIN hash)
- `cycle_year smallint NOT NULL DEFAULT EXTRACT(YEAR FROM now())::smallint`
- `pin_hash text NOT NULL` (Argon2id hash of 6-digit PIN)

---

## 4. Canonical DynamoDB Single-Table Formats (`otec-aldia-${stage}-core`)

| Pattern | `PK` | `SK` | `GSI1PK` / `GSI1SK` | Attributes | TTL (`expires_at`) |
|---|---|---|---|---|---|
| **Audit Event** (immutable) | `ORG#<org_id>#AUDIT` | `TS#<iso8601_utc>#<ulid>` | `ORG#<org_id>#CLAUSE#<clause>` / `TS#<iso8601_utc>#<ulid>` | `org_id`, `actor`, `entity_type`, `entity_id`, `action`, `clause` (4–10), `payload` (JSON), `created_at` | None (retained ≥3 yrs) |
| **Magic Token** | `TOKEN#<sha256_hex>` | `META` | — | `kind` (`relator_upload` \| `qr_survey` \| `client_survey` \| `audit_room` \| `diploma_verify`), `org_id`, `subject_id`, `pin_hash?`, `expires_at` | Epoch secs |
| **Readiness Cache** | `ORG#<org_id>#READINESS` | `CYCLE#<year>#v2` | — | `score` (0–100), `traffic_light` (`verde` \| `amarillo` \| `rojo`), `clauses_json`, `gaps_json`, `computed_at` | Epoch secs (+300s) |
| **Rate Limit** | `RATELIMIT#<scope>#<key>` | `WIN#<epoch_minute>` | — | `count` (N), `expires_at` | Epoch secs (+300s) |

> **Audit Trail Rule:** Audit events are written with `ConditionExpression: attribute_not_exists(PK)` and server-side UTC timestamps only. Never update or delete.

---

## 5. Canonical S3 Key Templates (`otec-aldia-${stage}-evidence`)

All keys MUST match `orgs/{organization_id}/{module}/{entity_id}/{filename}` (sanitized filename, no `..`, max 128 chars). Presigned PUT/GET URLs expire in **300 seconds** (5 minutes).

| Module | S3 Key Template | NCh 2728 Clause |
|---|---|---|
| Branding | `orgs/{org_id}/branding/{org_id}/logo.{ext}` | 4 |
| Director Signature | `orgs/{org_id}/branding/{org_id}/director-signature.{ext}` | 4, 8 |
| SGC Document | `orgs/{org_id}/sgc/{doc_id}/v{version}-{filename}` | 4–7 |
| Course Syllabus | `orgs/{org_id}/courses/{course_id}/syllabus-{filename}` | 8 |
| Course Attendance (LCE/SIRA) | `orgs/{org_id}/course-runs/{run_id}/attendance-{filename}` | 8 |
| Course Grades | `orgs/{org_id}/course-runs/{run_id}/grades-{filename}` | 8 |
| Relator Dossier | `orgs/{org_id}/relators/{relator_id}/{doc_type}-{filename}` (`cv`\|`degrees`\|`contract`\|`reuf`) | 7 |
| CAPA Evidence | `orgs/{org_id}/improvement/{nc_id}/{filename}` | 10 |
| Internal Audit Report | `orgs/{org_id}/audits/{audit_id}/informe-auditoria.pdf` | 9.2 |
| Management Review Acta | `orgs/{org_id}/audits/{review_id}/acta-revision-direccion.pdf` | 9.3 |

Shared presign endpoint for authenticated users:
- `POST /api/v1/evidence/presign` → `{ "module": "course-runs", "entity_id": "<uuid>", "filename": "asistencia-lce.pdf", "content_type": "application/pdf", "operation": "put" | "get" }` → `{ "data": { "url": "https://...", "key": "orgs/...", "expires_in_seconds": 300 } }`.

---

## 6. Explicit V1 Non-Goals

Do **NOT** implement in V1:
1. SIRA / SIGECA biometric attendance replacement or government scraping (OTECs upload exported LCE/SIRA PDFs).
2. Full LMS / video hosting / Moodle replacement.
3. SII electronic invoicing, accounting, or OTIC billing.
4. Legal OTEC incorporation workflows.
