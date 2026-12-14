BEGIN;
insert into users(id,idp_subject,email) values ('00000000-0000-0000-0000-000000000001','google:123','one@example.com');
insert into organizations(id,rut,legal_name,slug) values ('00000000-0000-0000-0000-000000000002','1-9','Uno','uno');
set role otec_app;
select platform.start_session('00000000-0000-0000-0000-000000000001','access','refresh');
do $$ begin
if not platform.valid_session('00000000-0000-0000-0000-000000000001','access') then raise exception 'invalid'; end if;
if has_schema_privilege('otec_app','control','usage') then raise exception 'admin access'; end if;
end $$;
reset role;
insert into platform.contracts(id,org,plan,amount,provider_id,actor,uf_rate) values ('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000002','base',60000,'abc','00000000-0000-0000-0000-000000000001',40000);
do $$ declare i int; begin
for i in 1..2 loop
perform platform.record_charge('abc','invoice','pay','approved',60000,now(),now(),now());
end loop;
if (select count(*) from platform.charges)<>1 or (select plan_status from organizations limit 1)<>'active' then raise exception 'activation'; end if;
perform platform.record_charge('abc','invoice','pay','refunded',60000,now(),now(),now()+interval '1 second');
if (select plan_status from organizations limit 1)='active' then raise exception 'refund'; end if;
end $$;
select platform.enqueue('payment','1');
select * from platform.lease();
insert into control.operators(uid,subject) values ('00000000-0000-0000-0000-000000000001','google:123');
set role otec_platform;
select control.dashboard('00000000-0000-0000-0000-000000000001','organizations','',0);
reset role;
select platform.claim_document('invoice');
select platform.summary('00000000-0000-0000-0000-000000000002');
do $$ declare u uuid:='00000000-0000-0000-0000-000000000001';o uuid:='00000000-0000-0000-0000-000000000002';
begin
 if not platform.rotate(u,'refresh','access2','refresh2') or platform.valid_session(u,'access') then raise exception 'rotation'; end if;
 perform platform.end_session('access2','refresh2');
 if platform.valid_session(u,'access2') then raise exception 'logout'; end if;
 perform platform.record_charge('abc','invoice','pay','approved',60000,now(),now(),now()-interval '1 day');
 if (select status from platform.charges where invoice='invoice')<>'refunded' then raise exception 'stale'; end if;
 perform platform.record_charge('abc','second','two','approved',60000,now(),now(),now());
 if (control.dashboard(u,'payments','',0)::jsonb#>>'{metrics,payers}') is distinct from '1' then raise exception 'payers'; end if;
 if platform.claim_document('second') is null or platform.claim_document('second') is not null then raise exception 'duplicate document'; end if;
 -- Cancelling renewal must not allow a second charge during the paid month.
 insert into memberships(organization_id,user_id,email,role) values(o,u,'one@example.com','owner');
 update organizations set billing_email='one@example.com', billing_giro='Capacitación', billing_city='Santiago',
   billing_municipality='Santiago', billing_address='Uno 1', billing_rut=rut, billing_legal_name=legal_name where id=o;
 update platform.contracts set state='cancelled' where org=o;
 begin
  perform platform.reserve(o,u,gen_random_uuid(),'pro',120000,40000);
  raise exception 'overlapping paid subscription';
 exception when unique_violation then null;
 end;
 perform set_config('app.current_organization_id',u::text,true);
 if platform.access(o)<>'active' or current_setting('app.current_organization_id')<>u::text then
  raise exception 'paid access or tenant context lost';
 end if;
 update platform.contracts set state='authorized' where org=o;
 update organizations set current_period_end=now()-interval '6 days' where id=o;
 if platform.access(o)<>'past_due' then raise exception 'grace'; end if;
 update organizations set current_period_end=now()-interval '8 days' where id=o;
 if platform.access(o)<>'expired' then raise exception 'expiry'; end if;
 update platform.contracts set state='cancelled' where org=o;
 if platform.reserve(o,u,gen_random_uuid(),'pro',120000,40000) is null then raise exception 'resubscription'; end if;
 perform control.manage(u,o,'block','test isolation');
 if platform.available(o) then raise exception 'suspension'; end if;
end $$;
ROLLBACK;
begin;
insert into organizations(id,rut,legal_name,slug) values ('00000000-0000-0000-0000-000000000003','2-7','Dos','dos');
do $$ declare o uuid := '00000000-0000-0000-0000-000000000003'; begin
 insert into memberships(organization_id,user_id,email,role) values(o,gen_random_uuid(),'a@example.com','owner'),(o,gen_random_uuid(),'b@example.com','admin'),(o,gen_random_uuid(),'c@example.com','consultant');
 begin
  update memberships set role='admin' where organization_id=o and role='consultant';
  raise exception 'promotion exceeded seats';
 exception when check_violation then null;
 end;
end $$;
rollback;
begin;
do $$ declare u uuid:=gen_random_uuid();v uuid:=gen_random_uuid();o uuid:=gen_random_uuid();i uuid;
begin
 insert into users(id,idp_subject,email) values(u,'google:owner','a@example.com'),(v,'google:member','b@example.com');
 insert into organizations(id,rut,legal_name,slug) values(o,'3-5','Tres','tres');
 insert into memberships(organization_id,user_id,email,role) values(o,u,'a@example.com','owner');
 select id into i from platform.invite(o,u,'b@example.com','consultant');
 if exists(select from memberships where user_id=v) then raise exception 'invite granted access'; end if;
 perform platform.invitations(v,i);
 insert into control.operators(uid,subject) values(u,'google:owner');
 perform control.manage(u,i,'admin','test member');
 if not exists(select from memberships where id=i and role='admin') then raise exception 'admin'; end if;
 if not exists(select from memberships where user_id=v and organization_id=o) then raise exception 'not linked'; end if;
end $$;
rollback;
BEGIN;
DO $$ DECLARE u uuid:=gen_random_uuid();o uuid:=gen_random_uuid();i uuid; event_id uuid; msg record;
BEGIN
 INSERT INTO users(id,email,idp_subject) VALUES(u,'owner@example.com','google:events');
 INSERT INTO organizations(id,slug,legal_name,rut,created_by_user_id,trial_ends_at) VALUES(o,'piloto','Piloto','1-9',u,now()+interval '2 days');
 INSERT INTO memberships(organization_id,user_id,email,role) VALUES(o,u,'owner@example.com','owner');
 SELECT id INTO i FROM platform.invite(o,u,'team@example.com','consultant');
 PERFORM platform.schedule_mail(); PERFORM platform.schedule_mail();
 IF (SELECT count(*) FROM platform.mail WHERE kind='trial12' AND org=o)<>1 THEN RAISE EXCEPTION 'duplicate or missing trial reminder'; END IF;
 IF NOT EXISTS(SELECT FROM platform.mail WHERE kind='invite' AND org=o) THEN RAISE EXCEPTION 'invitation'; END IF;
 FOR msg IN SELECT * FROM platform.take_mail() LOOP
  event_id:=msg.mid;
  PERFORM platform.delivery(event_id,'test-msg','delivered');
  PERFORM platform.delivery(event_id,'test-msg','accepted');
  IF NOT EXISTS(SELECT FROM platform.mail WHERE id=event_id AND state='delivered') THEN RAISE EXCEPTION 'delivery downgrade'; END IF;
  PERFORM platform.delivery(event_id,'test-msg','complaint');
  IF EXISTS(SELECT FROM platform.take_mail() t WHERE t.address=msg.address) THEN RAISE EXCEPTION 'complaint suppression'; END IF;
 END LOOP;
 IF event_id IS NULL THEN RAISE EXCEPTION 'nothing claimed'; END IF;
 INSERT INTO control.operators(uid,subject) VALUES(u,'google:events');
 IF control.insights(u,'timeline','Piloto',0)::jsonb#>>'{rows,0,legal_name}' IS DISTINCT FROM 'Piloto' THEN RAISE EXCEPTION 'timeline'; END IF;
 IF jsonb_array_length(control.insights(u,'issues','',0)::jsonb->'series')<>6 THEN RAISE EXCEPTION 'monthly trend'; END IF;
END $$;
ROLLBACK;
BEGIN;
DO $$ DECLARE u uuid:=gen_random_uuid();o uuid:=gen_random_uuid();msg record;
BEGIN
 INSERT INTO users(id,email,idp_subject) VALUES(u,'audit@example.com','google:audit');
 INSERT INTO organizations(id,slug,legal_name,rut,next_audit_date) VALUES(o,'revision','Revisión','1-9',current_date+10);
 INSERT INTO memberships(organization_id,user_id,email,role) VALUES(o,u,'audit@example.com','owner');
 PERFORM platform.schedule_mail();
 UPDATE platform.mail SET state='suppressed' WHERE kind<>'audit';
 SELECT * INTO STRICT msg FROM platform.take_mail();
 IF msg.owner_id IS DISTINCT FROM u OR msg.tenant IS DISTINCT FROM o THEN RAISE EXCEPTION 'audit scope'; END IF;
END $$;
ROLLBACK;
