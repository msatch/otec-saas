-- Row Level Security. The app sets app.current_organization_id / app.current_user_id
-- with SET LOCAL inside each transaction (see adapters/postgres.rs).
-- The application DB role must NOT be superuser nor have BYPASSRLS.

CREATE OR REPLACE FUNCTION app_current_org() RETURNS uuid
LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.current_organization_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app_current_user() RETURNS uuid
LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid $$;

-- Tables keyed by organization_id.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'courses','course_runs','participants','relators','suppliers','sgc_documents',
    'quality_objectives','survey_responses','non_conformities','internal_audits',
    'management_reviews','audit_rooms'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (
         organization_id = NULLIF(current_setting(''app.current_organization_id'', true), '''')::uuid
         OR organization_id IN (
           SELECT m.organization_id FROM memberships m
           WHERE m.user_id = NULLIF(current_setting(''app.current_user_id'', true), '''')::uuid
             AND m.role = ''consultant''
         )
       ) WITH CHECK (
         organization_id = NULLIF(current_setting(''app.current_organization_id'', true), '''')::uuid
       )', t);
  END LOOP;
END $$;

-- memberships: a user sees own memberships (consultant multi-org) and those of the active org.
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY membership_select ON memberships FOR SELECT USING (
    user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
);
CREATE POLICY membership_write ON memberships FOR ALL
USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

-- organizations: visible if active org or linked via membership.
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
CREATE POLICY org_select ON organizations FOR SELECT USING (
    id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
    OR id IN (
        SELECT m.organization_id FROM memberships m
        WHERE m.user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    )
);
CREATE POLICY org_update ON organizations FOR UPDATE
USING (id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);
-- Organization creation (onboarding) is performed by a privileged migration/provisioning role.
