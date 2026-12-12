# 03 — Module 3: Relator Competency Hub, Self-Service Magic Upload & Critical Suppliers (Clause 7)

> **Routes (Frontend):** `/app/relatores`, `/app/proveedores`, `/relator-upload/:token` (public)  
> **NCh 2728:2015 Clause:** 7 (Apoyo — Competencia, Relatores y Proveedores Críticos)

---

## 1. Domain Behavior

### 1.1 Relator Competency Status Calculation
Calculated deterministically on every relator write, document upload, or evaluation:
- **`habilitado`**: `cv_key IS NOT NULL` **AND** `degrees_key IS NOT NULL` **AND** `contract_key IS NOT NULL` **AND** `last_evaluated_at IS NOT NULL` **AND** `last_evaluated_at >= now() - interval '365 days'`.
- **`evaluacion_vencida`**: All 3 required documents (`cv_key`, `degrees_key`, `contract_key`) are present, **BUT** `last_evaluated_at IS NULL` or older than 365 days.
- **`docs_pendientes`**: Any of `cv_key`, `degrees_key`, or `contract_key` is `NULL`.
*(Note: `reuf_key` is optional and does not block `habilitado`.)*

### 1.2 Self-Service Relator Magic Upload Link (Zero-Login)
1. Coordinator calls `POST /api/v1/relators/{id}/upload-link`.
2. Backend generates a 256-bit random token, stores `TOKEN#<sha256>` in DynamoDB with `kind = "relator_upload"`, `org_id`, `subject_id = relator_id`, `expires_at = now + 7 days`.
3. Returns `{ "data": { "upload_url": "/relator-upload/<raw_token>", "expires_at": "..." } }`.
4. Relator opens `/relator-upload/:token`:
   - `GET /api/public/relator-upload/{token}` returns OTEC name, relator `full_name`, `rut`, `email`, `whatsapp_phone`, `specialties`, and booleans for uploaded docs (`has_cv`, `has_degrees`, `has_contract`, `has_reuf`).
   - `POST /api/public/relator-upload/{token}/presign` validates `doc_type` (`cv|degrees|contract|reuf`), `filename`, `content_type` (PDF/PNG/JPG, max 10MB) and returns a 5-min S3 presigned PUT URL under `orgs/{org_id}/relators/{relator_id}/{doc_type}-{filename}`.
   - `POST /api/public/relator-upload/{token}/complete` updates profile fields and/or doc keys, recalculates `relators.status`, appends an immutable `audit_event` (`action = "relator_self_uploaded"`, `clause = 7`), and invalidates readiness cache.

### 1.3 Automated Relator Performance Evaluation
- `GET /api/v1/relators/{id}/evaluations` returns historical evaluation records plus live `computed_survey_avg` (average of `survey_responses.relator_score` across all `course_runs` taught by this relator in the current year, scaled 1.0–5.0).
- `POST /api/v1/relators/{id}/evaluations` records an annual evaluation (`period_year`, `coordinator_score` 1–5, `form_json`, `notes`), snapshots `survey_avg`, updates `relators.last_evaluated_at = now()`, recalculates `relators.status` (flipping to `habilitado` if docs are complete), and appends `audit_event` (`action = "relator_evaluated"`, `clause = 7`).

### 1.4 Critical Supplier Registry (*Proveedores Críticos*)
- CRUD for suppliers (`name`, `rut`, `category`, `critical`, `selection_criteria`, `next_evaluation_on`).
- `POST /api/v1/suppliers/{id}/evaluations` records annual evaluation (`period_year`, `coordinator_score` 1–5, `form_json`, `notes`), updates `suppliers.last_evaluated_at = now()`, `last_score`, `next_evaluation_on = now() + 365 days`, `status = 'approved'`, and appends `audit_event` (`action = "supplier_evaluated"`, `clause = 7`).
- Renewal status badge computed on read: `vigente` (`next_evaluation_on > today + 30d`), `por_vencer` (`<= 30d`), `vencida` (`< today` or never evaluated).

---

## 2. REST API Contracts

| Method & Path | Purpose |
|---|---|
| `GET /api/v1/relators` | List relators with status badge, doc flags, `last_evaluated_at` |
| `POST /api/v1/relators` | Create relator (validates Chilean RUT) |
| `GET /api/v1/relators/{id}` | Get relator detail + live `computed_survey_avg` |
| `PUT /api/v1/relators/{id}` | Update relator profile / doc keys (recalculates status) |
| `POST /api/v1/relators/{id}/upload-link` | Generate 7-day magic upload link |
| `GET /api/v1/relators/{id}/evaluations` | List relator evaluations + live survey average |
| `POST /api/v1/relators/{id}/evaluations` | Create annual relator performance evaluation |
| `GET /api/public/relator-upload/{token}` | Public magic-link portal metadata |
| `POST /api/public/relator-upload/{token}/presign` | Public presigned PUT for `cv\|degrees\|contract\|reuf` |
| `POST /api/public/relator-upload/{token}/complete` | Public submit uploaded docs + profile, recalculate status |
| `GET /api/v1/suppliers` | List critical suppliers with renewal badge |
| `POST /api/v1/suppliers` | Create supplier (validates Chilean RUT) |
| `PUT /api/v1/suppliers/{id}` | Update supplier |
| `GET /api/v1/suppliers/{id}/evaluations` | List supplier evaluations |
| `POST /api/v1/suppliers/{id}/evaluations` | Create annual supplier evaluation |

---

## 3. Frontend MUI Screens & Acceptance Criteria

- **Screen `/app/relatores` (*Matriz de Competencias*):**
  - Filterable table showing `Nombre`, `RUT`, `Especialidades`, 4 document checkmarks (`CV`, `Títulos`, `Contrato`, `REUF`), `Última Evaluación`, and semantic status chip (`Habilitado` green, `Docs Pendientes` red, `Evaluación Vencida` amber).
  - Row actions: **"Copiar Enlace Mágico"** (calls `POST /upload-link`), **"Evaluar Desempeño"** (shows live student survey average + 1-minute coordinator form).
- **Screen `/relator-upload/:token` (Public Mobile-First):**
  - Displays OTEC name, relator info inputs, and 4 clean file-upload cards (`Currículum Vitae`, `Títulos / Certificaciones`, `Contrato Firmado`, `REUF / Especialidad`).
  - Uploads directly to S3 via presigned URL and calls `/complete`, showing a confirmation screen.
- **Screen `/app/proveedores` (*Proveedores Críticos*):**
  - Table with `Proveedor`, `RUT`, `Categoría`, `Crítico`, `Última Nota`, `Próxima Evaluación` (renewal chip), and **"Evaluar"** modal.
- **Acceptance Criteria:**
  1. Uploading CV, degrees, and contract via magic link + submitting an annual evaluation transitions relator status to `habilitado`.
  2. Expired or invalid magic tokens return `410 TOKEN_EXPIRED` / `404 NOT_FOUND`.
  3. Critical suppliers overdue for annual evaluation are flagged for Module 5 readiness gaps.
