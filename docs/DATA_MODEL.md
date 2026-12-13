# Modelo de Datos — OTEC Al Día

Three stores: **PostgreSQL 16** (relational system of record), **DynamoDB** (append-only audit trail, magic tokens, readiness cache, rate limits, idempotency), **S3** (evidence files). Every operational record maps to an NCh 2728:2015 clause (4–10).

## 1. NCh 2728:2015 Clause Map

| Clause | Topic | Main records |
|---|---|---|
| 4 | Contexto de la organización | `organizations`, `billing_events`, `sgc_documents` (alcance, partes interesadas) |
| 5 | Liderazgo | `sgc_documents` (`POL-01` Política de Calidad), `memberships` |
| 6 | Planificación | `quality_objectives`, `sgc_documents` (`MTZ-01` Matriz de Riesgos y Oportunidades) |
| 7 | Apoyo (relatores, proveedores, documentos) | `relators`, `suppliers`, `evaluations`, `sgc_documents` (*Lista Maestra*) |
| 8 | Operación | `courses`, `course_runs`, `participants` (incl. `diploma_code`), S3 `course-runs/` |
| 9 | Evaluación del desempeño | `survey_responses`, `internal_audits`, `management_reviews`, `audit_rooms` |
| 10 | Mejora | `non_conformities` (CAPA + public *Buzón de Reclamos* with `origin = 'complaint'`) |

> Canonical NCh 2728:2015 clause metadata (`CLAUSES`, Clauses 4–10) is served directly from `backend/src/domain/nch2728.rs` (`GET /api/v1/nch2728/clauses`).

## 2. PostgreSQL Schema (Migrations `0001`–`0006`)

Conventions: `uuid` PKs (`gen_random_uuid()`), `timestamptz` UTC, `organization_id uuid NOT NULL` on every tenant table, forward-only SQL migrations in `backend/migrations/` applied via `scripts/migrate.mjs`:

1. `0001_initial_schema.sql` — Core tables: `organizations`, `memberships`, `courses`, `relators`, `suppliers`, `course_runs`, `participants`, `sgc_documents`, `quality_objectives`, `survey_responses`, `non_conformities`, `internal_audits`, `management_reviews`, `audit_rooms`.
2. `0002_rls_policies.sql` — `app_current_org()`, `app_current_user()`, `ENABLE`/`FORCE ROW LEVEL SECURITY` and `tenant_isolation` / `membership_*` / `org_*` policies (including `consultant` multi-OTEC read access via `memberships`).
3. `0003_core_modules_extensions.sql` — Onboarding/branding fields on `organizations`; syllabus/objectives on `courses`; client/OTIC/evidence/survey unlock fields on `course_runs`; grades/pass/diploma index on `participants`; dossier keys & canonical statuses (`habilitado` \| `docs_pendientes` \| `evaluacion_vencida`) on `relators`; evaluation metadata on `suppliers`; new RLS table `evaluations`; `content_md`/`approved_by` on `sgc_documents`; `metric_key`/`operator` on `quality_objectives`; `participant_id`/`respondent_type`/`scores_json` on `survey_responses`; 4-step CAPA & complaint metadata on `non_conformities`; approval/report fields on `management_reviews`; `cycle_year`/`pin_hash` on `audit_rooms`.
4. `0004_phase6_billing_and_leads.sql` — Phase 6 GTM & Launch:
   - `organizations` billing/trial columns: `plan_status` (`trialing` \| `active` \| `past_due` \| `canceled` \| `expired`), `trial_starts_at`, `trial_ends_at` (+14 days), `billing_provider` (`flow` \| `mercado_pago`), `provider_customer_id`, `provider_subscription_id`, `current_period_start`, `current_period_end`, and `plan CHECK (plan IN ('trial', 'base', 'pro'))`.
   - New RLS-protected tenant table `billing_events`: webhook & subscription ledger with `UNIQUE (provider, external_event_id)` for idempotency (`provider`, `external_event_id`, `event_type`, `plan`, `amount_uf`, `amount_clp`, `status`, `payload_json`, `received_at`).
   - New global (non-tenant) public acquisition table `self_assessment_leads`: stores public `/autodiagnostico` 15-question submissions (`otec_name`, `rut`, `contact_name`, `email`, `phone`, `modalities`, `answers_json`, `total_score`, `traffic_light`, `clause_scores_json`, `gaps_json`, `report_token_hash UNIQUE`, `idempotency_key UNIQUE`, `created_at`). Intentionally global because prospective OTECs are not yet onboarded; never exposed via tenant endpoints.
5. `0005_google_oauth_users.sql` — Google OAuth 2.0 / OIDC personal identities (`users` with RLS), pending email invite auto-linking (`app_authenticate_google_user`), and trial OTEC bootstrap (`app_bootstrap_organization_for_user`).
6. `0006_profiles_team_and_billing_guardrails.sql` — Personal profiles (`phone`, `onboarding_intent`, `notification_prefs`, `app_update_user_profile`), multi-OTEC anti-trial-hopping (`created_by_user_id`, `pending_payment` status on 2nd+ OTEC), per-RUT SII billing metadata (`billing_rut`, `billing_legal_name`, `billing_giro`, `billing_email`), immediate/pending team invites (`app_invite_org_member`), and atomic ownership transfer (`app_transfer_organization_ownership`).

## 3. Row Level Security & Database Roles

```sql
-- Applied to every tenant table T (including evaluations and billing_events):
ALTER TABLE T ENABLE ROW LEVEL SECURITY;
ALTER TABLE T FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON T
  USING (
    organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
    OR organization_id IN (
      SELECT m.organization_id FROM memberships m
      WHERE m.user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        AND m.role = 'consultant'
    )
  )
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
  );
```

- **Role Separation:**
  - `otec_admin` (RDS master / table owner, credentials in SSM `db/admin-username` & `db/admin-password`): used **only** by `scripts/migrate.mjs` to apply DDL migrations and maintain grants.
  - `otec_app` (runtime Lambda role, credentials in SSM `db/username` & `db/password`): provisioned & verified idempotently by `scripts/migrate.mjs` with `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`, DML-only grants on `public` tables/sequences, and `REVOKE ALL ON TABLE schema_migrations`.
- **Per-Request Transaction:** `BEGIN; SELECT set_config('app.current_organization_id', $1, true), set_config('app.current_user_id', $2, true);` → queries → `COMMIT`. Unset settings evaluate to `NULL` → zero rows returned.
- **Deployment RLS Gate:** `scripts/migrate.mjs` verifies after every migration run that `otec_app` has `rolsuper = false AND rolbypassrls = false` and that every non-global table in `public` has `relrowsecurity = true AND relforcerowsecurity = true`.

## 4. DynamoDB Single Table `otec-aldia-${stage}-core`

`PAY_PER_REQUEST`; keys `PK`, `SK`; index `GSI1` (`GSI1PK`, `GSI1SK`); TTL attribute `expires_at` (epoch seconds); PITR enabled in `prod`.

| # | Entity / Pattern | `PK` | `SK` | `GSI1PK` / `GSI1SK` | TTL |
|---|---|---|---|---|---|
| 1 | Append immutable audit event | `ORG#<org_id>#AUDIT` | `TS#<iso8601>#<ulid>` | `ORG#<org_id>#CLAUSE#<4..10>` / `TS#<iso8601>#<ulid>` | None (≥3 yrs) |
| 2 | Magic token (`relator_upload`, `qr_survey`, `client_survey`, `audit_room`, `diploma_verify`) | `TOKEN#<sha256>` | `META` | — | `expires_at` |
| 3 | Cached current-year readiness score | `ORG#<org_id>#READINESS` | `CYCLE#<year>#v2` | — | +300s (stale marker on invalidate) |
| 4 | Sliding-window rate limit counter (`survey`, `complaint`, `audit_pin`, `self_assessment`) | `RATELIMIT#<scope>#<key>` | `WIN#<epoch_bucket>` | — | Window end + 60s |
| 5 | Billing webhook idempotency (`flow`, `mercado_pago`) | `IDEM#billing#<provider>#<event_id>` | `META` | — | +30 days |
| 6 | Lead magnet idempotency | `IDEM#self_assessment#<sha256_key>` | `META` | — | +24 hours |

Audit events are written with `ConditionExpression: attribute_not_exists(PK)` and server-side UTC timestamps only; never updated or deleted.

## 5. S3 Evidence Layout

Bucket `otec-aldia-${stage}-evidence-${account}-${region}`: versioned, SSE-S3, block public access, TLS-only policy, lifecycle transitions to Glacier Instant Retrieval after 365 days and retains noncurrent versions for 4 years (covering the full NCh 2728 3-year certification cycle). Keys:

`orgs/{organization_id}/{module}/{entity_id}/{filename}`

| Module | Clause | Examples |
|---|---|---|
| `branding` | 4 | OTEC logo, Director signature |
| `sgc` | 4–7 | *Lista Maestra* PDFs, Política de Calidad |
| `relators` | 7 | CV, títulos, contrato, REUF |
| `suppliers` | 7 | Evaluaciones, contratos |
| `course-runs` | 8 | Asistencia (LCE/SIRA), notas, syllabus |
| `audits` | 9 | Informe de Auditoría Interna, Acta de Revisión por la Dirección |
| `improvement` | 10 | Evidencia de No Conformidad / Acción Correctiva |

Access is exclusively through backend-issued presigned URLs (≤5 min TTL); the backend derives the `orgs/{organization_id}/` prefix from the authenticated or token-scoped tenant context, never from client input.
