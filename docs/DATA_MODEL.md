# Modelo de Datos — OTEC Al Día

Three stores: **PostgreSQL** (relational system of record), **DynamoDB** (append-only audit trail, tokens, cache, rate limits), **S3** (evidence files). Every record maps to an NCh 2728:2015 clause (4–10).

## 1. NCh 2728:2015 clause map

| Clause | Topic | Main records |
|---|---|---|
| 4 | Contexto de la organización | `organizations`, `sgc_documents` (alcance, partes interesadas) |
| 5 | Liderazgo | `sgc_documents` (política de calidad), `memberships` |
| 6 | Planificación | `quality_objectives`, risk matrix (`sgc_documents`) |
| 7 | Apoyo (relatores, proveedores, documentos) | `relators`, `suppliers`, `*_evaluations`, `sgc_documents` (Lista Maestra) |
| 8 | Operación | `courses`, `course_runs`, `participants`, `diplomas`, S3 `course_runs/` |
| 9 | Evaluación del desempeño | `survey_responses`, `complaints`, `internal_audits`, `management_reviews` |
| 10 | Mejora | `non_conformities`, `corrective_actions` |

Seed table `nch_clauses(code, title, parent)` is populated by migration.

## 2. PostgreSQL schema (16)

Conventions: `uuid` PKs (`gen_random_uuid()`), `timestamptz` UTC, `organization_id uuid NOT NULL` on every tenant table, `created_at`/`updated_at`. Migrations via `sqlx migrate` in `backend/migrations/`.

```sql
CREATE TYPE member_role AS ENUM ('owner','quality_coordinator','admin','consultant');
CREATE TYPE modality AS ENUM ('presencial','sincronico','elearning');

CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text UNIQUE NOT NULL,
  rut text UNIQUE NOT NULL, legal_name text NOT NULL, brand_name text,
  logo_key text, director_name text, director_signature_key text,
  modalities modality[] NOT NULL DEFAULT '{}',
  certifying_body text, next_audit_date date,
  plan_tier text NOT NULL DEFAULT 'trial',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idp_subject text UNIQUE NOT NULL, email text NOT NULL, full_name text);

CREATE TABLE memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  role member_role NOT NULL,
  UNIQUE (user_id, organization_id)
);

CREATE TABLE courses ( -- catalogo (Cl. 8)
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  sence_code text, title text NOT NULL, modality modality NOT NULL,
  hours int NOT NULL, syllabus_key text, objectives text,
  evaluation_method text, active boolean NOT NULL DEFAULT true
);

CREATE TABLE relators ( -- Cl. 7
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  full_name text NOT NULL, rut text NOT NULL, email text, whatsapp_phone text,
  specialties text[] NOT NULL DEFAULT '{}',
  cv_key text, degrees_key text, contract_key text, reuf_key text,
  last_evaluated_at timestamptz,
  status text NOT NULL DEFAULT 'docs_pendientes', -- habilitado | docs_pendientes | evaluacion_vencida
  UNIQUE (organization_id, rut)
);

CREATE TABLE suppliers ( -- Cl. 7
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  name text NOT NULL, rut text, category text, selection_criteria text,
  last_evaluated_at timestamptz, last_score numeric(4,2), next_review_date date
);

CREATE TABLE evaluations ( -- relator / supplier annual evaluation (Cl. 7, 9)
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  subject_type text NOT NULL CHECK (subject_type IN ('relator','supplier')),
  subject_id uuid NOT NULL, period_year int NOT NULL,
  survey_avg numeric(4,2), coordinator_score numeric(4,2), form_json jsonb,
  evaluated_by uuid REFERENCES users(id), evaluated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE course_runs ( -- Carpeta del Curso (Cl. 8)
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  course_id uuid NOT NULL REFERENCES courses(id),
  relator_id uuid REFERENCES relators(id),
  client_company text, otic_name text, start_date date, end_date date,
  attendance_key text, grades_key text,
  unlock_diploma_on_survey boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'planned', -- planned | running | closed
  closed_at timestamptz
);

CREATE TABLE participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  course_run_id uuid NOT NULL REFERENCES course_runs(id),
  full_name text NOT NULL, rut text NOT NULL, email text, whatsapp_phone text,
  final_grade numeric(3,1), attendance_pct numeric(5,2), passed boolean,
  diploma_code text UNIQUE, survey_completed_at timestamptz
);

CREATE TABLE sgc_documents ( -- Lista Maestra (Cl. 4-7)
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  code text NOT NULL, clause_ref text NOT NULL REFERENCES nch_clauses(code),
  title text NOT NULL, version int NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'draft', -- draft | approved | obsolete
  content_md text, file_key text,
  approved_by uuid REFERENCES users(id), approved_at timestamptz,
  UNIQUE (organization_id, code, version)
);

CREATE TABLE quality_objectives ( -- Cl. 6, 9
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  metric_key text NOT NULL, title text NOT NULL, target_value numeric NOT NULL,
  operator text NOT NULL CHECK (operator IN ('gte','lte')), period_year int NOT NULL
);

CREATE TABLE survey_responses ( -- Cl. 9
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  course_run_id uuid NOT NULL REFERENCES course_runs(id),
  participant_id uuid REFERENCES participants(id),
  respondent_type text NOT NULL CHECK (respondent_type IN ('participant','corporate_client')),
  scores_json jsonb NOT NULL, overall_score numeric(3,2), comment text,
  submitted_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE complaints ( -- Buzon de Reclamos (Cl. 9 -> 10)
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  kind text NOT NULL, body text NOT NULL, contact text,
  received_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz
);

CREATE TABLE non_conformities ( -- CAPA (Cl. 10)
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  origin text NOT NULL CHECK (origin IN ('complaint','low_survey','internal_audit','operation')),
  course_run_id uuid REFERENCES course_runs(id), complaint_id uuid REFERENCES complaints(id),
  description text NOT NULL, root_cause_5_whys jsonb, action_plan_json jsonb,
  owner_name text, due_date date,
  efficacy_check_due_at date, efficacy_verified_at timestamptz, efficacy_result text,
  status text NOT NULL DEFAULT 'open' -- open | in_progress | pending_efficacy | closed
);

CREATE TABLE internal_audits ( -- Cl. 9.2
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  cycle_year int NOT NULL, findings_json jsonb NOT NULL, report_key text, performed_at date
);

CREATE TABLE management_reviews ( -- Revision por la Direccion (Cl. 9.3)
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  cycle_year int NOT NULL, snapshot_json jsonb NOT NULL, report_key text, approved_at timestamptz
);

CREATE TABLE audit_rooms ( -- metadata only; the token/PIN gate lives in DynamoDB
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  cycle_year int NOT NULL, expires_at timestamptz NOT NULL, revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
```
Plus `nch_clauses` (global, no RLS, read-only) and indexes `(organization_id, ...)` on every tenant FK.

## 3. Row Level Security

```sql
-- applied to every tenant table T (example):
ALTER TABLE course_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE course_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON course_runs
  USING (organization_id = current_setting('app.current_organization_id', true)::uuid)
  WITH CHECK (organization_id = current_setting('app.current_organization_id', true)::uuid);
```
- Roles: `otec_owner` (migrations, owns tables) and `otec_app` (Lambda; `NOBYPASSRLS`, DML only).
- Per request: `BEGIN; SELECT set_config('app.current_organization_id', $1, true);` (equivalent to `SET LOCAL`) → queries → `COMMIT`. Unset setting ⇒ NULL ⇒ no rows.
- `organizations` policy: `id = current_setting(...)`. `memberships`/`users` are read by the auth layer through a `SECURITY DEFINER` function `app_resolve_membership(idp_subject, requested_org)` which verifies the user (or consultant link) belongs to the requested OTEC before the app sets the org id.
- RLS test suite (Rust integration tests): org A can't read/write org B; no setting ⇒ empty; consultant limited to linked orgs.

## 4. DynamoDB single table `otec-aldia-${stage}-core`

`PAY_PER_REQUEST`; keys `PK`, `SK`; index `GSI1` (`GSI1PK`, `GSI1SK`); TTL attribute `expires_at` (epoch seconds); PITR on in `prod`.

| # | Entity / pattern | PK | SK | GSI1PK / GSI1SK | Clause |
|---|---|---|---|---|---|
| 1 | Append audit event | `ORG#<org>#AUDIT` | `TS#<iso8601>#<ulid>` | `ORG#<org>#CLAUSE#<clause>` / `TS#<iso8601>#<ulid>` | all (4–10) |
| 2 | List audit events by time range | Query PK, SK `between TS#a and TS#b` | | | |
| 3 | List audit events by clause | | | Query GSI1PK | |
| 4 | Magic token (relator upload, survey, diploma verify, audit room) | `TOKEN#<sha256>` | `META` | — (attrs: `org`, `purpose`, `entity_id`, `pin_hash?`, `expires_at`) | 7, 8/9, 8, all |
| 5 | Cached readiness score | `ORG#<org>#READINESS` | `CYCLE#<year>` | — (attrs: `score`, `gaps`, `computed_at`) | 4–10 |
| 6 | Rate limit counter | `RL#<scope>#<key>` | `WIN#<epoch-window>` | — (`count`, `expires_at`) | — |
| 7 | Idempotency key | `IDEM#<org-or-token>#<key>` | `META` | — (`response_hash`, `expires_at`) | — |

Audit item attributes: `org`, `actor`, `entity_type`, `entity_id`, `action`, `clause`, `payload`, `created_at`. Written with `attribute_not_exists(PK)`; never updated or deleted (no TTL; retained ≥3 years per cycle). Audit-room PIN attempts use pattern 6.

## 5. S3 evidence layout

Bucket `otec-aldia-${stage}-evidence`: versioned, SSE (S3-managed or KMS), block public access, TLS-only policy, lifecycle: noncurrent versions retained ≥3 years (NCh 2728 cycle) then expire; current objects are not auto-deleted. Keys:

`orgs/{organization_id}/{module}/{entity_id}/{filename}`

| module | Clause | Examples |
|---|---|---|
| `branding` | 4 | logo, director signature |
| `sgc` | 4–7 | Lista Maestra PDFs, política de calidad |
| `relators` | 7 | CV, títulos, contrato, REUF |
| `suppliers` | 7 | evaluaciones, contratos |
| `course-runs` | 8 | asistencia (SIRA/LCE), notas, diplomas ZIP, syllabus |
| `surveys` | 9 | exports |
| `audits` | 9 | informe de auditoría interna, Acta de Revisión por la Dirección, ZIP anual |
| `improvement` | 10 | evidencia de No Conformidad / Acción Correctiva |

Access only through backend-issued presigned URLs (≤5 min for PUT/GET); the backend derives the prefix from the authenticated (or token-scoped) `organization_id`, never from client input.
