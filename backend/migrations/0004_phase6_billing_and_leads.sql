-- OTEC Al Día: Phase 6 — Billing & Plan Gating, Webhook Ledger & Public Lead Magnet (SDD Contract 06 Section 2).
-- Additive alterations on organizations + RLS-protected billing_events + global public self_assessment_leads.

-- 2.1 organizations: billing & trial columns
ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS plan_status text NOT NULL DEFAULT 'trialing',
    ADD COLUMN IF NOT EXISTS trial_starts_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN IF NOT EXISTS trial_ends_at timestamptz NOT NULL DEFAULT (now() + interval '14 days'),
    ADD COLUMN IF NOT EXISTS billing_provider text,
    ADD COLUMN IF NOT EXISTS provider_customer_id text,
    ADD COLUMN IF NOT EXISTS provider_subscription_id text,
    ADD COLUMN IF NOT EXISTS current_period_start timestamptz,
    ADD COLUMN IF NOT EXISTS current_period_end timestamptz;

ALTER TABLE organizations
    DROP CONSTRAINT IF EXISTS organizations_plan_check;
ALTER TABLE organizations
    ADD CONSTRAINT organizations_plan_check
    CHECK (plan IN ('trial', 'base', 'pro'));

ALTER TABLE organizations
    DROP CONSTRAINT IF EXISTS organizations_plan_status_check;
ALTER TABLE organizations
    ADD CONSTRAINT organizations_plan_status_check
    CHECK (plan_status IN ('trialing', 'active', 'past_due', 'canceled', 'expired'));

ALTER TABLE organizations
    DROP CONSTRAINT IF EXISTS organizations_billing_provider_check;
ALTER TABLE organizations
    ADD CONSTRAINT organizations_billing_provider_check
    CHECK (billing_provider IS NULL OR billing_provider IN ('flow', 'mercado_pago'));

-- 2.2 billing_events: RLS-protected webhook & subscription ledger
CREATE TABLE IF NOT EXISTS billing_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    provider text NOT NULL CHECK (provider IN ('flow', 'mercado_pago')),
    external_event_id text NOT NULL,
    event_type text NOT NULL,
    plan text CHECK (plan IS NULL OR plan IN ('trial', 'base', 'pro')),
    amount_uf numeric(6,2),
    amount_clp integer,
    status text NOT NULL CHECK (status IN ('processed', 'ignored', 'failed')),
    payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    received_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (provider, external_event_id)
);
CREATE INDEX IF NOT EXISTS billing_events_org_idx
    ON billing_events (organization_id, received_at DESC);

ALTER TABLE billing_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON billing_events;
CREATE POLICY tenant_isolation ON billing_events USING (
    organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
    OR organization_id IN (
        SELECT m.organization_id FROM memberships m
        WHERE m.user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
          AND m.role = 'consultant'
    )
) WITH CHECK (
    organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
);

-- 2.3 self_assessment_leads: public pre-signup leads from /autodiagnostico (global, non-tenant)
CREATE TABLE IF NOT EXISTS self_assessment_leads (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    otec_name text NOT NULL,
    rut text NOT NULL,
    contact_name text NOT NULL,
    email text NOT NULL,
    phone text,
    modalities text[] NOT NULL DEFAULT '{}',
    answers_json jsonb NOT NULL,
    total_score smallint NOT NULL CHECK (total_score BETWEEN 0 AND 100),
    traffic_light text NOT NULL CHECK (traffic_light IN ('verde', 'amarillo', 'rojo')),
    clause_scores_json jsonb NOT NULL,
    gaps_json jsonb NOT NULL,
    report_token_hash text NOT NULL UNIQUE,
    idempotency_key text UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS self_assessment_leads_email_idx
    ON self_assessment_leads (email, created_at DESC);
CREATE INDEX IF NOT EXISTS self_assessment_leads_rut_idx
    ON self_assessment_leads (rut, created_at DESC);

-- 2.4 Narrow SECURITY DEFINER helper for EventBridge daily_reminders scheduler
-- Returns only active/trialing organization UUIDs so organizations RLS remains intact under otec_app (NOBYPASSRLS).
CREATE OR REPLACE FUNCTION app_list_active_organization_ids()
RETURNS TABLE (id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT o.id
    FROM public.organizations o
    WHERE o.plan_status IN ('trialing', 'active', 'past_due')
    ORDER BY o.created_at ASC;
$$;
