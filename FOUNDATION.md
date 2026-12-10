# OTEC Al Día (NCh 2728 Workspace) — Product Foundation & Functional Specification

> **Document Scope:** Non-technical product foundation. Defines the problem, goals, users, brand/UX style, core functionalities, business model, and go-to-market strategy. Technical architecture and implementation roadmap are intentionally separated from this document.

---

## 1. Executive Summary

**Working Name:** OTEC Al Día *(alternatives to test: NormaOTEC, CalidadOTEC, Sello2728)*  
**Category:** Vertical B2B Operations & Compliance Micro-SaaS (EdTech / Quality Management)  
**Initial Market:** Chile (~2,800+ registered OTECs in SENCE's public RUDO directory)  
**One-Liner:** The daily operations workspace for Chilean OTECs that turns every course you run into audit-ready NCh 2728:2015 evidence automatically—ending the annual audit panic forever.

In Chile, every *Organismo Técnico de Capacitación* (OTEC) is **legally required** by SENCE (Ley 19.518) to maintain active **NCh 2728:2015** quality certification, audited every year by an INN-accredited certifying body. If an OTEC fails or loses its NCh 2728 certification, SENCE automatically disables its registration and it **cannot operate with Franquicia Tributaria**.

Yet most small and mid-sized OTECs run their courses in scattered Google Drive folders, Excel sheets, paper forms, and WhatsApp chats—and only touch their Quality Management System (SGC) three weeks before the annual surveillance audit, desperately backfilling missing records, hunting down instructor CVs, and manually averaging survey spreadsheets. **OTEC Al Día** solves both daily course administration (course folders, relator docs, instant surveys, automatic diplomas) and continuous NCh 2728 compliance in one calm, structured workspace.

---

## 2. Goal & Business Objectives

### Primary Goal
Build a lean, solo-developer bootstrapped B2B SaaS that reaches **\$5,000–\$10,000 USD MRR** within 12–18 months by capturing just **5%–8% of active Chilean OTECs** (plus a partner channel through NCh 2728 consultants), achieving unusually low churn because OTECs must retain continuous evidence across their 3-year certification cycle.

### Concrete Milestones
| Stage | Target | Definition of Success |
|---|---|---|
| **Validation (Weeks 1–2)** | 5+ interested OTECs | 40 cold emails/calls from SENCE's public RUDO OTEC list yield ≥5 OTEC coordinators/owners who agree to test the workspace or run their next course on it. |
| **MVP Launch (Weeks 3–8)** | 10 paying OTECs | OTECs actively manage real courses, collect student surveys via QR/link, issue diplomas, and maintain their NCh 2728 folders live. |
| **Early Traction (Months 3–6)** | \$2,000–\$3,000 MRR | ~30–45 paying OTECs + 3–5 NCh 2728 consultants referring clients; first OTECs pass their annual surveillance audit using the platform's *Modo Auditoría*. |
| **Side-Project Target (Months 9–18)** | \$5,000–\$10,000 MRR | ~90–150 paying OTECs across Chile (mix of small & mid-sized OTECs paying 1.5–3 UF/month). |

---

## 3. The Problem Today (Why OTECs Fear Annual Audits & Waste Weeks on Paperwork)

Every year, an OTEC faces an **annual surveillance audit (*auditoría de seguimiento*)** and every 3 years a **recertification audit**. Losing certification means losing the ability to sell SENCE-funded training. In practice, OTECs get hit by the exact same five operational breakdowns:

1. **The "Dead System Between Audits" Panic (*Sistema Detenido*):**  
   All year long, the OTEC focuses on selling and running courses using Excel, WhatsApp, and chaotic Drive folders. Three weeks before the external auditor arrives, the coordinator panics and tries to backfill 12 months of missing records, signatures, and evaluations—leaving obvious date mismatches that auditors immediately flag.
2. **Incomplete Course Folders (*Carpetas de Curso*, Clause 8):**  
   Every executed course must have a clean, traceable dossier: instructional design / Código SENCE, participant roster, attendance backup (exported from SIRA/LCE or sign-in sheets), grades/evaluations, issued diplomas, and satisfaction surveys. Today this takes hours of manual copying and renaming per course.
3. **Uncontrolled Relator & Supplier Dossiers (Clause 7):**  
   OTECs hire freelance instructors (*relatores*) constantly. Chasing updated CVs, university degrees, contracts, REUF/specialty proofs, and documenting annual relator & critical-supplier performance evaluations over email/WhatsApp is a top source of audit non-conformities.
4. **Manual Satisfaction Surveys & Zero-Loop Quality KPIs (Clauses 9 & 10):**  
   Collecting participant and corporate-client satisfaction surveys on paper or disconnected Google Forms means nobody averages the numbers until audit week—and low scores or student complaints never trigger a formal **Non-Conformity → Root Cause → Corrective Action → Efficacy Verification** loop (which auditors escalate into **Major Non-Conformities**).
5. **"Copy-Paste" Manuals & Painful Annual *Revisión por la Dirección*:**  
   Small OTECs buy a \$1.2M–\$2M CLP Word-document pack from a consultant when they incorporate, never update it when they switch to synchronous Zoom or e-learning courses, lose track of document versions (*Lista Maestra*), and dread compiling the annual Management Review (*Revisión por la Dirección*) report from 15 disconnected spreadsheets.

---

## 4. Target Users & Stakeholders

### 4.1 Primary User & Buyer: OTEC Director / Operations & Quality Coordinator (*Encargado de Calidad*)
- **Profile:** Owner-operator or administrative/quality coordinator at a small-to-medium OTEC (2–15 employees, running 15–200 courses per year across corporate Franquicia Tributaria, OTICs, public tenders/Mercado Público, or private companies).
- **Daily reality:** Wears five hats—coordinating instructors, uploading things to SENCE (SIGECA/SIRA), generating diplomas for clients, and worrying about the upcoming NCh 2728 audit.
- **Core motivations:**
  - Save hours every week on repetitive course admin (chasing relator docs, collecting surveys, generating diplomas).
  - Sleep well knowing the OTEC is **audit-ready every single day** with real, chronological timestamps.
  - Pass annual surveillance audits in half the time with zero Major Non-Conformities—and stop paying recurring consultant fees just to assemble Excel binders.
- **Where to find them publicly:** SENCE publishes official downloadable **RUDO OTEC directories (Excel/CSV)** listing ~2,800+ registered OTECs nationwide with RUT, business name, region, address, and contact details (plus websites/LinkedIn/Mercado Público profiles).

### 4.2 Secondary Users (Zero-Login External Submitters): Relatores, Participants & Corporate Clients
- **Relatores (Freelance Instructors):** Receive a simple private magic link to upload their CV, degrees, and contracts once—and see their assigned courses. Zero account setup friction.
- **Participants (*Alumnos*):** Scan a QR code or tap a WhatsApp link at the end of a course to complete the 60-second NCh 2728 satisfaction survey on their phone (and optionally download their diploma immediately upon completion!).
- **Corporate Clients (*Empresas Mandantes / RRHH*):** Receive a clean 2-question post-course satisfaction link + professional downloadable course closure report.

### 4.3 Tertiary Stakeholder (The Hidden Growth Multiplier): NCh 2728 Consultants & External Auditors
- **External Auditors (INN-accredited certifiers):** Want fast, organized, chronologically authentic evidence mapped cleanly to NCh 2728 Clauses 4–10. Giving them a read-only **"Sala de Auditoría"** link turns a painful 2-day audit into a smooth 3-hour review.
- **Independent NCh 2728 Consultants / Internal Auditors:** Each consultant supports **10–30 OTECs** every year. They *hate* managing 20 messy Google Drives. Giving them a multi-OTEC consultant view turns them into our strongest referral channel.

---

## 5. Product Style, Tone & UX Principles

### Visual Aesthetic
- **Inspiration:** Calm, authoritative operational clarity (**Linear / Notion / Vanta**)—feeling like a modern "Quality Command Center" rather than a dusty 2005 government portal or a heavy enterprise ISO suite.
- **Color Palette:**
  - Crisp neutral surfaces (`#FFFFFF` / `#F8FAFC`) with structured card hierarchy.
  - Deep slate/navy typography (`#0F172A`) for professionalism during live auditor screen-shares.
  - Semantic audit-readiness indicators: **Emerald Green** (Compliant / Complete), **Amber** (Expiring Soon / Pending Evidence), **Coral Red** (Missing Required Record / Overdue Action).
- **Typography:** Clean modern sans-serif with monospace/tabular numerals for SENCE codes (*Código SENCE*), RUTs, document version numbers (`v2.1`), KPI percentages, and audit dates.

### Core UX Principles
1. **Daily Utility First, Compliance as a Byproduct:** OTECs must get immediate weekly value (auto-generated diplomas, QR surveys, relator document collection) so they actually use the workspace every week—guaranteeing real chronological timestamps by audit day.
2. **Zero ISO-Jargon Walls:** Map everything cleanly to NCh 2728:2015 clauses under the hood (for the auditor), while showing plain, practical Chilean operational labels to the coordinator (*Cursos, Relatores, Encuestas, Reclamos y Mejoras, Modo Auditoría*).
3. **Built-In Authenticity (Timestamped History):** Every upload, survey response, approval, and corrective action closure is automatically date-stamped—eliminating auditor suspicion of "backfilled paper compliance."
4. **Zero-Friction External Links:** Instructors, students, corporate clients, and auditors never need to create passwords to submit a file, answer a survey, or view an audit room.

---

## 6. Core Functionalities (Detailed Solution Definition)

The workspace is structured around **five integrated modules** that cover daily OTEC execution while automatically fulfilling Clauses 5 through 10 of **NCh 2728:2015**.

---

### Module 1: Course Operations & Living *Carpeta del Curso* (Clause 8)
**Purpose:** Replace messy Google Drive course folders and manual certificate creation with one standardized execution hub per course.

- **Course Catalog (*Catálogo de Cursos*):**
  - Store reusable master course templates: course name, **Código SENCE** (if applicable), modality (`Presencial`, `Sincrónico / Zoom`, `E-learning Asincrónico`), hours, instructional design (*Diseño Instruccional* / syllabus PDF), objectives, and evaluation method.
- **Course Execution Instance (*Ejecución / Carpeta del Curso*):**
  - Create a course run in 30 seconds: pick course template, client company / OTIC (or open public course), start/end dates, assigned relator(s), and upload participant roster (CSV/Excel paste with Name, RUT, Email/WhatsApp).
  - **Live Clause 8 Completion Checklist:** Visually tracks every required artifact for that run:
    - [ ] Diseño instruccional vinculado
    - [ ] Relator asignado con carpeta vigente
    - [ ] Respaldo de asistencia adjunto *(exportación LCE/SIRA o lista firmada)*
    - [ ] Registro de evaluaciones y notas finales
    - [ ] Encuestas de satisfacción recolectadas
    - [ ] Diplomas / certificados emitidos
- **1-Click Branded Diploma Generator *(Daily Habit Hook)*:**
  - Automatically generates clean, branded PDF diplomas for all passing participants (with course name, hours, dates, participant name & RUT, OTEC logo, and Director signature image) + unique verification code—saving hours per course and giving OTECs an immediate reason to log in every week.

---

### Module 2: Relator & Critical Supplier Dossier Hub (Clause 7)
**Purpose:** Eliminate the #2 most common NCh 2728 non-conformity: unverified instructors and unevaluated suppliers.

- **Relator Profiles & Competency Matrix (*Matriz de Competencias*):**
  - Central roster of every instructor with RUT, specialties, courses authorized to teach, and document status badge (`Habilitado` / `Docs Pendientes` / `Evaluación Vencida`).
  - Required dossier slots: Updated CV, academic degrees / technical certifications, signed service contract / agreement, and optional REUF/specialty credentials.
- **Self-Service Relator Upload Link:**
  - Coordinator clicks **"Enviar enlace al Relator"** → instructor opens a clean mobile page, fills their basic info, and uploads their CV/titles directly into their folder.
- **Automated Relator Performance Evaluations:**
  - Automatically pulls the average participant satisfaction score for each relator across all courses they taught, combined with a 1-minute annual coordinator review form—producing a dated, auditor-ready *Evaluación de Desempeño de Relator*.
  - **Guardrail Alert:** Warns the coordinator if they assign a relator whose folder is incomplete or evaluation is overdue.
- **Critical Supplier Registry (*Proveedores Críticos*):**
  - Simple table for key external providers (e.g., e-learning platform/hosting, training room rental, catering, printing) with selection criteria and a 60-second annual evaluation checklist with automatic renewal reminders.

---

### Module 3: Instant QR/WhatsApp Surveys & Automated Quality KPIs (Clause 9)
**Purpose:** Automate participant and corporate-client satisfaction collection and turn raw responses into live NCh 2728 KPIs.

- **Zero-Friction Post-Course Surveys:**
  - Every course execution automatically gets a **printable/screen-shareable QR Code** and a **WhatsApp/Email link** for the standard NCh 2728 participant satisfaction survey (covering instructor mastery, content relevance, materials/platform, logistics, and open feedback).
  - **Completion Booster:** Optional toggle *"Desbloquear descarga de diploma al completar la encuesta"* — drives survey response rates from ~20% to **85%+** overnight!
  - **Corporate Client Survey (*Empresa Mandante*):** 1-click link to send to the client's HR contact after course closure.
- **Live Quality Objectives Dashboard (*Objetivos e Indicadores de Calidad*, Clause 6 & 9):**
  - Pre-configured with standard Chilean OTEC KPIs (editable targets):
    - *Satisfacción promedio de participantes* (e.g., Meta ≥ 85%)
    - *Satisfacción de clientes empresa* (e.g., Meta ≥ 85%)
    - *% de cursos cerrados con carpeta documental completa* (Meta 100%)
    - *% de reclamos resueltos dentro de plazo* (Meta ≥ 95%)
    - *Evaluación promedio de relatores* (Meta ≥ 85%)
  - Real-time charts by month, course, modality, and relator—zero Excel pivoting required.
- **Automatic Quality Loop Trigger:**
  - If a course's satisfaction drops below target (e.g., <75%) or a participant submits a complaint via the survey, the system surfaces a 1-click prompt: **"Abrir No Conformidad / Acción Correctiva"** directly linked to that course.

---

### Module 4: NCh 2728 SGC Control Center — Documents, CAPA, Internal Audit & Management Review (Clauses 5, 6, 7, 9, 10)
**Purpose:** Replace outdated "copy-paste" Word manuals and scattered spreadsheets with a living, version-controlled Quality Management System tailored to how the OTEC actually works.

- **Smart Onboarding Setup (No Copy-Paste Mismatches):**
  - During setup, the OTEC answers 5 simple questions (modalities offered: *Presencial / Sincrónico / E-learning*, team size, whether they use Franquicia Tributaria/OTICs, current certifying body & next audit date).
  - The workspace auto-generates an editable, **modality-accurate starter kit**: Quality Policy (*Política de Calidad*), Risk & Opportunity Matrix (*Matriz de Riesgos y Oportunidades*), and core SGC procedures—automatically numbered and tracked in the **Lista Maestra de Documentos y Registros** with full version history and approval dates.
- **Complaints, Non-Conformities & Corrective Actions (*Reclamos, NC y Acciones Correctivas*, Clause 10):**
  - Public/embeddable **Buzón de Reclamos y Sugerencias** link (required by NCh 2728) that logs incoming complaints straight into the register with response deadlines.
  - Guided 4-step CAPA workflow designed specifically to prevent audit findings:
    1. *Descripción del hallazgo / origen* (audit, low survey score, complaint, operational error)
    2. *Análisis de causa raíz* (guided "5 Porqués" prompt—preventing the classic "only treated the symptom" non-conformity)
    3. *Plan de acción* (action items, owner, due date, evidence upload)
    4. ***Verificación de eficacia*** (automatically schedules a follow-up check 30–60 days later so the OTEC proves the issue didn't recur)
- **Guided Internal Audit (*Auditoría Interna*, Clause 9.2):**
  - Pre-loaded NCh 2728:2015 clause-by-clause audit checklist where the internal auditor (or external consultant guest) records findings, attaches evidence, and logs minor/major non-conformities or improvement opportunities directly into the CAPA tracker—generating a clean **Informe de Auditoría Interna PDF**.
- **1-Click Annual *Revisión por la Dirección* Generator (Clause 9.3):**
  - Automatically compiles the entire year's real data (courses executed, total participants, KPI trends, satisfaction summary, complaints, CAPA status, relator performance, internal audit results, risk matrix updates) into a pre-filled **Acta de Revisión por la Dirección** where the Director simply adds strategic decisions, signs, and exports to PDF.

---

### Module 5: "Modo Auditoría" — Live Readiness Score & Read-Only Audit Room (The Killer Feature)
**Purpose:** Turn audit day from a 3-week nightmare into a confident, 1-click presentation.

- **Live Audit-Readiness Score (*Semáforo NCh 2728*):**
  - Always visible on the home screen alongside a countdown to the OTEC's next surveillance/recertification audit date (e.g., *"Auditoría de Seguimiento en 47 días — 86% Listo"*).
  - Actionable gap list showing the exact missing items (e.g., *"2 cursos de noviembre sin respaldo de asistencia"*, *"1 relator sin evaluación anual"*, *"1 acción correctiva pendiente de verificación de eficacia"*), each linking directly to fix it in 1 click.
- **Read-Only "Sala de Auditoría" Link:**
  - Generate a clean, time-limited, PIN-protected read-only web portal for the INN-accredited auditor (or external consultant), organized strictly by **NCh 2728:2015 Clauses 4 through 10**.
  - The auditor can click any clause, sample any course folder, verify relator credentials, view timestamped survey results, and trace a complaint all the way to its efficacy verification—without emailing 40 attachments.
- **3-Year Retention Archive & 1-Click Export:**
  - Keeps all historical course and SGC records structured for the full 3-year certification cycle, with a **1-click structured ZIP/PDF Evidence Pack** export per year.

---

## 7. Explicit V1 Scope Boundaries (What We Will NOT Build Yet)

To keep the product focused, reliable, and shippable by a solo developer, V1 deliberately **excludes**:

- **No replacement for SENCE's SIRA / SIGECA / Biometric Attendance:** SENCE mandates its own official desktop/web tools for biometric attendance and Franchise reporting. We complement them by letting OTECs upload/attach the exported LCE/attendance PDF straight into the course folder—zero brittle government scraping or compliance liability.
- **No full LMS / Video-Hosting Moodle Replacement:** OTECs already run courses on Moodle, Zoom, Teams, or in person. We manage the *course operations, documents, surveys, diplomas, and quality evidence* around any delivery format.
- **No SII Electronic Invoicing, Accounting, or OTIC Billing:** Stay focused on operations + NCh 2728 quality management (not competing with Bsale/Defontana/Kame).
- **No Legal OTEC Incorporation Service:** We serve already-registered (or newly incorporating) OTECs who need a living system, and partner with legal/ISO consultants instead of competing with them.

---

## 8. Business Model & Pricing Strategy

### Value-Based Positioning
An OTEC typically pays **\$300.000–\$700.000 CLP/year** just for the certifying body's external audit fee—plus **\$400.000–\$1.000.000+ CLP/year** to external consultants to help maintain their NCh 2728 paperwork, on top of dozens of hours of internal staff time. Losing certification halts all SENCE revenue. A **1.5–3 UF/month** subscription that runs daily course ops *and* guarantees audit readiness is an easy B2B operational expense.

### Proposed Pricing Tiers (Chile Launch, UF-Indexed)
- **Prueba Gratis (14 días / hasta 2 cursos completos):** Run 2 real courses end-to-end (QR surveys + auto diplomas + live Clause 8 checklist + audit readiness preview) with zero credit card required.
- **Plan OTEC Base — 1,5 UF/mes (~\$58.000 CLP / ~\$60 USD):**
  - Up to **60 course executions / year**, unlimited relators, QR surveys, auto diplomas, full NCh 2728 SGC & *Modo Auditoría*, 2 internal users + unlimited read-only auditor links.
- **Plan OTEC Pro — 3,0 UF/mes (~\$115.000 CLP / ~\$120 USD):**
  - **Unlimited course executions**, up to 8 users, multi-branch support, custom diploma templates, corporate client closure reports, priority onboarding & 1-click full-year ZIP archive.
- **Plan Partner / Consultor NCh 2728 *(Channel Multiplier)*:**
  - Free multi-OTEC consultant dashboard + **20%–25% recurring revenue share** (or wholesale bundle pricing) for every OTEC the consultant brings onto the platform.

### Math to \$5k–\$10k MRR
- **\$5,000 MRR:** ~65 OTEC Base + 10 OTEC Pro accounts (**75 total OTECs** — <4% of active Chilean OTECs).
- **\$10,000 MRR:** ~115 OTEC Base + 25 OTEC Pro accounts (**140 total OTECs** — ~7% of active Chilean OTECs).

---

## 9. Zero-Network Go-To-Market Playbook

Because we are starting with zero warm contacts, distribution leverages **official public registries and B2B multipliers**:

1. **Direct Outreach via SENCE's Public RUDO Directory (Weeks 1–12):**  
   Download the official public list of ~2,800+ Chilean OTECs from SENCE (enriching with active websites/LinkedIn/Mercado Público activity to filter for *active* OTECs). Reach out by email + WhatsApp/phone with a 30-second video showing a real *Carpeta de Curso*, QR-to-Diploma flow, and *Sala de Auditoría*.
2. **Partner with Independent NCh 2728 Consultants (High-Leverage Multiplier):**  
   Search LinkedIn/Google/Instagram for *"consultoría NCh 2728 OTEC Chile"* and *"auditor interno NCh 2728"*. There are dozens of independent consultants who manage 10–30 OTECs each. Pitch them a free multi-client dashboard so their clients stay organized all year (making the consultant's job 3x easier) + recurring commission.
3. **Free Public Lead Magnet (SEO & Direct Outreach Hook):**  
   Publish a free, high-value web tool: **"Autodiagnóstico NCh 2728: ¿Tu OTEC pasa la auditoría de seguimiento hoy?"** (15-question interactive checklist that scores readiness across Clauses 5–10 and emails a personalized gap-report PDF).

---

## 10. Pre-Code Validation Checklist (Do Before Writing Code)

Before writing full application code, validate demand directly with real OTECs in 7 days:
1. Build a **visual mockup / 30-second walkthrough** of: (a) a Course Folder with QR-survey-unlocked diploma, (b) the Live NCh 2728 Readiness Score, and (c) the Read-Only *Sala de Auditoría*.
2. Pull **50 active OTECs** from SENCE's public RUDO list (prioritizing ones with active websites or recent Mercado Público/social activity) + **10 NCh 2728 consultants**.
3. Reach out asking 3 concrete questions:
   - *How do you currently organize course folders, relator documents, and satisfaction surveys for your annual NCh 2728 surveillance audit?*
   - *What gave you the biggest headache (or non-conformity) in your last audit?*
   - *If a single workspace handled your course diplomas, QR surveys, relator docs, and generated a ready-to-share Sala de Auditoría for 1.5 UF/month, would you test it on your next course?*
4. **Go/No-Go Bar:** At least **5–8 OTECs** (or **2–3 consultants representing 20+ OTECs**) say *"yes, I want to try this before my next audit"* and confirm which specific templates/reports matter most.
