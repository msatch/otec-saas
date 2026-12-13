ALTER TABLE public.memberships ADD COLUMN invite_until timestamptz;
ALTER TABLE organizations ADD COLUMN billing_city text,ADD COLUMN billing_municipality text,ADD COLUMN billing_address text;
-- Private schemas deliberately outside the runtime grants on public.
-- Functions owned by the migration role need explicit permission under FORCE RLS on RDS.
DO $$ BEGIN
 IF current_user IN ('otec_app','otec_platform') THEN RAISE EXCEPTION 'run as migration owner'; END IF;
END $$;
CREATE POLICY identity_provisioner ON public.users TO CURRENT_USER USING(true) WITH CHECK(true);
CREATE POLICY organization_provisioner ON public.organizations TO CURRENT_USER USING(true) WITH CHECK(true);
CREATE POLICY membership_provisioner ON public.memberships TO CURRENT_USER USING(true) WITH CHECK(true);
CREATE SCHEMA platform;
CREATE SCHEMA control;
CREATE TABLE platform.blocks(target uuid PRIMARY KEY);
CREATE TABLE platform.sessions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), uid uuid NOT NULL REFERENCES public.users,
 access_id text UNIQUE NOT NULL, refresh_hash text UNIQUE NOT NULL,
 started timestamptz NOT NULL DEFAULT now(), seen timestamptz NOT NULL DEFAULT now());
CREATE INDEX sessions_user ON platform.sessions(uid);
CREATE FUNCTION platform.start_session(u uuid,a text,r text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(u::text));
 IF EXISTS(SELECT FROM platform.blocks WHERE target=u) THEN RETURN false; END IF;
 DELETE FROM platform.sessions WHERE uid=u AND started<=now()-interval '7 days';
 INSERT INTO platform.sessions(uid,access_id,refresh_hash) VALUES(u,a,r);
 RETURN true;
END $$;
CREATE FUNCTION platform.valid_session(u uuid,a text) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM platform.sessions WHERE uid=u AND access_id=a AND started>now()-interval '7 days'
 AND seen>now()-interval '24 hours' AND NOT EXISTS(SELECT FROM platform.blocks WHERE target=u))
$$;
CREATE FUNCTION platform.rotate(u uuid,old_hash text,a text,r text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE platform.sessions SET refresh_hash=r,access_id=a,seen=now()
 WHERE uid=u AND refresh_hash=old_hash AND platform.valid_session(uid,access_id);
 RETURN FOUND;
END $$;
CREATE FUNCTION platform.end_session(a text,r text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 DELETE FROM platform.sessions WHERE access_id=a OR refresh_hash=r
$$;
CREATE FUNCTION platform.devices(u uuid,a text,action text,device uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT platform.valid_session(u,a) THEN RETURN NULL; END IF;
 DELETE FROM platform.sessions WHERE uid=u AND (action='all' OR (action='remove' AND id=device));
 RETURN (SELECT coalesce(json_agg(json_build_object('id',id,'started',started,'seen',seen,'current',access_id=a)),'[]')::text FROM platform.sessions WHERE uid=u AND platform.valid_session(uid,access_id));
END $$;
CREATE FUNCTION platform.available(o uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT NOT EXISTS(SELECT FROM platform.blocks WHERE target=o)
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform FROM PUBLIC;
DO $$ BEGIN IF EXISTS(SELECT FROM pg_roles WHERE rolname='otec_app') THEN
 GRANT USAGE ON SCHEMA platform TO otec_app;
 GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA platform TO otec_app;
END IF; END $$;

CREATE TABLE platform.contracts(
 id uuid PRIMARY KEY, org uuid NOT NULL REFERENCES public.organizations, actor uuid NOT NULL REFERENCES public.users,
 plan text NOT NULL CHECK(plan IN ('base','pro')), amount integer NOT NULL CHECK(amount>0), uf_rate integer NOT NULL,
 provider_id text UNIQUE, url text, state text NOT NULL DEFAULT 'creating',
 created timestamptz DEFAULT now(), next_check timestamptz DEFAULT now(), next_charge timestamptz, modified timestamptz);
CREATE UNIQUE INDEX one_subscription ON platform.contracts(org) WHERE state NOT IN ('cancelled','failed');
CREATE TABLE platform.charges(
 invoice text PRIMARY KEY, contract uuid NOT NULL REFERENCES platform.contracts, payment text UNIQUE,
 status text NOT NULL, amount integer NOT NULL, due timestamptz NOT NULL, paid timestamptz, modified timestamptz NOT NULL, attempts integer, detail text, refunded integer NOT NULL DEFAULT 0);
CREATE INDEX charges_contract ON platform.charges(contract,due);
CREATE TABLE platform.jobs(
 topic text NOT NULL, resource text NOT NULL, attempts int DEFAULT 0, available timestamptz DEFAULT now(),
 generation bigint DEFAULT 1, PRIMARY KEY(topic,resource));
CREATE TABLE platform.history(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz DEFAULT now(), org uuid, actor uuid,
 action text NOT NULL, details jsonb NOT NULL);
CREATE FUNCTION platform.record_charge(p text,i text,pay text,s text,clp int,d timestamptz,paid_at timestamptz,m timestamptz,tries int DEFAULT 0,reason text DEFAULT NULL,refund int DEFAULT 0)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c platform.contracts; end_at timestamptz; start_at timestamptz; tier text; old_status text;
BEGIN
 SELECT * INTO STRICT c FROM platform.contracts WHERE provider_id=p FOR UPDATE;
 IF clp<>c.amount OR (s='approved' AND (paid_at IS NULL OR pay IS NULL)) THEN RAISE EXCEPTION 'charge mismatch'; END IF;
 SELECT status INTO old_status FROM platform.charges WHERE invoice=i;
 INSERT INTO platform.charges AS x VALUES(i,c.id,pay,s,clp,d,paid_at,m,tries,reason,refund)
 ON CONFLICT(invoice) DO UPDATE SET payment=pay,status=s,paid=paid_at,modified=m,attempts=tries,detail=reason,refunded=refund
 WHERE x.contract=c.id AND x.modified<m;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtext(c.org::text));
 PERFORM set_config('app.current_organization_id',c.org::text,true);
 SELECT x.due,x.due+interval '1 month',k.plan INTO start_at,end_at,tier
 FROM platform.charges x JOIN platform.contracts k ON k.id=x.contract
 WHERE k.org=c.org AND x.status='approved' AND x.due<=now() ORDER BY x.due DESC LIMIT 1;
 IF end_at IS NOT NULL AND (end_at>now() OR s NOT IN ('refunded','charged_back','in_mediation')) THEN
 UPDATE public.organizations SET plan=tier,plan_status=CASE WHEN end_at>now() THEN 'active' ELSE 'past_due' END,
 current_period_start=start_at,current_period_end=end_at,billing_provider='mercado_pago',provider_subscription_id=p WHERE id=c.org;
 ELSIF s IN ('refunded','charged_back','in_mediation') THEN
 UPDATE public.organizations SET plan_status='expired',current_period_end=now() WHERE id=c.org;
 END IF;
 IF refund>0 AND s='approved' THEN
 INSERT INTO platform.jobs(topic,resource) VALUES('dte.partial_refund',i) ON CONFLICT DO NOTHING;
 END IF;
 IF old_status IS DISTINCT FROM s THEN
 INSERT INTO platform.history(org,action,details) VALUES(c.org,'payment.'||s,jsonb_build_object('invoice',i,'payment',pay,'amount',clp));
 IF s IN ('approved','refunded','charged_back') THEN
 INSERT INTO platform.jobs(topic,resource) VALUES('dte.'||s,i) ON CONFLICT DO NOTHING;
 END IF;
 END IF;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform FROM PUBLIC;
CREATE FUNCTION platform.reserve(o uuid,u uuid,k uuid,t text,a int,r int) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE mail text; covered boolean;
BEGIN
 PERFORM set_config('app.current_organization_id',o::text,true);
 SELECT billing_email, current_period_end>now() AND plan_status IN ('active','past_due','canceled')
 INTO mail,covered FROM public.organizations WHERE id=o AND billing_email LIKE '%@%' AND billing_giro IS NOT NULL AND trim(billing_city)<>'' AND trim(billing_municipality)<>'' AND trim(billing_address)<>''
 AND billing_legal_name IS NOT NULL AND billing_rut IS NOT NULL
 AND EXISTS(SELECT FROM public.memberships WHERE organization_id=o AND user_id=u AND role IN ('owner','admin'))
 FOR UPDATE;
 IF mail IS NULL THEN RETURN NULL; END IF;
 -- Return the same checkout conflict as one_subscription until paid access ends.
 IF covered THEN RAISE EXCEPTION 'paid period still active' USING ERRCODE='23505'; END IF;
 INSERT INTO platform.contracts(id,org,actor,plan,amount,uf_rate) VALUES(k,o,u,t,a,r);
 RETURN mail;
END $$;
CREATE FUNCTION platform.attach(k uuid,p text,link text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 UPDATE platform.contracts SET provider_id=p,url=link,state=CASE WHEN p IS NULL THEN 'failed' ELSE 'pending' END WHERE id=k AND state='creating'
$$;
CREATE FUNCTION platform.enqueue(t text,r text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 INSERT INTO platform.jobs AS j(topic,resource) VALUES(t,r)
 ON CONFLICT(topic,resource) DO UPDATE SET generation=j.generation+1,available=now(),attempts=0
$$;
CREATE FUNCTION platform.lease() RETURNS TABLE(topic text,resource text,generation bigint) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 WITH due AS (SELECT id FROM platform.contracts WHERE provider_id IS NOT NULL AND next_check<=now() AND state<>'cancelled' ORDER BY next_check LIMIT 5 FOR UPDATE SKIP LOCKED),
 moved AS (UPDATE platform.contracts SET next_check=now()+interval '6 hours' WHERE id IN(SELECT id FROM due) RETURNING provider_id)
 INSERT INTO platform.jobs SELECT 'subscription_preapproval',provider_id FROM moved ON CONFLICT DO NOTHING;
 RETURN QUERY UPDATE platform.jobs j SET available=now()+interval '1 minute'*least(360,1<<least(attempts,9)),attempts=attempts+1
 WHERE (j.topic,j.resource) IN (SELECT z.topic,z.resource FROM platform.jobs z WHERE z.available<=now() AND (z.topic NOT LIKE 'dte.%' OR (z.topic='dte.approved' AND z.attempts=0)) ORDER BY z.available LIMIT 1 FOR UPDATE SKIP LOCKED)
 RETURNING j.topic,j.resource,j.generation;
END $$;
CREATE FUNCTION platform.finish(t text,r text,g bigint) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 DELETE FROM platform.jobs WHERE topic=t AND resource=r AND generation=g
$$;
CREATE FUNCTION platform.contract(p text) RETURNS TABLE(k uuid,a integer) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT id,amount FROM platform.contracts WHERE provider_id=p
$$;
CREATE FUNCTION platform.sync(p text,s text,n timestamptz,m timestamptz) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE o uuid;
BEGIN
 UPDATE platform.contracts SET state=s,next_charge=n,modified=m WHERE provider_id=p AND (modified IS NULL OR modified<m) RETURNING org INTO o;
 IF o IS NOT NULL THEN
 INSERT INTO platform.history(org,action,details) VALUES(o,'subscription.'||s,jsonb_build_object('next',n));
 END IF;
END $$;
CREATE FUNCTION platform.access(o uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE x public.organizations; previous_org text := current_setting('app.current_organization_id',true);
BEGIN
 PERFORM set_config('app.current_organization_id',o::text,true);
 SELECT * INTO STRICT x FROM public.organizations WHERE id=o;
 PERFORM set_config('app.current_organization_id',coalesce(previous_org,''),true);
 IF x.plan_status='trialing' THEN RETURN CASE WHEN x.trial_ends_at>now() THEN 'trialing' ELSE 'expired' END; END IF;
 IF x.current_period_end>now() AND x.plan_status IN ('active','past_due','canceled') THEN RETURN 'active'; END IF;
 IF x.plan_status IN ('active','past_due') AND x.current_period_end+interval '7 days'>now() AND EXISTS(SELECT FROM platform.contracts WHERE org=o AND state IN ('authorized','paused')) THEN RETURN 'past_due'; END IF;
 RETURN CASE WHEN x.plan_status='pending_payment' THEN 'pending_payment' ELSE 'expired' END;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform FROM PUBLIC;

-- Grant control schema only to a dedicated, separately provisioned login.
CREATE TABLE control.operators(uid uuid PRIMARY KEY REFERENCES public.users,subject text NOT NULL UNIQUE,
 enrollment_hash text, credential text, challenge text, session_id uuid, deadline timestamptz, verified_until timestamptz);
CREATE FUNCTION control.session_for(u uuid,a text) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.id FROM platform.sessions s JOIN control.operators op ON op.uid=s.uid JOIN public.users x ON x.id=op.uid AND x.idp_subject=op.subject
 WHERE s.uid=u AND s.access_id=a AND platform.valid_session(u,a)
$$;

CREATE FUNCTION control.dashboard(u uuid,section text,q text,skip int) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE rows jsonb; metrics jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM control.operators WHERE uid=u) THEN RAISE EXCEPTION 'forbidden'; END IF;
 WITH paid AS (SELECT DISTINCT ON(k.org) k.org,k.plan,k.state FROM platform.contracts k JOIN platform.charges x ON x.contract=k.id
 WHERE x.status='approved' AND x.due<=now() AND x.due+interval '1 month'>now() ORDER BY k.org,x.due DESC)
 SELECT jsonb_build_object('paying',count(*),
 'payers',(SELECT count(DISTINCT coalesce(o.billing_rut,o.rut)) FROM paid p JOIN public.organizations o ON o.id=p.org),
 'mrr',coalesce(sum(CASE WHEN state='cancelled' THEN 0 WHEN plan='base' THEN 1.5 ELSE 3 END),0),
 'trials',(SELECT count(*) FROM public.organizations WHERE plan_status='trialing' AND trial_ends_at>now()),
 'users',(SELECT count(*) FROM public.users),
 'collected',(SELECT coalesce(sum(amount-refunded),0) FROM platform.charges WHERE status='approved' AND paid>=date_trunc('month',now() AT TIME ZONE 'America/Santiago') AT TIME ZONE 'America/Santiago'),
 'past_due',(SELECT count(*) FROM public.organizations o WHERE platform.access(o.id)='past_due'),
 'cancelled',(SELECT count(*) FROM platform.contracts WHERE state='cancelled'),
 'issues',(SELECT count(*) FROM platform.jobs WHERE attempts>=3 OR topic LIKE 'dte.%')) INTO metrics FROM paid;
 IF section='users' THEN
 SELECT jsonb_agg(t) INTO rows FROM (SELECT x.id,x.email,x.full_name,x.last_login_at,b.target IS NOT NULL blocked,
 (SELECT string_agg(o.legal_name||' ('||m.role||')',', ') FROM public.memberships m JOIN public.organizations o ON o.id=m.organization_id WHERE m.user_id=x.id) companies
 FROM public.users x LEFT JOIN platform.blocks b ON b.target=x.id WHERE concat_ws(' ',x.email,x.full_name) ILIKE '%'||q||'%' ORDER BY x.created_at DESC,x.id LIMIT 50 OFFSET skip)t;
 ELSIF section='memberships' THEN
 SELECT jsonb_agg(t) INTO rows FROM (SELECT m.id,m.email,o.legal_name,o.rut,m.role,m.invite_until
 FROM public.memberships m JOIN public.organizations o ON o.id=m.organization_id
 WHERE concat_ws(' ',o.legal_name,o.rut,m.email,m.role) ILIKE '%'||q||'%' ORDER BY o.legal_name,m.email,m.id LIMIT 50 OFFSET skip)t;
 ELSIF section='organizations' THEN
 SELECT jsonb_agg(t) INTO rows FROM (SELECT o.id,o.legal_name,o.rut,o.plan,platform.access(o.id) status,o.current_period_end,o.trial_ends_at,o.billing_email,b.target IS NOT NULL blocked,
 (SELECT string_agg(m.email||' ('||m.role||')',', ') FROM public.memberships m WHERE m.organization_id=o.id) members
 FROM public.organizations o LEFT JOIN platform.blocks b ON b.target=o.id WHERE concat_ws(' ',o.rut,o.legal_name,o.billing_email) ILIKE '%'||q||'%' ORDER BY o.created_at DESC,o.id LIMIT 50 OFFSET skip)t;
 ELSIF section='payments' THEN
 SELECT jsonb_agg(t) INTO rows FROM (SELECT o.legal_name,o.rut,coalesce(o.billing_rut,o.rut) billing_rut,o.billing_email,(SELECT email FROM public.users WHERE id=k.actor) initiated_by,k.created,k.plan,k.state,k.provider_id,k.next_charge,x.invoice,x.payment,x.status,x.amount,x.due,x.paid,x.attempts,x.detail,x.refunded,
 (SELECT folio FROM platform.documents WHERE invoice=x.invoice) folio,
 (SELECT string_agg(topic,', ') FROM platform.jobs WHERE resource=x.invoice AND topic LIKE 'dte.%') tax
 FROM platform.contracts k JOIN public.organizations o ON o.id=k.org LEFT JOIN platform.charges x ON x.contract=k.id WHERE concat_ws(' ',o.legal_name,o.rut,o.billing_rut,o.billing_email,k.provider_id,x.payment,x.status) ILIKE '%'||q||'%' ORDER BY k.created DESC,x.due DESC,k.id LIMIT 50 OFFSET skip)t;
 ELSE
 SELECT jsonb_agg(t) INTO rows FROM (SELECT at,actor,org,action,details::text FROM platform.history ORDER BY id DESC LIMIT 50 OFFSET skip)t;
 END IF;
 RETURN jsonb_build_object('metrics',metrics,'rows',coalesce(rows,'[]'))::text;
END $$;
CREATE FUNCTION control.manage(u uuid,t uuid,cmd text,reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE company boolean; member public.memberships;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(t::text));
 IF cmd IN ('owner','admin','consultant','quality_coordinator','remove') THEN
 IF NOT EXISTS(SELECT FROM control.operators WHERE uid=u) OR coalesce(length(trim(reason)),0) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'forbidden'; END IF;
 SELECT * INTO STRICT member FROM public.memberships WHERE id=t FOR UPDATE;
 IF member.role='owner' OR member.user_id=u THEN RAISE EXCEPTION 'protected'; END IF;
 PERFORM 1 FROM public.organizations WHERE id=member.organization_id FOR UPDATE;
 IF cmd='remove' THEN DELETE FROM public.memberships WHERE id=t;
 ELSE
 IF cmd='owner' THEN
 IF member.invite_until IS NOT NULL OR EXISTS(SELECT FROM platform.blocks WHERE target=member.user_id) OR NOT EXISTS(SELECT FROM public.users WHERE id=member.user_id) THEN RAISE EXCEPTION 'inactive'; END IF;
 UPDATE public.memberships SET role='admin',updated_at=now() WHERE organization_id=member.organization_id AND role='owner';
 END IF;
 UPDATE public.memberships SET role=cmd,updated_at=now() WHERE id=t;
 END IF;
 INSERT INTO platform.history(org,actor,action,details) VALUES(member.organization_id,u,'membership.'||cmd,jsonb_build_object('id',t,'old',member.role,'reason',reason));
 RETURN;
 END IF;
 SELECT EXISTS(SELECT FROM public.organizations WHERE id=t) INTO company;
 IF NOT EXISTS(SELECT FROM control.operators WHERE uid=u) OR EXISTS(SELECT FROM control.operators WHERE uid=t)
 OR (NOT company AND NOT EXISTS(SELECT FROM public.users WHERE id=t)) OR length(trim(reason)) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'forbidden'; END IF;
 IF cmd='block' THEN INSERT INTO platform.blocks VALUES(t) ON CONFLICT DO NOTHING;
 ELSIF cmd='restore' THEN DELETE FROM platform.blocks WHERE target=t;
 ELSIF cmd='extend' AND company THEN
 UPDATE public.organizations SET trial_ends_at=greatest(now(),trial_ends_at)+interval '7 days' WHERE id=t AND plan_status='trialing';
 IF NOT FOUND THEN RAISE EXCEPTION 'not trial'; END IF;
 ELSIF cmd<>'revoke' OR company THEN RAISE EXCEPTION 'bad command'; END IF;
 IF NOT company AND cmd IN ('block','revoke') THEN DELETE FROM platform.sessions WHERE uid=t; END IF;
 INSERT INTO platform.history(org,actor,action,details) VALUES(CASE WHEN company THEN t END,u,cmd,jsonb_build_object('target',t,'reason',reason));
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA control FROM PUBLIC;
DO $$ BEGIN IF EXISTS(SELECT FROM pg_roles WHERE rolname='otec_platform') THEN
 GRANT USAGE ON SCHEMA control TO otec_platform;
 GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA control TO otec_platform;
 GRANT SELECT,UPDATE(challenge,credential,session_id,deadline,verified_until,enrollment_hash) ON control.operators TO otec_platform;
END IF; END $$;

CREATE TABLE platform.documents(invoice text PRIMARY KEY REFERENCES platform.charges, requested timestamptz DEFAULT now(), remote_id text UNIQUE, folio text, recipient jsonb NOT NULL);
CREATE FUNCTION platform.claim_document(i text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE o uuid; body jsonb;
BEGIN
 SELECT k.org INTO o FROM platform.charges x JOIN platform.contracts k ON x.contract=k.id WHERE x.invoice=i AND x.status='approved';
 IF o IS NULL THEN RETURN NULL; END IF;
 PERFORM set_config('app.current_organization_id',o::text,true);
 INSERT INTO platform.documents(invoice,recipient)
 SELECT i,jsonb_build_object('code',replace(billing_rut,'.',''),'company',billing_legal_name,'activity',billing_giro,'city',billing_city,'municipality',billing_municipality,
 'address',billing_address,'email',billing_email,'companyOrPerson',1) FROM public.organizations WHERE id=o
 ON CONFLICT DO NOTHING RETURNING recipient INTO body;
 IF body IS NULL THEN RETURN NULL; END IF;
 RETURN (SELECT jsonb_build_object('client',body,'amount',x.amount,'plan',k.plan,'date',extract(epoch from date_trunc('day',x.paid AT TIME ZONE 'America/Santiago'))::bigint)::text
 FROM platform.charges x JOIN platform.contracts k ON x.contract=k.id WHERE x.invoice=i);
END $$;
CREATE FUNCTION platform.document_sent(i text,r text,f text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 UPDATE platform.documents SET remote_id=r,folio=f WHERE invoice=i AND remote_id IS NULL
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform FROM PUBLIC;
CREATE FUNCTION platform.summary(o uuid) RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT json_build_object('provider_id',provider_id,'amount',amount,'state',state,'next_charge',next_charge,
 'link',CASE WHEN state='pending' THEN url END,
 'charges',(SELECT coalesce(json_agg(z),'[]') FROM (SELECT x.due,x.status,x.paid,x.amount,x.payment,x.detail,x.attempts,x.refunded,d.folio FROM platform.charges x JOIN platform.contracts c ON c.id=x.contract LEFT JOIN platform.documents d ON d.invoice=x.invoice WHERE c.org=o ORDER BY x.due DESC LIMIT 12)z))::text
 FROM platform.contracts WHERE org=o AND state<>'failed' ORDER BY created DESC LIMIT 1
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform FROM PUBLIC;

CREATE FUNCTION platform.check_seats() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE capacity int;
BEGIN
 IF NEW.role='consultant' OR (TG_OP='UPDATE' AND OLD.role<>'consultant' AND OLD.organization_id=NEW.organization_id) THEN RETURN NEW; END IF;
 SELECT CASE WHEN plan='pro' THEN 8 ELSE 2 END INTO STRICT capacity FROM public.organizations WHERE id=NEW.organization_id FOR UPDATE;
 IF (SELECT count(*) FROM public.memberships WHERE organization_id=NEW.organization_id AND role<>'consultant')>=capacity THEN
 RAISE EXCEPTION 'internal seat limit' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER enforce_seats BEFORE INSERT OR UPDATE OF role,organization_id ON public.memberships FOR EACH ROW EXECUTE FUNCTION platform.check_seats();

CREATE FUNCTION platform.check_trial() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.created_by_user_id IS NOT NULL AND NEW.plan_status='trialing' THEN
 PERFORM pg_advisory_xact_lock(hashtext(NEW.created_by_user_id::text));
 IF EXISTS(SELECT FROM public.organizations WHERE created_by_user_id=NEW.created_by_user_id) THEN
 NEW.plan_status:='pending_payment';NEW.plan:='base';NEW.trial_ends_at:=now();
 END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER enforce_trial BEFORE INSERT ON public.organizations FOR EACH ROW EXECUTE FUNCTION platform.check_trial();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform FROM PUBLIC;

-- Private financial and identity records are reachable only through the functions above.
DO $$ DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['platform.blocks','platform.sessions','platform.contracts','platform.charges','platform.jobs','platform.documents','platform.history'] LOOP
 EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',tab);
 EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY',tab);
 EXECUTE format('CREATE POLICY service_owner ON %s TO CURRENT_USER USING(true) WITH CHECK(true)',tab);
 END LOOP;
END $$;

-- A pending invitation reserves a seat but has no real user binding until acceptance.

UPDATE public.memberships m SET invite_until=now()+interval '7 days'
 WHERE NOT EXISTS(SELECT FROM public.users u WHERE u.id=m.user_id);
CREATE FUNCTION platform.require_acceptance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.invite_until IS NOT NULL AND NEW.invite_until IS NOT NULL THEN RETURN NULL; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER protect_invite BEFORE UPDATE OF user_id ON public.memberships FOR EACH ROW EXECUTE FUNCTION platform.require_acceptance();

CREATE FUNCTION platform.invite(o uuid,u uuid,mail text,r text)
RETURNS TABLE(id uuid,organization_id uuid,user_id uuid,email text,full_name text,avatar_url text,role text,is_pending boolean,created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF r NOT IN ('consultant','admin','quality_coordinator') OR NOT EXISTS(
 SELECT FROM public.memberships m WHERE m.user_id=u AND m.organization_id=o AND m.role IN ('owner','admin')) THEN RAISE EXCEPTION 'denied'; END IF;
 PERFORM 1 FROM public.organizations WHERE public.organizations.id=o FOR UPDATE;
 DELETE FROM public.memberships m WHERE m.organization_id=o AND m.invite_until<=now();
 IF EXISTS(SELECT FROM public.memberships m WHERE m.organization_id=o AND lower(m.email)=lower(trim(mail))) THEN RAISE EXCEPTION 'duplicate' USING ERRCODE='23505'; END IF;
 RETURN QUERY INSERT INTO public.memberships AS m(organization_id,user_id,email,role,invite_until)
 VALUES(o,gen_random_uuid(),lower(trim(mail)),r,now()+interval '7 days')
 RETURNING m.id,m.organization_id,m.user_id,m.email,NULL::text,NULL::text,m.role,true,m.created_at;
END $$;
CREATE FUNCTION platform.invitations(u uuid,i uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE mail text;
BEGIN
 SELECT lower(email) INTO STRICT mail FROM public.users WHERE id=u AND email_verified;
 IF i IS NOT NULL THEN
 UPDATE public.memberships SET user_id=u,invite_until=NULL,updated_at=now() WHERE id=i AND lower(email)=mail AND invite_until>now() AND platform.available(organization_id);
 IF NOT FOUND THEN RAISE EXCEPTION 'expired'; END IF;
 END IF;
 RETURN (SELECT coalesce(json_agg(json_build_object('id',m.id,'name',o.legal_name,'role',m.role,'until',m.invite_until)),'[]')::text FROM public.memberships m JOIN public.organizations o ON o.id=m.organization_id WHERE lower(m.email)=mail AND m.invite_until>now() AND platform.available(o.id));
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform FROM PUBLIC;
