# AGENTS.md — OTEC Al Día (NCh 2728 Workspace)

## Context Pointers
- [`FOUNDATION.md`](FOUNDATION.md) — Read when deciding product scope, NCh 2728:2015 domain workflows, user roles, UI tone, pricing, or V1 boundaries.
- [`TECHNICAL_ROADMAP.md`](TECHNICAL_ROADMAP.md) — Read when choosing stack, modifying database schema, defining module contracts, or picking up a build phase.

## Project Invariants
- **Chilean OTEC & NCh 2728 vocabulary:** All user-facing copy, templates, surveys, and PDFs use natural Chilean OTEC terminology (`OTEC`, `SENCE`, `Código SENCE`, `Franquicia Tributaria`, `OTIC`, `Relator`, `Carpeta del Curso`, `Lista Maestra`, `No Conformidad`, `Acción Correctiva`, `Verificación de Eficacia`, `Auditoría de Seguimiento`, `Revisión por la Dirección`, `UF`, `RUT`).
- **Operational UI, NCh 2728 structure underneath:** Keep daily navigation practical for coordinators (`Cursos`, `Relatores`, `Encuestas`, `Mejora`, `Modo Auditoría`), while mapping every record to its exact NCh 2728:2015 clause (Clauses 4–10) for the read-only *Sala de Auditoría*.
- **Authentic chronological audit trail:** Record immutable timestamps in `audit_events` for document approvals, survey submissions, course closures, and CAPA efficacy checks so evidence holds up under external INN-accredited audits.
- **Strict multi-tenant isolation:** Scope every query and storage object to `organization_id` via Supabase RLS; allow `consultant` memberships to access only explicitly linked OTECs.
- **Strict V1 scope:** Build only the 5 core modules defined in `FOUNDATION.md`; keep SIRA/SIGECA biometric replacement, Moodle LMS hosting, SII invoicing, and OTIC billing outside V1.
