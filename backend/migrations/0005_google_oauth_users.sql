-- OTEC Al Día: Google OAuth 2.0 / OIDC users, RLS policies, pending invite auto-linking,
-- and new-OTEC trial bootstrap functions (under NOBYPASSRLS runtime role otec_app).

-- 1. Users table (RLS-enforced so runtime otec_app only reads self or co-members of active org)
CREATE TABLE IF NOT EXISTS users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    idp_subject text NOT NULL UNIQUE,
    email text NOT NULL,
    email_verified boolean NOT NULL DEFAULT true,
    full_name text,
    avatar_url text,
    hosted_domain text,
    last_login_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uidx
    ON users (lower(email));

CREATE INDEX IF NOT EXISTS memberships_email_lower_idx
    ON memberships (lower(email));

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_select ON users;
CREATE POLICY users_select ON users FOR SELECT USING (
    id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    OR EXISTS (
        SELECT 1 FROM memberships m
        WHERE m.user_id = users.id
          AND m.organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
    )
);

DROP POLICY IF EXISTS users_self_update ON users;
CREATE POLICY users_self_update ON users FOR UPDATE USING (
    id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
) WITH CHECK (
    id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
);

-- 2. Narrow SECURITY DEFINER function: authenticate a verified Google OIDC identity,
--    upsert `users`, and atomically auto-link any pending email memberships.
CREATE OR REPLACE FUNCTION app_authenticate_google_user(
    p_google_sub text,
    p_email text,
    p_full_name text,
    p_avatar_url text,
    p_hosted_domain text
)
RETURNS TABLE (
    id uuid,
    idp_subject text,
    email text,
    full_name text,
    avatar_url text,
    hosted_domain text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_sub text := trim(COALESCE(p_google_sub, ''));
    v_email text := lower(trim(COALESCE(p_email, '')));
    v_idp text;
    v_user public.users%ROWTYPE;
BEGIN
    IF v_sub = '' OR v_email = '' THEN
        RAISE EXCEPTION 'google sub and email are required' USING ERRCODE = '22023';
    END IF;

    v_idp := 'google:' || v_sub;

    -- 1) Match by canonical OIDC subject (`google:<sub>`), or upgrade an `invite:*` placeholder user with matching email.
    SELECT u.* INTO v_user
    FROM public.users u
    WHERE u.idp_subject = v_idp
    LIMIT 1;

    IF NOT FOUND THEN
        SELECT u.* INTO v_user
        FROM public.users u
        WHERE lower(u.email) = v_email
          AND u.idp_subject LIKE 'invite:%'
        LIMIT 1;

        IF FOUND THEN
            UPDATE public.users u
            SET idp_subject = v_idp,
                email = v_email,
                email_verified = true,
                full_name = COALESCE(NULLIF(trim(p_full_name), ''), u.full_name),
                avatar_url = COALESCE(NULLIF(trim(p_avatar_url), ''), u.avatar_url),
                hosted_domain = COALESCE(NULLIF(trim(p_hosted_domain), ''), u.hosted_domain),
                last_login_at = now(),
                updated_at = now()
            WHERE u.id = v_user.id
            RETURNING * INTO v_user;
        ELSE
            INSERT INTO public.users (
                idp_subject,
                email,
                email_verified,
                full_name,
                avatar_url,
                hosted_domain,
                last_login_at,
                updated_at
            )
            VALUES (
                v_idp,
                v_email,
                true,
                NULLIF(trim(COALESCE(p_full_name, '')), ''),
                NULLIF(trim(COALESCE(p_avatar_url, '')), ''),
                NULLIF(trim(COALESCE(p_hosted_domain, '')), ''),
                now(),
                now()
            )
            ON CONFLICT ON CONSTRAINT users_idp_subject_key DO UPDATE
            SET email = EXCLUDED.email,
                email_verified = true,
                full_name = COALESCE(EXCLUDED.full_name, public.users.full_name),
                avatar_url = COALESCE(EXCLUDED.avatar_url, public.users.avatar_url),
                hosted_domain = COALESCE(EXCLUDED.hosted_domain, public.users.hosted_domain),
                last_login_at = now(),
                updated_at = now()
            RETURNING * INTO v_user;
        END IF;
    ELSE
        UPDATE public.users u
        SET email = v_email,
            email_verified = true,
            full_name = COALESCE(NULLIF(trim(p_full_name), ''), u.full_name),
            avatar_url = COALESCE(NULLIF(trim(p_avatar_url), ''), u.avatar_url),
            hosted_domain = COALESCE(NULLIF(trim(p_hosted_domain), ''), u.hosted_domain),
            last_login_at = now(),
            updated_at = now()
        WHERE u.id = v_user.id
        RETURNING * INTO v_user;
    END IF;

    -- 2) Auto-link pending email invites in `memberships` whose placeholder `user_id` is not bound
    --    to another real user account and does not collide with an existing membership in the same OTEC.
    UPDATE public.memberships m
    SET user_id = v_user.id,
        email = v_email,
        updated_at = now()
    WHERE lower(trim(m.email)) = v_email
      AND m.user_id <> v_user.id
      AND NOT EXISTS (
          SELECT 1 FROM public.users u2
          WHERE u2.id = m.user_id
            AND u2.idp_subject NOT LIKE 'invite:%'
      )
      AND NOT EXISTS (
          SELECT 1 FROM public.memberships m2
          WHERE m2.organization_id = m.organization_id
            AND m2.user_id = v_user.id
      );

    RETURN QUERY
    SELECT v_user.id, v_user.idp_subject, v_user.email, v_user.full_name, v_user.avatar_url, v_user.hosted_domain;
END;
$$;

-- 3. Narrow SECURITY DEFINER function: read authenticated user profile by user UUID.
CREATE OR REPLACE FUNCTION app_get_user_by_id(p_user_id uuid)
RETURNS TABLE (
    id uuid,
    idp_subject text,
    email text,
    full_name text,
    avatar_url text,
    hosted_domain text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT u.id, u.idp_subject, u.email, u.full_name, u.avatar_url, u.hosted_domain
    FROM public.users u
    WHERE u.id = p_user_id
    LIMIT 1;
$$;

-- 4. Narrow SECURITY DEFINER function: list organizations linked to an authenticated user UUID
--    (works cleanly even when the user has 0 organizations or has not yet chosen an active tenant).
CREATE OR REPLACE FUNCTION app_list_user_organizations(p_user_id uuid)
RETURNS TABLE (
    id uuid,
    slug text,
    legal_name text,
    brand_name text,
    rut text,
    sence_code text,
    role text,
    plan text,
    plan_status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT o.id, o.slug, o.legal_name, o.brand_name, o.rut, o.sence_code, m.role, o.plan, o.plan_status
    FROM public.organizations o
    JOIN public.memberships m ON m.organization_id = o.id
    WHERE m.user_id = p_user_id
    ORDER BY o.legal_name ASC;
$$;

-- 5. Narrow SECURITY DEFINER function: provision a new 14-day trial OTEC and bind the authenticated
--    user as `owner` (keeps direct INSERT on `organizations` closed under `otec_app` RLS).
CREATE OR REPLACE FUNCTION app_bootstrap_organization_for_user(
    p_user_id uuid,
    p_slug text,
    p_legal_name text,
    p_brand_name text,
    p_rut text,
    p_sence_code text
)
RETURNS TABLE (
    id uuid,
    slug text,
    legal_name text,
    brand_name text,
    rut text,
    sence_code text,
    role text,
    plan text,
    plan_status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user public.users%ROWTYPE;
    v_org public.organizations%ROWTYPE;
BEGIN
    SELECT u.* INTO v_user
    FROM public.users u
    WHERE u.id = p_user_id
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'authenticated user not found' USING ERRCODE = '23503';
    END IF;

    INSERT INTO public.organizations (
        slug,
        legal_name,
        brand_name,
        rut,
        sence_code,
        plan,
        plan_status,
        trial_starts_at,
        trial_ends_at
    )
    VALUES (
        trim(p_slug),
        trim(p_legal_name),
        NULLIF(trim(COALESCE(p_brand_name, '')), ''),
        trim(p_rut),
        NULLIF(trim(COALESCE(p_sence_code, '')), ''),
        'trial',
        'trialing',
        now(),
        now() + interval '14 days'
    )
    RETURNING * INTO v_org;

    INSERT INTO public.memberships (
        organization_id,
        user_id,
        email,
        role
    )
    VALUES (
        v_org.id,
        v_user.id,
        v_user.email,
        'owner'
    );

    RETURN QUERY
    SELECT
        v_org.id,
        v_org.slug,
        v_org.legal_name,
        v_org.brand_name,
        v_org.rut,
        v_org.sence_code,
        'owner'::text,
        v_org.plan,
        v_org.plan_status;
END;
$$;
