# OTEC Al Día · Value realization and implementation plan

Assess the **coordinator** first. Can they finish the Carpeta del Curso without reconciling two lists? Assess the **director who authorizes payment** separately. Can they identify an exception and verify its resolution before an Auditoría de Seguimiento? When one person does both jobs, collect two decisions.

| Dimension | Coordinator | Director |
| --- | --- | --- |
| Scenario | 🟢 🟧 | 🟢 🟧 |
| Conditions | 🔴 🟨 | 🔴 🟨 |
| Timeline | 🟡 🟧 | 🟡 🟧 |
| Delivery | 🟡 🟨 | 🟡 🟨 |

Round lights indicate holds, partial or blocked (green, yellow, red). Squares indicate evidence strength from solid 🟩 through mixed 🟨 and thin 🟧 to unexplored 🟥. Green here means the target is precise. Both scenarios still depend on unobserved behavior. Willingness to pay remains 🟥.

**Start with V1 below.** Run V0 discovery alongside it. The first engineering decision is supported by conflicting rules in the repository. The proposed workflow and commercial tests are hypotheses. No customer interviews, usage data or production smoke results were supplied for this assessment.

## Evidence at commit 62b7de4

- [Foundation §§4–6, 8–10](../FOUNDATION.md) defines the audience, five modules, trial offer and recruiting targets. [Handoff §3](../HANDOFF.md) lists live provider wiring and end-to-end checks as follow-up work. Confirm deployment state before inviting a pilot.
- [Course specification §1.4](../specs/02-courses-diplomas.md), [detail calculation](../backend/src/application/courses.rs#L94-L130) and [annual SQL](../backend/src/adapters/pg_audit_room.rs#L117-L140) disagree in two places. A final grade can satisfy detail without a grades file. Annual SQL requires the file. Detail requires a diploma on a passing participant. Annual SQL accepts any diploma code.
- [Course detail](../frontend/src/features/courses/CourseRunDetailPage.tsx#L202-L408) shows six checks and separate controls. [Closure](../backend/src/application/courses.rs#L375-L393) records an event and invalidates readiness. [Storage](../backend/src/adapters/pg_courses.rs#L328-L358) sets status independently of evidence completeness.
- [Clause 8 gap](../backend/src/domain/readiness.rs#L200-L211) links to the [course list via an alias](../frontend/src/app/router.tsx#L75-L103). [Modo Auditoría](../frontend/src/features/audit-room/ModoAuditoriaPage.tsx#L310-L350) already renders clickable gaps. The link loses which runs contributed to the count.

## Coordinator · Last day of a course

### 1. Scenario 🟢 🟧

A coordinator has attendance, individual grades and a class about to leave. They need to see whether to collect a participant response now or finish paperwork later. The result is leaving with the evidence they can only readily obtain in class. A successful upload alone says little about that result. Test V2 before building more reminders.

[Mitti by SafetyCulture](https://help.mitti.com/es/002685) surfaces earlier open actions at a matching inspection question. This works when the question recurs. Here the same six checks recur, but evidence belongs to each execution. Reuse the prompt and keep each run separate.

1. En el último curso, ¿qué respaldo tuviste que pedir cuando ya se habían ido los participantes?
2. Si no faltó nada, ¿qué hiciste para evitarlo y cuánto te demoraste?

### 2. Conditions 🔴 🟨

The coordinator needs a stable answer after handing work to quality. The two grade rules break that condition today. A response count above zero satisfies one check. Whether the OTEC expects a response from everyone is unknown. Show the actual count and preserve the specified rule in V1–V2.

[Google Drive approvals](https://support.google.com/drive/answer/9387535?hl=en) can require everyone to review the same content, resetting approvals on edits. Here even unchanged records can produce two answers. Establish agreement first, then test changes to the underlying records.

1. Muéstrame la última ejecución con notas individuales. ¿Quién te pidió además un archivo?
2. ¿Cuántas respuestas había cuando diste por terminadas las encuestas? ¿Quién fijó ese criterio?

### 3. Timeline 🟡 🟧

The payoff is hybrid. A coordinator can act immediately while participants are present, then verify the result when a response arrives. Relator documents and client follow-up may take longer. We lack observed delay times. V2 should distinguish work possible now from work awaiting somebody else and offer a way to refresh.

[Google Sheets](https://support.google.com/docs/answer/1272900?hl=en) refreshes a pivot table when its source cells change. That expectation only transfers when the app has fetched fresh data. Test an external response while the detail page stays open.

1. ¿Cuánto pasó entre mostrar el QR y revisar las respuestas del último curso?
2. ¿Qué pendiente te hizo volver a abrir la carpeta al día siguiente?

### 4. Delivery 🟡 🟨

The checklist makes progress visible, but “Cerrar Curso” can leave evidence pending. A green diploma check can also mean one qualifying diploma. V2 should show what changed, how much remains and what closing does. Observe whether users can explain the distinction unaided.

[Mitti](https://help.mitti.com/es/002685) keeps follow-up work beside the relevant question when actions exist. Apply that proximity to the existing QR and upload controls. A new task inbox would add another place to reconcile.

1. Con esta carpeta cerrada en 5/6, ¿qué le entregarías hoy al Encargado de Calidad?
2. Si ves un diploma emitido, ¿cómo compruebas quiénes siguen pendientes?

## Director · Preparing for an Auditoría de Seguimiento

### 1. Scenario 🟢 🟧

A director reviewing several executions needs to pick one incomplete folder, agree on the correction with the coordinator and verify it without commissioning another spreadsheet. That decision is the buyer's result. An auditor accepting evidence is a separate outcome. V3 tests the decision and V4 tests the handoff.

[Google Sheets](https://support.google.com/docs/answer/1272900?hl=en) lets a reviewer inspect the source rows behind a pivot cell when the data is already tabular. A director who can already do that gains little from another aggregate. Test whether reaching the live folder removes a reconciliation step.

1. En la última revisión, ¿qué carpeta pediste abrir y por qué?
2. ¿Qué dato faltaba en tu planilla para decidir qué corregir primero?

### 2. Conditions 🔴 🟨

Reproducibility is decisive. The annual query groups executions by start year and checks current relator status. The grade and diploma discrepancies undermine reconciliation even within one year. A later relator status change can also alter the interpretation of prior work. V1 and V3 must label the current calculation and preserve historical events. Confirm whether buyers need a historical snapshot before proposing one.

[Google Drive](https://support.google.com/drive/answer/9387535?hl=en) makes content changes relevant to approval under its same-content setting. The transferable condition is knowing which state was reviewed. A current score alone cannot reconstruct past evidence.

1. ¿Qué fecha usaste para revisar un curso que empezó en diciembre y terminó en enero?
2. Cuando venció un antecedente del Relator, ¿qué te pidieron demostrar sobre el día del curso?

### 3. Timeline 🟡 🟧

A director can check a corrected folder today. Confidence across a cycle takes repeated use. The documented 14-day, two-course trial may end before a second execution. V4 should test one correction during the trial and revisit the next real course separately. Record missing opportunities separately from abandonment.

[Mitti](https://help.mitti.com/es/002685) can show prior actions once inspections recur. An OTEC with infrequent courses lacks that history during a short trial. Use a real exception for the first review.

1. ¿Cuántos cursos terminaron en las últimas dos semanas?
2. En la última compra de software, ¿qué resultado revisaste antes de autorizar el pago?

### 4. Delivery 🟡 🟨

The director sees a count and a link, then must identify the relevant runs. V3 should preserve the year and exact set. V4 should let a second person verify one permitted item in the Sala de Auditoría. Keep internal gaps, public self-assessment answers and external evidence distinct.

[Google Sheets](https://support.google.com/docs/answer/1272900?hl=en) exposes contributing rows on demand. The workspace needs the equivalent inside the active OTEC, with separate permissions for the external reviewer.

1. Desde esta brecha, ¿puedes mostrar la ejecución que la explica sin pedir otra lista?
2. En tu última auditoría, ¿qué evidencia tuvo que reenviar el equipo y por qué?

## Ordered work for the implementing agent

Use one reviewable change per item. V0 and V4 include human research. Prepare materials autonomously and obtain authorization before contacting anyone. Keep the product inside the [five V1 modules](../FOUNDATION.md). Task numbers below are local to this plan.

### V0 · Establish the comparison before changing the workflow

- [ ] Product owner recruits coordinator/director pairs from three active Chilean OTECs with a recently finished course. Include one that uses individual grades and one with a consultant. Use Foundation §10 for the larger recruitment pool. A consultant can explain handoffs but cannot confirm a director's buying decision.
- [ ] Ask the eight groups of questions above in the relevant sessions. Start with the last real case, then observe a redacted example of the current process without a demo. Record missing evidence, tools, duplicate entries, active minutes, external waiting, who verified the result and whether use was mandated. For mandated use measure effort and errors separately.
- [ ] Prepare two comparable synthetic runs with one missing item each. Alternate which workflow goes first. Time from opening the assigned run to correctly identifying and resolving the gap and having the director verify it. Keep waiting time separate. If the baseline already solves this without re-entry, investigate the next observed source of rework before expanding V2–V4.

### V1 · Make detail and annual readiness agree (P0, independent of interviews)

- [ ] Start in the linked course and audit adapters. Add a PostgreSQL 16 integration test comparing real detail and annual results on the same tenant, start year and records. First demonstrate both mismatches. Keep the other five checks true in each case.

| Synthetic change | Expected check per course spec | Expected annual complete runs out of one |
| --- | --- | --- |
| No grades file, one final grade | Grades pass | 1 |
| No grades file or final grade | Grades fail | 0 |
| Grades file only, remaining checks satisfied | Grades pass | 1 |
| Only diploma belongs to a failed or unclassified participant | Diplomas fail | 0 |
| Passing participant and different failed participant with the only code | Diplomas fail | 0 |
| Only company survey response | Surveys fail | 0 |

- [ ] Match §1.4 in the annual predicate. Bind each existence check to the same execution and organization. Reuse the predicate for V3. Check the issuance path for inferred passes and cover its persisted state before changing any eligibility rules. Preserve scoring weights, start-year selection, and the distinction between closed and complete.
- [ ] Test zero runs, multiple runs, another year, another OTEC, and a linked consultant. Warm the cache, change a grade, issue a diploma and submit a participant survey separately. Verify the next refreshed read and its inverse where supported. Address stale entries on rollout through the existing cache mechanism. Compare a fresh annual summary against detail.
- [ ] Done when each fixture reconciles and no prior audit timestamp or event has been rewritten. Report any resulting score change with the fixture that explains it.

### V2 · Let the coordinator resolve one missing item (P1, after V1 and observed friction)

- [ ] In CourseRunDetailPage, write a failing React test for a run missing only participant feedback. Render “Falta una respuesta de participante” with “Mostrar QR” and “Actualizar respuestas”. Reuse the existing dialog. A company response leaves this item pending. A participant response followed by refresh updates the count without reloading the page.
- [ ] Connect each remaining unchecked row to its existing permitted action. Open the course's design record, review the assigned Relator, focus the attendance or grades upload, or review diploma eligibility before issuance. Where editing is unavailable, explain who can resolve it. Avoid automatic issuance or opening public links on load.
- [ ] Show actual participant responses and diplomas issued alongside their checks. Only show denominators when the population is known and comparable. For partial closure, preview “Queda 1 respaldo pendiente. Puedes cerrar la ejecución y revisar la carpeta después.” Verify post-close editing permissions before promising changes. Offer “Revisar carpeta” and “Cerrar ejecución”. Keep closure optional and separate from 6/6.
- [ ] Test cancel, confirmed close, 6/6, read-only access, plan limits, failed upload or metadata save, retry and stale responses after switching OTECs. A failure preserves the pending state. A single confirmed closure retains the existing server event. Done when the coordinator can identify the remaining work after reopening a closed run.

### V3 · Trace the director's count to its source (P1, after V1)

- [ ] Start with two incomplete runs, one complete run, a previous-year run and a second OTEC. Write a failing test from ModoAuditoriaPage through the router to CoursesPage. “Ver 2 carpetas pendientes” should open only the two contributing runs.
- [ ] Inspect the existing list contract. If needed, extend it with validated year and incomplete filters applied server-side before pagination. Use the same annual predicate as V1. Prefer the canonical route `/cursos?year=2026&incomplete=true` for that example. Retain legacy aliases. Include organization, year and filters in query keys. Never fetch every participant record to compute the list in the browser.
- [ ] Show current cycle, complete/total, the missing checks per run and a link to `/cursos/:runId`. Preserve filters on back navigation. After correction and refresh, the count and list must fall together. Distinguish “Sin ejecuciones en este período”, “Sin carpetas pendientes” and a failed request. Label current evidence status without suggesting certification.
- [ ] Test year boundaries, pagination, malformed filters, no data, cached results, revoked access and consultant switching. Done when the director can independently locate the exact run and see it leave the list. Keep private action links out of the public Sala de Auditoría.

### V4 · Test the purchase and handoff separately (P2, after V2–V3)

- [ ] With synthetic data, verify the authenticated path and an independent read-only session on an authorized environment. Check which permitted evidence the room actually exposes, expiration, revocation and tenant boundaries. If the reviewer cannot verify the selected item, document the missing evidence and prioritize it before advertising that handoff. Check Pro export separately from trial access.
- [ ] Prepare the Foundation's 30-second walkthrough using one example from QR to corrected folder to director review. Demonstrate the actual diploma eligibility rule. Avoid implying that a survey unlocks a diploma. Use “Encuentra qué falta en cada Carpeta del Curso y revisa los respaldos antes de tu Auditoría de Seguimiento.” Present an Autodiagnóstico as self-reported guidance. Keep claims about passing audits or hours saved out of copy.
- [ ] After the unassisted comparison, show the walkthrough and current approved plan terms. Ask the director to name the next execution, budget owner and decision date. Record a booked pilot, paid decision, rejection or deferral separately. Confirm provider readiness before any live transaction. Revisit on the next eligible course even if it falls outside the trial. Never infer purchase from a PDF download, login or mandated use.

## Verification and decision record

Follow [TDD](TDD.md) for each code change. Record the first failing assertion, minimal fix, passing commands and regression evidence in the PR. Update specs and both clients of any changed contract. Preserve tenant-scoped transactions, PostgreSQL RLS, organization-prefixed cache and storage, role checks and immutable audit events. Use synthetic fixtures. Run the affected checks from TDD, including live PostgreSQL isolation in CI. Open each PR against main and wait for the required CI gate and resolved reviews before merging.

Keep a private, de-identified record per observation. Store only aggregate findings in this plan. Exclude RUTs, documents, credentials, links with tokens and participant identities. No new analytics service is required.

| Measure | Record for each OTEC |
| --- | --- |
| Coordinator effort | Active minutes and duplicate entries for the same task in each workflow, plus waiting time and errors separately |
| Director verification | Correct run found and correction confirmed without help or a parallel list, with elapsed time and failed attempts |
| Repeat use | OTECs returning on the next eligible run divided by those with another eligible run observed. Track mandated use separately |
| Purchase | Actual decision, plan, reason and date for each authorized buyer offered terms. Keep pending decisions visible |

**First question with veto power** — Can the coordinator and director resolve and verify one real gap without keeping a second list, with less combined active time and no new evidence errors?

For this initial pilot, I propose continuing to a larger pilot if at least two of three pairs meet all three conditions. Require zero tenant leaks and zero unexplained score discrepancies. Stop release on either defect. A small pilot guides the next experiment only. Retain correctness fixes even if the workflow fails.

If coordinators save time but directors still rebuild the list, replay the first handoff that failed. If both succeed but nobody commits, compare the actual purchasing objection against the existing spreadsheet and consultant cost before investing in more features. If there is no second execution, extend observation and report the missing opportunity.

After each round, update both scorecards with dated observations, contradictory examples, changed conditions and remaining unknowns. Recheck when trial terms, course frequency, evidence policy or reviewer expectations change. Start the next round by asking the director, “¿Qué dato tuviste que volver a comprobar fuera de OTEC Al Día antes de tomar la decisión?”
