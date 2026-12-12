-- OTEC Al Día: Personal Profiles, Multi-OTEC Trial Guardrails, SII Billing Metadata,
-- and Ownership Transfer helpers (RLS-safe under NOBYPASSRLS runtime role otec_app).

-- 1. Personal profile columns on `users`
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS phone text,
    ADD COLUMN IF NOT EXISTS onboarding_intent text,
    ADD COLUMN IF NOT EXISTS notification_prefs jsonb NOT NULL DEFAULT '{"email_reminders": true}'::jsonb;

ALTER TABLE users
    DROP CONSTRAINT IF EXISTS users_onboarding_intent_check;
ALTER TABLE users
    ADD CONSTRAINT users_onboarding_intent_check
    CHECK (onboarding_intent IS NULL OR onboarding_intent IN ('otec_owner', 'consultant'));

-- 2. Creator tracking, SII billing metadata & `pending_payment` status on `organizations`
ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS billing_rut text,
    ADD COLUMN IF NOT EXISTS billing_legal_name text,
    ADD COLUMN IF NOT EXISTS billing_giro text,
    ADD COLUMN IF NOT EXISTS billing_email text;

ALTER TABLE organizations
    DROP CONSTRAINT IF EXISTS organizations_plan_status_check;
ALTER TABLE organizations
    ADD CONSTRAINT organizations_plan_status_check
    CHECK (plan_status IN ('trialing', 'active', 'past_due', 'canceled', 'expired', 'pending_payment'));

-- Backfill billing metadata defaults on existing organizations
UPDATE organizations
SET billing_rut = COALESCE(billing_rut, rut),
    billing_legal_name = COALESCE(billing_legal_name, legal_name)
WHERE billing_rut IS NULL OR billing_legal_name IS NULL;

-- 3. Recreate narrow SECURITY DEFINER user/auth helpers with personal profile fields
DROP FUNCTION IF EXISTS app_authenticate_google_user(text, text, text, text, text);
CREATE FUNCTION app_authenticate_google_user(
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
    hosted_domain text,
    phone text,
    onboarding_intent text,
    notification_prefs jsonb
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

    -- Auto-link pending email invites in `memberships`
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
    SELECT
        v_user.id,
        v_user.idp_subject,
        v_user.email,
        v_user.full_name,
        v_user.avatar_url,
        v_user.hosted_domain,
        v_user.phone,
        v_user.onboarding_intent,
        v_user.notification_prefs;
END;
$$;

DROP FUNCTION IF EXISTS app_get_user_by_id(uuid);
CREATE FUNCTION app_get_user_by_id(p_user_id uuid)
RETURNS TABLE (
    id uuid,
    idp_subject text,
    email text,
    full_name text,
    avatar_url text,
    hosted_domain text,
    phone text,
    onboarding_intent text,
    notification_prefs jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT
        u.id,
        u.idp_subject,
        u.email,
        u.full_name,
        u.avatar_url,
        u.hosted_domain,
        u.phone,
        u.onboarding_intent,
        u.notification_prefs
    FROM public.users u
    WHERE u.id = p_user_id
    LIMIT 1;
$$;

-- 4. Update authenticated user's own personal profile (works even with 0 organizations)
CREATE OR REPLACE FUNCTION app_update_user_profile(
    p_user_id uuid,
    p_full_name text,
    p_phone text,
    p_onboarding_intent text,
    p_notification_prefs jsonb
)
RETURNS TABLE (
    id uuid,
    idp_subject text,
    email text,
    full_name text,
    avatar_url text,
    hosted_domain text,
    phone text,
    onboarding_intent text,
    notification_prefs jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user public.users%ROWTYPE;
BEGIN
    UPDATE public.users u
    SET full_name = COALESCE(NULLIF(trim(COALESCE(p_full_name, '')), ''), u.full_name),
        phone = CASE
            WHEN p_phone IS NULL THEN u.phone
            ELSE NULLIF(trim(p_phone), '')
        END,
        onboarding_intent = COALESCE(NULLIF(trim(COALESCE(p_onboarding_intent, '')), ''), u.onboarding_intent),
        notification_prefs = COALESCE(p_notification_prefs, u.notification_prefs),
        updated_at = now()
    WHERE u.id = p_user_id
    RETURNING * INTO v_user;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'authenticated user not found' USING ERRCODE = '23503';
    END IF;

    RETURN QUERY
    SELECT
        v_user.id,
        v_user.idp_subject,
        v_user.email,
        v_user.full_name,
        v_user.avatar_url,
        v_user.hosted_domain,
        v_user.phone,
        v_user.onboarding_intent,
        v_user.notification_prefs;
END;
$$;

-- 5. Anti-trial-hopping bootstrap: max 1 free trial per user (2nd+ OTEC starts in `pending_payment`)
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
    v_has_prior_owned boolean;
    v_plan text;
    v_plan_status text;
    v_trial_ends_at timestamptz;
BEGIN
    SELECT u.* INTO v_user
    FROM public.users u
    WHERE u.id = p_user_id
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'authenticated user not found' USING ERRCODE = '23503';
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM public.organizations o
        WHERE o.created_by_user_id = p_user_id
        UNION ALL
        SELECT 1
        FROM public.memberships m
        WHERE m.user_id = p_user_id
          AND m.role = 'owner'
    ) INTO v_has_prior_owned;

    IF v_has_prior_owned THEN
        v_plan := 'base';
        v_plan_status := 'pending_payment';
        v_trial_ends_at := now();
    ELSE
        v_plan := 'trial';
        v_plan_status := 'trialing';
        v_trial_ends_at := now() + interval '14 days';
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
        trial_ends_at,
        created_by_user_id,
        billing_rut,
        billing_legal_name,
        billing_email
    )
    VALUES (
        trim(p_slug),
        trim(p_legal_name),
        NULLIF(trim(COALESCE(p_brand_name, '')), ''),
        trim(p_rut),
        NULLIF(trim(COALESCE(p_sence_code, '')), ''),
        v_plan,
        v_plan_status,
        now(),
        v_trial_ends_at,
        v_user.id,
        trim(p_rut),
        trim(p_legal_name),
        v_user.email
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

    -- Mark user intent as otec_owner if not already set
    UPDATE public.users
    SET onboarding_intent = COALESCE(onboarding_intent, 'otec_owner'),
        updated_at = now()
    WHERE public.users.id = v_user.id;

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

-- 6. Atomic ownership transfer (owner -> another existing membership in the same OTEC)
CREATE OR REPLACE FUNCTION app_transfer_organization_ownership(
    p_org_id uuid,
    p_from_user_id uuid,
    p_to_membership_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_from_membership_id uuid;
    v_target public.memberships%ROWTYPE;
BEGIN
    SELECT m.id INTO v_from_membership_id
    FROM public.memberships m
    WHERE m.organization_id = p_org_id
      AND m.user_id = p_from_user_id
      AND m.role = 'owner'
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'only current owner can transfer ownership' USING ERRCODE = '42501';
    END IF;

    SELECT m.* INTO v_target
    FROM public.memberships m
    WHERE m.id = p_to_membership_id
      AND m.organization_id = p_org_id
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'target membership not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_target.user_id = p_from_user_id THEN
        RAISE EXCEPTION 'cannot transfer ownership to yourself' USING ERRCODE = '22023';
    END IF;

    UPDATE public.memberships
    SET role = 'owner', updated_at = now()
    WHERE id = v_target.id;

    UPDATE public.memberships
    SET role = 'admin', updated_at = now()
    WHERE id = v_from_membership_id;

    RETURN true;
END;
$$;

-- 7. Invite or immediately link a team member / consultant by email
--    Resolves an existing real user immediately if already registered, or creates a pending invite.
CREATE OR REPLACE FUNCTION app_invite_org_member(
    p_org_id uuid,
    p_actor_user_id uuid,
    p_email text,
    p_role text
)
RETURNS TABLE (
    id uuid,
    organization_id uuid,
    user_id uuid,
    email text,
    full_name text,
    avatar_url text,
    role text,
    is_pending boolean,
    created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_email text := lower(trim(COALESCE(p_email, '')));
    v_actor_role text;
    v_existing_user public.users%ROWTYPE;
    v_target_user_id uuid;
    v_is_pending boolean := true;
    v_membership public.memberships%ROWTYPE;
BEGIN
    IF v_email = '' OR position('@' in v_email) <= 1 THEN
        RAISE EXCEPTION 'valid email is required' USING ERRCODE = '22023';
    END IF;

    IF p_role NOT IN ('quality_coordinator', 'admin', 'consultant') THEN
        RAISE EXCEPTION 'invalid invite role' USING ERRCODE = '22023';
    END IF;

    SELECT m.role INTO v_actor_role
    FROM public.memberships m
    WHERE m.organization_id = p_org_id
      AND m.user_id = p_actor_user_id
    LIMIT 1;

    IF v_actor_role IS NULL OR v_actor_role NOT IN ('owner', 'admin') THEN
        RAISE EXCEPTION 'only owner or admin can invite members' USING ERRCODE = '42501';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.organization_id = p_org_id
          AND lower(trim(m.email)) = v_email
    ) THEN
        RAISE EXCEPTION 'member already exists in organization' USING ERRCODE = '23505';
    END IF;

    SELECT u.* INTO v_existing_user
    FROM public.users u
    WHERE lower(trim(u.email)) = v_email
      AND u.idp_subject NOT LIKE 'invite:%'
    LIMIT 1;

    IF FOUND THEN
        v_target_user_id := v_existing_user.id;
        v_is_pending := false;
    ELSE
        v_target_user_id := gen_random_uuid();
        v_is_pending := true;
    END IF;

    INSERT INTO public.memberships (
        organization_id,
        user_id,
        email,
        role
    )
    VALUES (
        p_org_id,
        v_target_user_id,
        v_email,
        p_role
    )
    RETURNING * INTO v_membership;

    RETURN QUERY
    SELECT
        v_membership.id,
        v_membership.organization_id,
        v_membership.user_id,
        v_membership.email,
        CASE WHEN v_is_pending THEN NULL::text ELSE v_existing_user.full_name END,
        CASE WHEN v_is_pending THEN NULL::text ELSE v_existing_user.avatar_url END,
        v_membership.role,
        v_is_pending,
        v_membership.created_at;
END;
$$;
