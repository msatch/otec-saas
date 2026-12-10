-- OTEC Al Día: canonical NCh 2728:2015 schema (multi-tenant).
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE organizations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,63}$'),
    legal_name text NOT NULL,
    rut text NOT NULL UNIQUE,
    sence_code text,
    plan text NOT NULL DEFAULT 'trial',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    email text NOT NULL,
    role text NOT NULL CHECK (role IN ('owner','quality_coordinator','admin','consultant')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organization_id, user_id)
);
CREATE INDEX memberships_user_idx ON memberships (user_id);

CREATE TABLE courses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name text NOT NULL,
    sence_code text,
    modality text NOT NULL CHECK (modality IN ('presencial','sincronico','elearning')),
    duration_hours numeric(6,1) NOT NULL CHECK (duration_hours > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX courses_org_idx ON courses (organization_id);

CREATE TABLE relators (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    rut text NOT NULL,
    full_name text NOT NULL,
    email text,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organization_id, rut)
);
CREATE INDEX relators_org_idx ON relators (organization_id);

CREATE TABLE suppliers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    rut text NOT NULL,
    name text NOT NULL,
    critical boolean NOT NULL DEFAULT false,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired')),
    next_evaluation_on date,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organization_id, rut)
);
CREATE INDEX suppliers_org_idx ON suppliers (organization_id);

CREATE TABLE course_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    relator_id uuid REFERENCES relators(id) ON DELETE SET NULL,
    starts_on date NOT NULL,
    ends_on date,
    status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','in_progress','closed')),
    closed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (ends_on IS NULL OR ends_on >= starts_on)
);
CREATE INDEX course_runs_org_idx ON course_runs (organization_id, course_id);

CREATE TABLE participants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    course_run_id uuid NOT NULL REFERENCES course_runs(id) ON DELETE CASCADE,
    rut text NOT NULL,
    full_name text NOT NULL,
    email text,
    attendance_pct numeric(5,2) CHECK (attendance_pct BETWEEN 0 AND 100),
    diploma_code text UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (course_run_id, rut)
);
CREATE INDEX participants_org_idx ON participants (organization_id);

CREATE TABLE sgc_documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    code text NOT NULL,
    title text NOT NULL,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    clause smallint NOT NULL CHECK (clause BETWEEN 4 AND 10),
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','obsolete')),
    storage_key text,
    approved_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organization_id, code, version),
    CHECK (storage_key IS NULL OR storage_key LIKE 'orgs/' || organization_id::text || '/%')
);
CREATE INDEX sgc_documents_org_idx ON sgc_documents (organization_id, clause);

CREATE TABLE quality_objectives (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name text NOT NULL,
    target_value numeric(8,2) NOT NULL,
    unit text NOT NULL DEFAULT '%',
    year smallint NOT NULL CHECK (year BETWEEN 2000 AND 2200),
    current_value numeric(8,2),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX quality_objectives_org_idx ON quality_objectives (organization_id, year);

CREATE TABLE survey_responses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    course_run_id uuid NOT NULL REFERENCES course_runs(id) ON DELETE CASCADE,
    overall_score smallint NOT NULL CHECK (overall_score BETWEEN 1 AND 5),
    relator_score smallint CHECK (relator_score BETWEEN 1 AND 5),
    comment text,
    submitted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX survey_responses_org_idx ON survey_responses (organization_id, course_run_id);

CREATE TABLE non_conformities (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    origin text NOT NULL CHECK (origin IN ('complaint','internal_audit','external_audit','survey','other')),
    clause smallint NOT NULL CHECK (clause BETWEEN 4 AND 10),
    description text NOT NULL,
    root_cause text,
    corrective_action text,
    due_on date,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','implemented','verified','closed')),
    efficacy_verified_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX non_conformities_org_idx ON non_conformities (organization_id, status);

CREATE TABLE internal_audits (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    year smallint NOT NULL,
    auditor_name text NOT NULL,
    performed_on date,
    findings jsonb NOT NULL DEFAULT '[]'::jsonb,
    status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','in_progress','completed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX internal_audits_org_idx ON internal_audits (organization_id, year);

CREATE TABLE management_reviews (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    year smallint NOT NULL,
    held_on date,
    inputs jsonb NOT NULL DEFAULT '{}'::jsonb,
    decisions jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organization_id, year)
);

CREATE TABLE audit_rooms (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    token_hash text NOT NULL UNIQUE,
    auditor_label text,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_rooms_org_idx ON audit_rooms (organization_id);
