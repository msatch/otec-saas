-- OTEC Al Día: V1 Core Modules schema extensions (SDD Contract 00 Section 3).
-- Additive alterations on 0001_initial_schema.sql + new RLS-protected evaluations table.

-- 3.1 organizations: onboarding & branding fields
ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS brand_name text,
    ADD COLUMN IF NOT EXISTS logo_key text,
    ADD COLUMN IF NOT EXISTS director_name text,
    ADD COLUMN IF NOT EXISTS director_signature_key text,
    ADD COLUMN IF NOT EXISTS modalities text[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS team_size text,
    ADD COLUMN IF NOT EXISTS uses_franquicia_tributaria boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS certifying_body text,
    ADD COLUMN IF NOT EXISTS next_audit_date date,
    ADD COLUMN IF NOT EXISTS onboarding_completed_at timestamptz;

-- 3.2 courses: catalog details
ALTER TABLE courses
    ADD COLUMN IF NOT EXISTS syllabus_key text,
    ADD COLUMN IF NOT EXISTS objectives text,
    ADD COLUMN IF NOT EXISTS evaluation_method text,
    ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;

-- 3.3 course_runs: client/OTIC, evidence keys, survey unlock & token hashes
ALTER TABLE course_runs
    ADD COLUMN IF NOT EXISTS client_company text,
    ADD COLUMN IF NOT EXISTS otic_name text,
    ADD COLUMN IF NOT EXISTS attendance_key text,
    ADD COLUMN IF NOT EXISTS grades_key text,
    ADD COLUMN IF NOT EXISTS unlock_diploma_on_survey boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS survey_token_hash text,
    ADD COLUMN IF NOT EXISTS client_survey_token_hash text;

-- 3.4 participants: contact, grade, pass/fail, survey completion, diploma lookup index
ALTER TABLE participants
    ADD COLUMN IF NOT EXISTS whatsapp_phone text,
    ADD COLUMN IF NOT EXISTS final_grade numeric(3,1),
    ADD COLUMN IF NOT EXISTS passed boolean,
    ADD COLUMN IF NOT EXISTS survey_completed_at timestamptz;

ALTER TABLE participants
    DROP CONSTRAINT IF EXISTS participants_final_grade_check;
ALTER TABLE participants
    ADD CONSTRAINT participants_final_grade_check
    CHECK (final_grade IS NULL OR (final_grade BETWEEN 1.0 AND 7.0));

CREATE INDEX IF NOT EXISTS participants_diploma_code_idx
    ON participants (diploma_code) WHERE diploma_code IS NOT NULL;

-- 3.5 relators: dossier keys, specialties, evaluation timestamp, canonical status
ALTER TABLE relators
    ADD COLUMN IF NOT EXISTS whatsapp_phone text,
    ADD COLUMN IF NOT EXISTS specialties text[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS cv_key text,
    ADD COLUMN IF NOT EXISTS degrees_key text,
    ADD COLUMN IF NOT EXISTS contract_key text,
    ADD COLUMN IF NOT EXISTS reuf_key text,
    ADD COLUMN IF NOT EXISTS last_evaluated_at timestamptz;

ALTER TABLE relators
    DROP CONSTRAINT IF EXISTS relators_status_check;
ALTER TABLE relators
    ALTER COLUMN status SET DEFAULT 'docs_pendientes';
ALTER TABLE relators
    ADD CONSTRAINT relators_status_check
    CHECK (status IN (
        'habilitado',
        'docs_pendientes',
        'evaluacion_vencida',
        'pending',
        'approved',
        'rejected',
        'expired'
    ));

-- 3.6 suppliers: category, selection criteria, evaluation fields
ALTER TABLE suppliers
    ADD COLUMN IF NOT EXISTS category text,
    ADD COLUMN IF NOT EXISTS selection_criteria text,
    ADD COLUMN IF NOT EXISTS last_evaluated_at timestamptz,
    ADD COLUMN IF NOT EXISTS last_score numeric(4,2);

-- 3.7 New Table: evaluations (Clause 7 & 9 — Relator & Supplier Annual Evaluations)
CREATE TABLE IF NOT EXISTS evaluations (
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
CREATE INDEX IF NOT EXISTS evaluations_org_subject_idx
    ON evaluations (organization_id, subject_type, subject_id);

ALTER TABLE evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE evaluations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON evaluations;
CREATE POLICY tenant_isolation ON evaluations USING (
    organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
    OR organization_id IN (
        SELECT m.organization_id FROM memberships m
        WHERE m.user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
          AND m.role = 'consultant'
    )
) WITH CHECK (
    organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
);

-- 3.8 sgc_documents: Markdown content & approver
ALTER TABLE sgc_documents
    ADD COLUMN IF NOT EXISTS content_md text,
    ADD COLUMN IF NOT EXISTS approved_by uuid;

-- 3.9 quality_objectives: metric_key & operator
ALTER TABLE quality_objectives
    ADD COLUMN IF NOT EXISTS metric_key text,
    ADD COLUMN IF NOT EXISTS operator text NOT NULL DEFAULT 'gte';

ALTER TABLE quality_objectives
    DROP CONSTRAINT IF EXISTS quality_objectives_operator_check;
ALTER TABLE quality_objectives
    ADD CONSTRAINT quality_objectives_operator_check
    CHECK (operator IN ('gte', 'lte'));

CREATE UNIQUE INDEX IF NOT EXISTS quality_objectives_org_metric_year_uidx
    ON quality_objectives (organization_id, metric_key, year)
    WHERE metric_key IS NOT NULL;

-- 3.10 survey_responses: respondent type, participant link, detailed scores
ALTER TABLE survey_responses
    ADD COLUMN IF NOT EXISTS participant_id uuid REFERENCES participants(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS respondent_type text NOT NULL DEFAULT 'participant',
    ADD COLUMN IF NOT EXISTS scores_json jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE survey_responses
    DROP CONSTRAINT IF EXISTS survey_responses_respondent_type_check;
ALTER TABLE survey_responses
    ADD CONSTRAINT survey_responses_respondent_type_check
    CHECK (respondent_type IN ('participant', 'corporate_client'));

-- 3.11 non_conformities: CAPA 4-step structured fields & complaint metadata
ALTER TABLE non_conformities
    ADD COLUMN IF NOT EXISTS course_run_id uuid REFERENCES course_runs(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS root_cause_5_whys jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS action_plan_json jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS owner_name text,
    ADD COLUMN IF NOT EXISTS efficacy_check_due_at date,
    ADD COLUMN IF NOT EXISTS efficacy_result text,
    ADD COLUMN IF NOT EXISTS complainant_contact text,
    ADD COLUMN IF NOT EXISTS resolved_at timestamptz;

ALTER TABLE non_conformities
    DROP CONSTRAINT IF EXISTS non_conformities_status_check;
ALTER TABLE non_conformities
    ADD CONSTRAINT non_conformities_status_check
    CHECK (status IN (
        'open',
        'in_progress',
        'pending_efficacy',
        'implemented',
        'verified',
        'closed'
    ));

-- 3.12 management_reviews: approval/signature & report key
ALTER TABLE management_reviews
    ADD COLUMN IF NOT EXISTS approved_by uuid,
    ADD COLUMN IF NOT EXISTS approved_at timestamptz,
    ADD COLUMN IF NOT EXISTS report_key text;

-- 3.13 audit_rooms: cycle year & Argon2id PIN hash
ALTER TABLE audit_rooms
    ADD COLUMN IF NOT EXISTS cycle_year smallint NOT NULL DEFAULT EXTRACT(YEAR FROM now())::smallint,
    ADD COLUMN IF NOT EXISTS pin_hash text NOT NULL DEFAULT '';
