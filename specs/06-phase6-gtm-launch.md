# 06 — Phase 6: Billing & Plan Gating, Consultant Multi-OTEC Switcher & Public Lead Magnet (GTM & Launch)

> **Status:** Canonical Phase 6 Contract  
> **Consumers:** `backend/` (Rust Lambdalith + Axum + SQLx + DynamoDB), `frontend/` (React + TypeScript + Vite + Material UI)  
> **Routes (Frontend):** `/suscripcion` (alias `/app/suscripcion`), `/consultor` (alias `/app/consultor`), `/autodiagnostico` (public zero-login)  
> **NCh 2728:2015 Clauses:** 4 (Contexto / Gobernanza del OTEC), 4–10 (Autodiagnóstico y Semáforo Multi-OTEC)  
> **Follows:** [`specs/00-SDD-CONTRACTS.md`](00-SDD-CONTRACTS.md) (JSON envelopes, RBAC, PostgreSQL RLS, Chilean OTEC vocabulary)

---

## 1. Error Codes, RBAC & Multi-Tenant Header Extensions

### 1.1 Additional Canonical `error.code` Values
Extends `specs/00-SDD-CONTRACTS.md` Section 1.2:

| `error.code` | HTTP Status | Meaning |
|---|---:|---|
| `PLAN_LIMIT_EXCEEDED` | `402 Payment Required` | Active plan quota reached (e.g. trial 2 courses, Base 60 courses/year, or Pro-only capability). `details` MUST include `{ "plan", "limit_kind", "current", "max", "upgrade_url": "/suscripcion" }`. |
| `TRIAL_EXPIRED` | `402 Payment Required` | 14-day free trial ended (or subscription `expired`/`canceled`) without an active paid plan. Read endpoints and `/api/v1/billing/*` remain accessible. |
| `INVALID_WEBHOOK_SIGNATURE` | `401 Unauthorized` | Missing, malformed, or mismatched HMAC signature on Flow.cl or Mercado Pago webhook. |

### 1.2 RBAC Matrix Extension
Extends `specs/00-SDD-CONTRACTS.md` Section 2.3:

| Capability | `owner` | `admin` | `quality_coordinator` | `consultant` |
|---|:---:|:---:|:---:|:---:|
| View current plan, limits & billing history (`GET /api/v1/billing/subscription`) | ✅ | ✅ | ✅ | ✅ |
| Initiate checkout / upgrade plan (`POST /api/v1/billing/checkout`) | ✅ | ✅ | ❌ | ❌ |
| List accessible organizations for switcher (`GET /api/v1/organizations`) | ✅ | ✅ | ✅ | ✅ |
| View Consultant Multi-OTEC overview (`GET /api/v1/consultant/organizations`) | ❌* | ❌* | ❌* | ✅ (linked OTECs only) |

> *\*`GET /api/v1/consultant/organizations` checks whether the authenticated `user_id` holds at least one `consultant` membership in `memberships`; if none exist, it returns `403 FORBIDDEN`. Every returned OTEC is strictly limited to organizations where `(user_id, organization_id)` has `role = 'consultant'`.*

### 1.3 Active Tenant Header (`X-Organization-Id`)
- Both production JWT auth and local `DEV_AUTH=1` MUST honor `X-Organization-Id: <uuid>` (in `DEV_AUTH=1`, accept `X-Organization-Id` first and fall back to `x-dev-org-id` for backward compatibility).
- Switching `X-Organization-Id` MUST verify that the authenticated `user_id` has a valid row in `memberships` for that `organization_id` (returning `403 FORBIDDEN` if not linked) before setting `app.current_organization_id` and `app.current_user_id`.

---

## 2. Exact Database Migration (`backend/migrations/0004_phase6_billing_and_leads.sql`)

Must follow sequential numbering (`0004_phase6_billing_and_leads.sql`, forward-only, backward-compatible).

### 2.1 `organizations` (Billing & Trial Columns)
```sql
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
```

### 2.2 New Tenant Table: `billing_events` (RLS-Protected Webhook & Subscription Ledger)
```sql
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
```

### 2.3 New Global Public Acquisition Table: `self_assessment_leads`
> **Note:** `self_assessment_leads` stores public pre-signup leads from `/autodiagnostico` (prospective OTECs that do not belong to any tenant yet). It is intentionally global (non-tenant) and NEVER exposed through tenant-scoped endpoints.

```sql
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
```

---

## 3. DynamoDB Keys & SSM Parameter Store Contract

### 3.1 DynamoDB Single-Table Additions (`otec-aldia-${stage}-core`)
Extends `specs/00-SDD-CONTRACTS.md` Section 4:

| Pattern | `PK` | `SK` | Attributes | TTL (`expires_at`) |
|---|---|---|---|---|
| **Billing Webhook Idempotency** | `IDEM#billing#<provider>#<external_event_id>` | `META` | `provider`, `organization_id`, `status`, `processed_at`, `expires_at` | Epoch secs (+30 days) |
| **Lead Magnet Idempotency** | `IDEM#self_assessment#<sha256_key>` | `META` | `lead_id`, `report_token`, `expires_at` | Epoch secs (+24 hours) |
| **Lead Magnet Rate Limit** | `RATELIMIT#self_assessment#<ip_or_rut>` | `WIN#<epoch_bucket>` | `count` (max 10 / 15 min), `expires_at` | Epoch secs (+15 min) |
| **Billing Audit Events** | `ORG#<org_id>#AUDIT` | `TS#<iso8601>#<ulid>` | `clause = 4`, `action` in `billing_checkout_created` \| `billing_plan_activated` \| `billing_payment_failed` \| `billing_plan_canceled` | None (immutable, ≥3 yrs) |

> **Idempotency Rule:** Write idempotency records with `ConditionExpression: attribute_not_exists(PK)`. A conditional check failure indicates a replay and MUST return `200 OK` without re-applying mutations or duplicating `audit_events`.

### 3.2 SSM Parameter Store & `.env` Keys
Prefix `/otec-aldia/${stage}/` (optional in `CONFIG_SOURCE=env` with safe defaults where indicated):

| SSM Key | `.env` Key | Type | Required | Notes |
|---|---|---|:---:|---|
| `billing/flow-api-key` | `FLOW_API_KEY` | SecureString | Optional (default `""`) | Flow.cl merchant API key |
| `billing/flow-secret-key` | `FLOW_SECRET_KEY` | SecureString | Required for Flow webhooks | HMAC-SHA256 signing & webhook verification secret |
| `billing/mercado-pago-access-token` | `MERCADO_PAGO_ACCESS_TOKEN` | SecureString | Optional (default `""`) | Mercado Pago Subscriptions bearer token |
| `billing/mercado-pago-webhook-secret` | `MERCADO_PAGO_WEBHOOK_SECRET` | SecureString | Required for MP webhooks | HMAC-SHA256 secret for `x-signature` verification |
| `billing/uf-clp-rate` | `BILLING_UF_CLP_RATE` | String | Optional (default `"38500"`) | CLP per 1 UF used for deterministic CLP pricing display & checkout |
| `app/public-base-url` | `APP_PUBLIC_BASE_URL` | String | Optional (default `"http://localhost:5173"`) | Base URL for checkout return & callback links |

---

## 4. Feature 1 — Plan Gating & Billing (Flow.cl & Mercado Pago)

### 4.1 Canonical Plan Tiers (UF-Indexed, Chile)
Pure domain constants in `backend/src/domain/billing.rs`:

| Tier (`plan`) | Display Name | Price (`price_uf`) | Trial Window | `max_course_runs` | `max_users` | `annual_zip_export` | `custom_diploma_template` |
|---|---|---:|---|---:|---:|:---:|:---:|
| `trial` | Prueba Gratis | `0.0` UF | 14 días | `2` (total en prueba) | `2` | `false` | `false` |
| `base` | Plan OTEC Base | `1.5` UF/mes | — | `60` / año calendario | `2` | `false` | `false` |
| `pro` | Plan OTEC Pro | `3.0` UF/mes | — | `null` (ilimitado) | `8` | `true` | `true` |

### 4.2 Plan Gating Rules (`enforce_plan_limit`)
Pure deterministic domain evaluation + service-layer enforcement:
1. **Expired / Inactive check:** If `plan == "trial"` and `now > trial_ends_at`, or `plan_status` is `expired` / `canceled`, block operational write actions (`create_course_run`, `issue_diplomas`, `create_audit_room`) with `402 Payment Required` (`TRIAL_EXPIRED`).
2. **Course Runs quota check (enforced on `POST /api/v1/course-runs`):**
   - For `trial`: count all `course_runs` for the organization; if `count >= 2`, reject with `402 Payment Required` (`PLAN_LIMIT_EXCEEDED`, `limit_kind = "course_runs"`).
   - For `base`: count `course_runs` in current calendar year (`EXTRACT(YEAR FROM starts_on) = current_year`); if `count >= 60`, reject with `402 Payment Required` (`PLAN_LIMIT_EXCEEDED`, `limit_kind = "course_runs"`).
   - For `pro`: unlimited (`Ok(())`).
3. **Never blocked:** Read-only endpoints (`GET /api/v1/*`), billing endpoints (`/api/v1/billing/*`), organization listing/switching, and public zero-login endpoints (`/api/public/*`) remain accessible even when a trial expires so the OTEC can always upgrade or access existing records.

### 4.3 Webhook Signature Verification & Idempotency
1. **Flow.cl (`POST /api/public/webhooks/flow`):**
   - Signature header `X-Flow-Signature` (or JSON field `s`): hex-encoded `HMAC-SHA256(FLOW_SECRET_KEY, canonical_string)` where `canonical_string` concatenates sorted non-signature fields (`amount_clp`, `event_id`, `organization_id`, `plan`, `status`, `token`) as `key1val1key2val2...` (Flow.cl canonical signing rule) or raw request body fallback if `X-Flow-Signature` signs raw body; specifically:
     - **Canonical rule for this contract:** compute `HMAC-SHA256` over the exact raw HTTP request body bytes (when `X-Flow-Signature` header is sent) OR Flow sorted key-value string when `s` field is present. Compare in **constant time**; if `FLOW_SECRET_KEY` is empty or signature mismatches → `401 INVALID_WEBHOOK_SIGNATURE`.
   - Idempotency key: `external_event_id = payload.event_id` (fallback to `payload.token`). Duplicate delivery returns `200 OK { "data": { "ok": true, "idempotent_replay": true } }`.
   - Status mapping:
     - `"paid"` → sets `plan = payload.plan`, `plan_status = "active"`, `billing_provider = "flow"`, `current_period_start = now()`, `current_period_end = now() + 30 days`; appends `audit_event` (`billing_plan_activated`, clause `4`).
     - `"rejected"` → sets `plan_status = "past_due"` (if currently `active`); appends `audit_event` (`billing_payment_failed`, clause `4`).
     - `"canceled"` → sets `plan_status = "canceled"`; appends `audit_event` (`billing_plan_canceled`, clause `4`).
2. **Mercado Pago (`POST /api/public/webhooks/mercado-pago`):**
   - Reads `x-signature` header (`ts=<epoch>,v1=<hex_hmac_sha256>`) and `x-request-id` header.
   - Builds manifest: `id:{data.id};request-id:{x-request-id};ts:{ts};`.
   - Verifies `HMAC-SHA256(MERCADO_PAGO_WEBHOOK_SECRET, manifest) == v1` in **constant time**. Missing/malformed header, empty secret, or mismatch → `401 INVALID_WEBHOOK_SIGNATURE`.
   - Idempotency key: `external_event_id = payload.id`. Duplicate delivery returns `200 OK { "data": { "ok": true, "idempotent_replay": true } }`.
   - Status mapping (from `metadata.status` / `action`):
     - `"approved"` | `"authorized"` → activates `metadata.plan` (`base` | `pro`), `plan_status = "active"`, `billing_provider = "mercado_pago"`, `current_period_start = now()`, `current_period_end = now() + 30 days`; appends `audit_event` (`billing_plan_activated`, clause `4`).
     - `"rejected"` | `"failed"` → marks `past_due`; appends `audit_event` (`billing_payment_failed`, clause `4`).
     - `"cancelled"` | `"canceled"` → marks `canceled`; appends `audit_event` (`billing_plan_canceled`, clause `4`).

### 4.4 REST API Contracts & DTOs (Billing)

#### `GET /api/v1/billing/subscription`
Returns current subscription, usage counters, limits, available plans, and recent billing events.
```json
{
  "data": {
    "organization_id": "uuid",
    "plan": "trial",
    "plan_name": "Prueba Gratis",
    "plan_status": "trialing",
    "price_uf": 0.0,
    "uf_clp_rate": 38500,
    "estimated_clp": 0,
    "billing_provider": null,
    "trial_starts_at": "2026-04-01T12:00:00Z",
    "trial_ends_at": "2026-04-15T12:00:00Z",
    "trial_days_remaining": 9,
    "current_period_start": null,
    "current_period_end": null,
    "is_blocked": false,
    "usage": {
      "course_runs_used": 1,
      "course_runs_limit": 2,
      "users_used": 1,
      "users_limit": 2
    },
    "capabilities": {
      "annual_zip_export": false,
      "custom_diploma_template": false
    },
    "available_plans": [
      {
        "plan": "trial",
        "name": "Prueba Gratis",
        "price_uf": 0.0,
        "estimated_clp": 0,
        "max_course_runs": 2,
        "max_users": 2,
        "annual_zip_export": false,
        "custom_diploma_template": false,
        "highlights": ["14 días gratis sin tarjeta", "Hasta 2 cursos completos", "Encuestas QR y diplomas automáticos"]
      },
      {
        "plan": "base",
        "name": "Plan OTEC Base",
        "price_uf": 1.5,
        "estimated_clp": 57750,
        "max_course_runs": 60,
        "max_users": 2,
        "annual_zip_export": false,
        "custom_diploma_template": false,
        "highlights": ["Hasta 60 ejecuciones de cursos/año", "Relatores ilimitados y Sala de Auditoría", "Hasta 2 usuarios internos"]
      },
      {
        "plan": "pro",
        "name": "Plan OTEC Pro",
        "price_uf": 3.0,
        "estimated_clp": 115500,
        "max_course_runs": null,
        "max_users": 8,
        "annual_zip_export": true,
        "custom_diploma_template": true,
        "highlights": ["Ejecuciones de cursos ilimitadas", "Hasta 8 usuarios internos", "Archivo ZIP anual 1-clic y plantillas personalizadas"]
      }
    ],
    "recent_events": [
      {
        "id": "uuid",
        "provider": "flow",
        "event_type": "subscription.activated",
        "plan": "base",
        "amount_uf": 1.5,
        "amount_clp": 57750,
        "status": "processed",
        "received_at": "2026-04-02T15:00:00Z"
      }
    ]
  }
}
```

#### `POST /api/v1/billing/checkout`
Requires role `owner` or `admin`. Initiates a checkout session with Flow.cl or Mercado Pago for upgrading to `base` or `pro`.
- **Request:**
  ```json
  {
    "plan": "base",
    "provider": "flow",
    "return_url": "https://app.otecaldia.cl/suscripcion?checkout=success"
  }
  ```
- **Validation:** `plan` MUST be `"base"` or `"pro"`; `provider` MUST be `"flow"` or `"mercado_pago"`.
- **Response (`201 Created`):**
  ```json
  {
    "data": {
      "checkout_id": "chk_01J...",
      "provider": "flow",
      "plan": "base",
      "amount_uf": 1.5,
      "amount_clp": 57750,
      "checkout_url": "https://www.flow.cl/app/web/pay.php?token=...",
      "expires_at": "2026-04-02T16:00:00Z"
    }
  }
  ```
  *(Appends `audit_event` `billing_checkout_created`, clause `4`. In local/sandbox mode when provider API credentials are empty, generates a deterministic sandbox checkout URL pointing to `return_url` with `checkout_id` so the UI flow works end-to-end.)*

#### `POST /api/public/webhooks/flow`
- **Headers:** `X-Flow-Signature: <hex_hmac_sha256>` (optional if `s` is included in body).
- **Request:**
  ```json
  {
    "event_id": "flow_evt_12345",
    "token": "tok_abc",
    "organization_id": "uuid",
    "plan": "base",
    "status": "paid",
    "amount_clp": 57750,
    "customer_id": "cus_123",
    "subscription_id": "sub_456"
  }
  ```
- **Response (`200 OK`):** `{ "data": { "ok": true, "idempotent_replay": false } }`

#### `POST /api/public/webhooks/mercado-pago`
- **Headers:** `x-signature: ts=1700000000,v1=<hex_hmac_sha256>`, `x-request-id: <req-id>`.
- **Request:**
  ```json
  {
    "id": "mp_evt_98765",
    "type": "subscription_preapproval",
    "action": "updated",
    "data": { "id": "preapproval_777" },
    "metadata": {
      "organization_id": "uuid",
      "plan": "pro",
      "status": "authorized",
      "amount_clp": 115500,
      "customer_id": "mp_cus_1"
    }
  }
  ```
- **Response (`200 OK`):** `{ "data": { "ok": true, "idempotent_replay": false } }`

---

## 5. Feature 2 — Consultant Partner Switcher & Multi-OTEC Overview

### 5.1 Domain Behavior & Strict RLS Guarantees
1. **Accessible Organizations (`GET /api/v1/organizations`):**
   - Queries `organizations JOIN memberships ON memberships.organization_id = organizations.id` filtered strictly by `memberships.user_id = ctx.user_id` under PostgreSQL RLS.
   - Returns every OTEC the user belongs to, along with the user's `role`, `plan`, and `plan_status`, enabling the `AppShell` OTEC selector for both single-OTEC users and multi-OTEC consultants (10–30 OTECs).
2. **Consultant Portfolio Overview (`GET /api/v1/consultant/organizations`):**
   - Strictly restricted to OTECs where the authenticated user has `memberships.role = 'consultant'`. If the user has zero `consultant` memberships, returns `403 FORBIDDEN`.
   - For each linked OTEC, opens an isolated RLS transaction (`SELECT set_config('app.current_organization_id', $org_id, true), set_config('app.current_user_id', $user_id, true)`) to compute live readiness (`compute_readiness_score`) and summary alert counters (`open_gaps_count`, `overdue_capas_count`, `pending_relators_count`, `incomplete_course_runs_count`).
   - Supports optional query filters: `year` (default current year), `search` (matches `legal_name`, `brand_name`, or `rut`), `traffic_light` (`verde` | `amarillo` | `rojo`), `limit` (default `50`, max `200`), `offset` (default `0`).
   - Orders results by risk priority: lowest `readiness_score` first (then nearest `next_audit_date`), so consultants immediately see which OTECs need urgent intervention before their *Auditoría de Seguimiento*.
   - **Zero Cross-Tenant Leaks:** A consultant NEVER sees organizations without an explicit row in `memberships`, and switching `X-Organization-Id` to an unlinked UUID MUST fail with `403 FORBIDDEN`.

### 5.2 REST API Contracts & DTOs (Consultant & Switcher)

#### `GET /api/v1/organizations` (Extended backward-compatibly)
```json
{
  "data": [
    {
      "id": "uuid",
      "slug": "otec-norte",
      "legal_name": "Capacitación Norte SpA",
      "brand_name": "Norte OTEC",
      "rut": "76.123.456-K",
      "sence_code": "123456",
      "role": "consultant",
      "plan": "base",
      "plan_status": "active"
    }
  ]
}
```

#### `GET /api/v1/consultant/organizations`
Query params: `year?`, `search?`, `traffic_light?`, `limit?`, `offset?`.
```json
{
  "data": [
    {
      "organization_id": "uuid",
      "slug": "otec-norte",
      "legal_name": "Capacitación Norte SpA",
      "brand_name": "Norte OTEC",
      "rut": "76.123.456-K",
      "plan": "base",
      "plan_status": "active",
      "certifying_body": "SGS",
      "next_audit_date": "2026-10-15",
      "days_until_audit": 42,
      "readiness_score": 74,
      "traffic_light": "amarillo",
      "open_gaps_count": 3,
      "overdue_capas_count": 1,
      "pending_relators_count": 2,
      "incomplete_course_runs_count": 1,
      "alerts": [
        {
          "clause": 10,
          "severity": "high",
          "message": "1 No Conformidad(es) vencida(s) sin cierre."
        },
        {
          "clause": 7,
          "severity": "high",
          "message": "2 relator(es) con documentos pendientes o evaluación vencida."
        }
      ]
    }
  ],
  "meta": {
    "total": 18,
    "limit": 50,
    "offset": 0
  }
}
```

---

## 6. Feature 3 — Free Public Lead Magnet: *"Autodiagnóstico NCh 2728: ¿Qué respaldos necesitas revisar?"*

### 6.1 Canonical 15-Question Bank (Clauses 4–10, Total Weight = 100 pts)
Pure deterministic catalog in `backend/src/domain/self_assessment.rs` (and mirrored/fetched in frontend):

Each question accepts `answer`: `"si"` (100% of `weight`), `"parcial"` (`floor(weight / 2)`), or `"no"` (`0`).

| ID | Clause | Weight | Question (Chilean OTEC Spanish) | Gap Recommendation (shown when `"parcial"` or `"no"`) |
|---|:---:|---:|---|---|
| `q01` | 4 | 5 | ¿Tu OTEC tiene definido y documentado el alcance del SGC acorde a las modalidades que realmente dicta (Presencial, Sincrónico/Zoom, E-learning)? | Actualizar el Alcance del SGC en la Lista Maestra para reflejar exactamente tus modalidades reales. |
| `q02` | 4 | 5 | ¿Tienes identificadas las partes interesadas relevantes (SENCE, OTICs, empresas mandantes, participantes) y sus requisitos vigentes? | Documentar la matriz de partes interesadas y requisitos SENCE/OTIC aplicables (Cláusula 4.2). |
| `q03` | 5 | 5 | ¿La Política de Calidad (POL-01) está aprobada por la Dirección, fechada y comunicada al equipo y relatores? | Emitir y aprobar la Política de Calidad vigente con fecha y firma del Director del OTEC. |
| `q04` | 5 | 5 | ¿Están formalmente asignados los roles y responsabilidades del SGC (Dirección y Encargado de Calidad)? | Formalizar los perfiles de cargo y responsabilidades del Encargado de Calidad (Cláusula 5.3). |
| `q05` | 6 | 5 | ¿Cuentas con una Matriz de Riesgos y Oportunidades (MTZ-01) actualizada al último año con acciones preventivas? | Actualizar la Matriz de Riesgos incluyendo riesgos operativos por modalidad y Franquicia Tributaria. |
| `q06` | 6 | 5 | ¿Tienes Objetivos e Indicadores de Calidad medibles para el ciclo actual (ej. satisfacción ≥ 85%, cumplimiento de carpetas 100%)? | Configurar los 5 objetivos de calidad anuales con metas medibles y seguimiento periódico. |
| `q07` | 7 | 8 | ¿Todos tus relatores activos tienen carpeta completa y vigente (CV actualizado, títulos/certificaciones y contrato firmado)? | Completar las carpetas de relatores (CV, títulos, contrato y REUF) antes de asignarlos a cursos. |
| `q08` | 7 | 6 | ¿Realizas y documentas anualmente la Evaluación de Desempeño de Relatores y Proveedores Críticos? | Ejecutar las evaluaciones anuales de relatores y proveedores críticos con registro fechado. |
| `q09` | 7 | 6 | ¿Tu Lista Maestra de Documentos y Registros controla versiones vigentes y obsoletas sin copias desactualizadas? | Centralizar la Lista Maestra con control de versiones (`borrador -> vigente -> obsoleto`). |
| `q10` | 8 | 10 | ¿Cada curso ejecutado cuenta con su Carpeta del Curso completa (diseño instruccional/Código SENCE, nómina, respaldo LCE/SIRA y notas)? | Estandarizar la Carpeta del Curso con checklist de 6 puntos (incluyendo respaldo LCE/SIRA). |
| `q11` | 8 | 10 | ¿Emites diplomas o certificados con trazabilidad y registro de entrega vinculado a los participantes aprobados? | Emitir diplomas trazables con código único de verificación por participante aprobado. |
| `q12` | 9 | 7 | ¿Recolectas y tabulas encuestas de satisfacción de participantes y empresas mandantes con fechas auténticas post-curso? | Implementar encuestas digitales con código QR/WhatsApp y marca temporal auténtica al cierre del curso. |
| `q13` | 9 | 8 | ¿Ejecutaste tu Auditoría Interna anual (Cl. 9.2) y el Acta de Revisión por la Dirección (Cl. 9.3) en los últimos 12 meses? | Programar la Auditoría Interna NCh 2728 y generar el Acta de Revisión por la Dirección firmada. |
| `q14` | 10 | 7 | ¿Dispones de un Buzón de Reclamos y Sugerencias activo con registro de plazos de respuesta (SLA)? | Habilitar un Buzón de Reclamos público conectado al registro de No Conformidades con SLA. |
| `q15` | 10 | 8 | ¿Tus No Conformidades incluyen análisis de causa raíz (ej. 5 Porqués), plan de acción y Verificación de Eficacia a 30–60 días? | Adoptar el ciclo CAPA de 4 pasos (Hallazgo -> 5 Porqués -> Plan -> Verificación de Eficacia 30–60 días). |

### 6.2 Deterministic Scorer Rules
The public result and its PDF describe self-reported progress. They cannot verify evidence, predict an audit result or certify compliance. Keep this guidance separate from the workspace readiness score.
- `total_score = sum(question_points)` (`0..=100`).
- `clause_scores`: aggregated per Clause `4..=10` with `{ "clause", "title", "score", "max_score", "pct", "status" }`.
- `traffic_light`:
  - `verde` (`>= 85`): `"Avance alto declarado. Verifica los respaldos de cada respuesta."`
  - `amarillo` (`60..=84`): `"Avance parcial declarado. Prioriza las brechas pendientes."`
  - `rojo` (`< 60`): `"Avance bajo declarado. Revisa primero las brechas de prioridad alta."`
- `gaps`: every question answered `"no"` (`severity = "high"`) or `"parcial"` (`severity = "medium"`), sorted by `severity` (`high` first) then `weight` descending.

### 6.3 Deterministic Gap-Report PDF (`GET /api/public/self-assessment/{report_token}/report.pdf`)
- Pure Rust deterministic PDF 1.4 generator (`Content-Type: application/pdf`, `Content-Disposition: attachment; filename="autodiagnostico-nch2728-{rut_normalized}.pdf"`).
- No external browser or shell binary dependency (runs inside ARM64 Lambda in <20 ms).
- PDF content MUST include:
  - Header: **OTEC Al Día — Informe de Autodiagnóstico NCh 2728:2015** + generation date (UTC/es-CL).
  - OTEC details: `otec_name`, formatted `rut`, `contact_name`, `email`, selected `modalities`.
  - Overall result: `total_score / 100`, Semáforo (`VERDE` / `AMARILLO` / `ROJO`), `risk_label`.
  - Clause-by-clause table (Clauses 4–10): `score / max_score` and `%`.
  - Prioritized gap list (*Brechas Prioritarias*) with clause, severity (`Alta` / `Media`), and concrete action recommendation.
  - Call-to-action footer: 14-day / 2-course free trial on OTEC Al Día.
- Validated by `report_token_hash = sha256(report_token)`; unknown/invalid token returns `404 NOT_FOUND`.

### 6.4 REST API Contracts & DTOs (Lead Magnet)

#### `GET /api/public/self-assessment/questions`
Returns the canonical 15-question catalog:
```json
{
  "data": {
    "version": "nch2728-2015-v1",
    "total_weight": 100,
    "questions": [
      {
        "id": "q01",
        "clause": 4,
        "weight": 5,
        "prompt": "¿Tu OTEC tiene definido y documentado el alcance del SGC acorde a las modalidades que realmente dicta (Presencial, Sincrónico/Zoom, E-learning)?"
      }
    ]
  }
}
```

#### `POST /api/public/self-assessment`
Public, rate-limited (`10 req / 15 min` per IP → `429 RATE_LIMITED`), idempotent via optional `idempotency_key` field or `Idempotency-Key` header.
- **Request:**
  ```json
  {
    "otec_name": "Capacitación Pacífico SpA",
    "rut": "76.123.456-K",
    "contact_name": "Carolina Muñoz",
    "email": "carolina@pacifico-otec.cl",
    "phone": "+56 9 8765 4321",
    "modalities": ["presencial", "sincronico"],
    "answers": {
      "q01": "si",
      "q02": "parcial",
      "q03": "si",
      "q04": "si",
      "q05": "no",
      "q06": "parcial",
      "q07": "no",
      "q08": "no",
      "q09": "parcial",
      "q10": "si",
      "q11": "si",
      "q12": "parcial",
      "q13": "no",
      "q14": "no",
      "q15": "no"
    },
    "idempotency_key": "optional-client-uuid"
  }
  ```
- **Validation:**
  - `otec_name` & `contact_name` non-empty.
  - `rut` valid Chilean RUT (modulo-11).
  - `email` contains `@` and valid domain segment.
  - `answers` MUST include all 15 keys `q01`..`q15`, each one of `"si" | "parcial" | "no"`.
- **Response (`201 Created`, or `200 OK` on idempotent replay):**
  ```json
  {
    "data": {
      "lead_id": "uuid",
      "otec_name": "Capacitación Pacífico SpA",
      "rut": "76.123.456-K",
      "total_score": 47,
      "traffic_light": "rojo",
      "risk_label": "Avance bajo declarado. Revisa primero las brechas de prioridad alta.",
      "clause_scores": [
        {
          "clause": 4,
          "title": "Contexto de la organización",
          "score": 7,
          "max_score": 10,
          "pct": 70,
          "status": "amarillo"
        }
      ],
      "gaps": [
        {
          "question_id": "q07",
          "clause": 7,
          "severity": "high",
          "answer": "no",
          "recommendation": "Completar las carpetas de relatores (CV, títulos, contrato y REUF) antes de asignarlos a cursos."
        }
      ],
      "report_token": "64-hex-chars",
      "report_pdf_url": "/api/public/self-assessment/64-hex-chars/report.pdf",
      "created_at": "2026-04-02T15:00:00Z"
    }
  }
  ```

#### `GET /api/public/self-assessment/{report_token}/report.pdf`
- Returns `200 OK` with `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="autodiagnostico-nch2728-<rut>.pdf"`, and binary `%PDF-1.4` bytes.

---

## 7. Complete Phase 6 Endpoint Summary

| Method & Path | Auth / Scope | Purpose |
|---|---|---|
| `GET /api/v1/billing/subscription` | Authenticated (all roles) | Current plan, trial countdown, usage quotas, available plans, recent billing events |
| `POST /api/v1/billing/checkout` | Authenticated (`owner`, `admin`) | Create Flow.cl or Mercado Pago checkout session for `base` / `pro` |
| `POST /api/public/webhooks/flow` | Public (HMAC-SHA256 verified) | Process Flow.cl subscription/payment webhook (idempotent + `audit_events`) |
| `POST /api/public/webhooks/mercado-pago` | Public (HMAC-SHA256 `x-signature` verified) | Process Mercado Pago webhook (idempotent + `audit_events`) |
| `GET /api/v1/organizations` | Authenticated (RLS `memberships`) | List user's accessible OTECs with `role`, `plan`, `plan_status` for switcher |
| `GET /api/v1/consultant/organizations` | Authenticated (`consultant` membership) | Multi-OTEC portfolio with live Semáforo NCh 2728 readiness & alerts |
| `GET /api/public/self-assessment/questions` | Public (zero-login) | Canonical 15-question NCh 2728:2015 catalog (Clauses 4–10) |
| `POST /api/public/self-assessment` | Public (rate-limited, idempotent) | Score 15 answers, persist lead, return breakdown + PDF download link |
| `GET /api/public/self-assessment/{report_token}/report.pdf` | Public (token-scoped) | Download deterministic gap-report PDF (`application/pdf`) |

---

## 8. Frontend MUI Screens & Acceptance Criteria

### 8.1 Plan & Billing UI (`/suscripcion` + alias `/app/suscripcion`)
- **AppShell Trial / Limit Banner:** Displays a compact, dismissible/contextual MUI `Alert` when `plan === 'trial'` (e.g. *"Prueba Gratis: te quedan X días y Y/2 cursos disponibles"*) or `is_blocked === true` (*"Tu prueba gratuita finalizó — activa Plan Base o Pro para crear nuevos cursos"*), with a button to `/suscripcion` or opening the upgrade modal.
- **Screen `/suscripcion` (*Plan y Suscripción*):**
  - Summary card showing current plan, status chip (`Prueba`, `Activo`, `Pago Pendiente`, `Expirado`), UF & estimated CLP pricing, and linear progress bars for `course_runs_used / course_runs_limit` and `users_used / users_limit`.
  - Side-by-side plan comparison cards: **Prueba Gratis** (14 días / 2 cursos), **Plan OTEC Base** (1,5 UF/mes · hasta 60 cursos/año), **Plan OTEC Pro** (3,0 UF/mes · cursos ilimitados · 8 usuarios · ZIP anual).
  - **Upgrade Modal:** Lets `owner`/`admin` select plan (`base` | `pro`) and Chilean payment gateway (**Flow.cl** or **Mercado Pago**), calls `POST /api/v1/billing/checkout`, and displays/redirects to `checkout_url`.
  - Recent billing events table.
  - Add **"Suscripción"** link to `CONFIG_NAV` in `AppShell`.

### 8.2 Consultant Partner Switcher & Multi-OTEC Dashboard (`/consultor` + alias `/app/consultor`)
- **AppShell Tenant Switcher:** Replace hardcoded `OTEC Demo` `<Select>` with a live `<Select>` populated by `GET /api/v1/organizations`. Changing the selected OTEC updates `setTenant(orgId)` (`X-Organization-Id`), persists to `localStorage`, and invalidates/resets all React Query caches so every screen refreshes cleanly for the newly selected tenant.
- **Navigation:** Show **"Panel Consultor"** (`/consultor`) in `AppShell` when the user has any `consultant` membership (or multiple linked OTECs).
- **Screen `/consultor` (*Panel Consultor NCh 2728 — Cartera Multi-OTEC*):**
  - KPI strip: Total OTECs vinculadas, OTECs en Verde / Amarillo / Rojo, OTECs con auditoría en ≤30 días.
  - Search input (nombre o RUT) + Semáforo filter chips (`Todos`, `Rojo`, `Amarillo`, `Verde`).
  - Dense operational table designed for 10–30 OTECs: OTEC (Nombre + RUT), Plan, Próxima Auditoría (con cuenta regresiva), **Semáforo NCh 2728** (`score%` + chip), Alertas clave (brechas, CAPAs vencidas, relatores pendientes, carpetas incompletas), and 1-click **"Entrar a OTEC"** button that switches `X-Organization-Id` and navigates to `/`.

### 8.3 Public Lead Magnet (`/autodiagnostico`, under `PublicShell`)
- **Title:** *"Autodiagnóstico NCh 2728: ¿Qué respaldos necesitas revisar?"*
- **Step 1 — Interactive 15-Question Assessment:** Grouped cleanly by Clauses 4–10 with progress bar (`X/15 respondidas`) and 3 clear options per question: **Sí, al día** (`si`), **Parcial / Desactualizado** (`parcial`), **No tenemos** (`no`).
- **Step 2 — Lead Capture Form:** OTEC name, Chilean RUT (live modulo-11 validation via `src/domain/rut.ts`), contact name, work email, optional phone/WhatsApp, and modalities checkboxes (`Presencial`, `Sincrónico`, `E-learning`).
- **Step 3 — Instant Score & Gap Report:**
  - Hero Semáforo NCh 2728 card (`total_score%`, traffic light chip, risk label).
  - Clauses 4–10 score breakdown grid.
  - Prioritized actionable gaps list.
  - Prominent **"Descargar Informe de Brechas (PDF)"** button triggering download from `report_pdf_url` + CTA *"Probar OTEC Al Día gratis por 14 días (2 cursos)"*.

### 8.4 Acceptance Criteria
1. **Plan Gating & Webhooks:** Creating a 3rd `course_run` on `trial` returns `402 PLAN_LIMIT_EXCEEDED`; a signed Flow.cl or Mercado Pago webhook activates `base` or `pro`, records an immutable `audit_event`, and unblocks creation; replaying the exact same webhook event returns `200 OK` with `idempotent_replay: true` without duplicating state; tampered signatures return `401 INVALID_WEBHOOK_SIGNATURE`.
2. **Consultant Multi-OTEC Isolation:** A consultant linked to 10–30 OTECs sees only their linked OTECs on `/consultor` with accurate live readiness scores, can switch tenants cleanly via **"Entrar a OTEC"** or the `AppShell` selector (updating `X-Organization-Id` and refreshing React Query), and receives `403 FORBIDDEN` if attempting to access an unlinked OTEC.
3. **Lead Magnet End-to-End:** Completing the 15 questions and submitting valid OTEC info + RUT on `/autodiagnostico` persists the lead, displays the deterministic Clauses 4–10 breakdown and gaps, and downloads a valid `%PDF-1.4` gap report from `GET /api/public/self-assessment/{report_token}/report.pdf`.
