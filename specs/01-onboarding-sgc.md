# 01 — Module 1: Onboarding, Modality-Smart SGC & *Lista Maestra* (Clauses 4, 5, 6, 7)

> **Routes (Frontend):** `/onboarding`, `/app/sgc`  
> **NCh 2728:2015 Clauses:** 4 (Contexto), 5 (Liderazgo), 6 (Planificación), 7.5 (Información Documentada)

---

## 1. Domain Behavior

### 1.1 Organization Profile & 5-Question Modality Onboarding
During onboarding, the OTEC configures:
1. **Modalidades ofrecidas** (`modalities[]`, at least 1): `presencial`, `sincronico`, `elearning`.
2. **Tamaño del equipo** (`team_size`): `1-5`, `6-15`, `16-50`, `50+`.
3. **Opera con Franquicia Tributaria / OTICs** (`uses_franquicia_tributaria`: boolean).
4. **Organismo certificador** (`certifying_body`: e.g. `AENOR`, `Bureau Veritas`, `SGS`, `Applus+`, `Otro`) y **fecha de próxima auditoría** (`next_audit_date`: `YYYY-MM-DD`).
5. **Identidad y firma** (`brand_name`, `director_name`, optional `logo_key`, `director_signature_key`).

### 1.2 Modality-Smart Starter SGC Kit Generation
Completing onboarding (`POST /api/v1/onboarding/complete`) atomically:
1. Updates `organizations` and sets `onboarding_completed_at = now()`.
2. Generates a **modality-accurate starter set** in `sgc_documents` (version `1`, status `draft`) if the organization does not already have those document codes:
   - `POL-01` (Cl. 5): *Política de Calidad* (tailored with `legal_name` and selected modalities).
   - `MTZ-01` (Cl. 6): *Matriz de Riesgos y Oportunidades* (includes modality-specific risks: e.g. connectivity/LMS uptime if `elearning`/`sincronico`, room safety if `presencial`, SENCE/OTIC compliance if `uses_franquicia_tributaria`).
   - `PRO-01` (Cl. 7): *Procedimiento de Control de Documentos y Registros*.
   - `PRO-02` (Cl. 7): *Procedimiento de Selección y Evaluación de Relatores y Proveedores Críticos*.
   - `PRO-03` (Cl. 8): *Procedimiento de Diseño y Ejecución de Cursos* (tailored to selected modalities).
   - `PRO-04` (Cl. 9): *Procedimiento de Medición de Satisfacción y Auditoría Interna*.
   - `PRO-05` (Cl. 10): *Procedimiento de No Conformidades, Reclamos y Acciones Correctivas*.
3. Seeds the 5 default `quality_objectives` for the current year (if not already present).
4. Appends an immutable `audit_event` (`action = "onboarding_completed"`, `clause = 4`).
5. Invalidates `ORG#<org_id>#READINESS` cache.

### 1.3 *Lista Maestra* Version Lifecycle
- States: `draft` → `approved` → `obsolete`.
- **Approve (`POST /api/v1/sgc/documents/{id}/approve`):**
  - Only allowed when `status = 'draft'`.
  - Sets `status = 'approved'`, `approved_by = actor.user_id`, `approved_at = now()`.
  - Marks any previous `approved` version with the same `(organization_id, code)` as `obsolete`.
  - Appends `audit_event` (`action = "sgc_document_approved"`, `clause = doc.clause`, payload includes `code`, `version`).
- **New Version (`POST /api/v1/sgc/documents/{id}/new-version`):**
  - Creates a new row with same `code`, `clause`, `version = max_version + 1`, `status = 'draft'`, copying `title`, `content_md`, `storage_key` (or accepting overrides).
  - Appends `audit_event` (`action = "sgc_document_version_created"`, `clause = doc.clause`).

---

## 2. REST API Contracts

### 2.1 `GET /api/v1/organizations/current`
Returns current OTEC profile.
```json
{
  "data": {
    "id": "uuid",
    "slug": "otec-ejemplo",
    "legal_name": "Capacitación Ejemplo SpA",
    "brand_name": "Ejemplo OTEC",
    "rut": "76.123.456-K",
    "sence_code": "123456",
    "director_name": "María Pérez",
    "logo_key": "orgs/.../branding/.../logo.png",
    "director_signature_key": "orgs/.../branding/.../director-signature.png",
    "modalities": ["presencial", "sincronico"],
    "team_size": "1-5",
    "uses_franquicia_tributaria": true,
    "certifying_body": "Bureau Veritas",
    "next_audit_date": "2026-11-15",
    "onboarding_completed_at": "2026-04-01T12:00:00Z",
    "plan": "trial"
  }
}
```

### 2.2 `PUT /api/v1/organizations/current`
Updates mutable profile fields (`brand_name`, `director_name`, `logo_key`, `director_signature_key`, `modalities`, `team_size`, `uses_franquicia_tributaria`, `certifying_body`, `next_audit_date`). Requires role `owner` or `admin`.

### 2.3 `POST /api/v1/onboarding/complete`
Request:
```json
{
  "brand_name": "Ejemplo OTEC",
  "director_name": "María Pérez",
  "modalities": ["presencial", "sincronico"],
  "team_size": "1-5",
  "uses_franquicia_tributaria": true,
  "certifying_body": "Bureau Veritas",
  "next_audit_date": "2026-11-15",
  "logo_key": null,
  "director_signature_key": null
}
```
Response (`200 OK`): `{ "data": { "organization": { ... }, "generated_documents": 7, "seeded_objectives": 5 } }`.

### 2.4 `GET /api/v1/sgc/documents`
Query params: `clause` (4–10), `status` (`draft|approved|obsolete`), `latest_only` (boolean, default `false`).
Returns list of `SgcDocument`:
```json
{
  "data": [
    {
      "id": "uuid",
      "code": "POL-01",
      "title": "Política de Calidad",
      "version": 1,
      "clause": 5,
      "status": "approved",
      "content_md": "# Política de Calidad...",
      "storage_key": null,
      "approved_by": "uuid",
      "approved_at": "2026-04-01T14:00:00Z",
      "updated_at": "2026-04-01T14:00:00Z"
    }
  ],
  "meta": { "total": 7, "limit": 50, "offset": 0 }
}
```

### 2.5 `POST /api/v1/sgc/documents`
Creates a new document (`version = 1`, `status = 'draft'`). Body: `{ "code", "title", "clause", "content_md?", "storage_key?" }`.

### 2.6 `PUT /api/v1/sgc/documents/{id}`
Edits `title`, `content_md`, or `storage_key`. **Forbidden (`409 CONFLICT`)** if `status != 'draft'` (approved/obsolete documents are immutable; must create a new version).

### 2.7 `POST /api/v1/sgc/documents/{id}/approve`
Approves a `draft` document, obsoletes prior approved version of same `code`, records `audit_event`. Returns updated `SgcDocument`.

### 2.8 `POST /api/v1/sgc/documents/{id}/new-version`
Creates `version + 1` in `draft` state. Optional body: `{ "title?", "content_md?", "storage_key?" }`. Returns newly created `SgcDocument`.

---

## 3. Frontend MUI Screens & Acceptance Criteria

- **Screen `/onboarding`:** 3-step MUI Stepper (1. Modalidades y Operación SENCE, 2. Auditoría y Certificadora, 3. Marca y Firma del Director). Submitting calls `POST /api/v1/onboarding/complete` and redirects to `/app/sgc`.
- **Screen `/app/sgc` (*Lista Maestra de Documentos y Registros*):**
  - Filter chips by NCh 2728 Clause (4–10) and status (`Borrador`, `Vigente`, `Obsoleto`).
  - Table displaying `Código`, `Título`, `Cláusula`, `Versión` (`v1.0`), `Estado`, `Fecha Aprobación`, and row actions (`Editar`, `Aprobar`, `Nueva Versión`).
  - Drawer/Dialog to edit Markdown content or upload PDF via `/api/v1/evidence/presign`.
- **Acceptance Criteria:**
  1. Completing onboarding generates modality-specific SGC documents and seeds 5 KPIs.
  2. Approving `v2` automatically flips `v1` to `obsolete` and writes an immutable `audit_event`.
  3. Attempting to edit an `approved` document returns `409 CONFLICT`.
