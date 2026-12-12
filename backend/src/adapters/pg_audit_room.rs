use async_trait::async_trait;
use chrono::{DateTime, NaiveDate, Utc};
use sqlx::{PgConnection, PgPool, Row};
use uuid::Uuid;

use crate::adapters::pg_capa::{
    capa_from_row, internal_audit_from_row, management_review_from_row,
};
use crate::adapters::pg_surveys::compute_kpi_summary_in_tx;
use crate::adapters::postgres::{db_err, with_tenant_tx, TxFuture};
use crate::application::audit_room::AuditRoomDataStore;
use crate::domain::entities::{
    AuditRoomBundle, AuditRoomPublicMeta, Course, CourseRun, CourseRunDetail, OrganizationProfile,
    Relator, SgcDocument, Supplier,
};
use crate::domain::nch2728::Modality;
use crate::domain::readiness::{
    compute_clause8_checklist, compute_supplier_renewal, Clause8Input, ReadinessInput,
};
use crate::domain::tenant::TenantContext;
use crate::ports::{PortError, PortResult};

async fn with_org_tx<T, F>(pool: &PgPool, org_id: Uuid, f: F) -> PortResult<T>
where
    T: Send,
    F: for<'c> FnOnce(&'c mut PgConnection) -> TxFuture<'c, T> + Send,
{
    let mut tx = pool.begin().await.map_err(db_err)?;
    sqlx::query("SELECT set_config('app.current_organization_id', $1, true)")
        .bind(org_id.to_string())
        .execute(&mut *tx)
        .await
        .map_err(db_err)?;
    let out = f(&mut tx).await?;
    tx.commit().await.map_err(db_err)?;
    Ok(out)
}

#[derive(Clone)]
pub struct PgAuditRoomRepository {
    pool: PgPool,
}

impl PgAuditRoomRepository {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl AuditRoomDataStore for PgAuditRoomRepository {
    async fn load_readiness_input(
        &self,
        ctx: &TenantContext,
        year: i16,
    ) -> PortResult<ReadinessInput> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let now = Utc::now();
                let today = now.date_naive();

                let org_row = sqlx::query(
                    "SELECT onboarding_completed_at, next_audit_date \
                     FROM organizations WHERE id = $1",
                )
                .bind(org_id)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;
                let onboarding_completed = org_row
                    .get::<Option<DateTime<Utc>>, _>("onboarding_completed_at")
                    .is_some();
                let next_audit_date: Option<NaiveDate> = org_row.get("next_audit_date");

                let sgc_row = sqlx::query(
                    "SELECT COUNT(DISTINCT code)::bigint AS cnt \
                     FROM sgc_documents \
                     WHERE organization_id = $1 AND status = 'approved' AND code IN ('POL-01', 'MTZ-01')",
                )
                .bind(org_id)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;
                let has_approved_pol_and_mtz = sgc_row.get::<i64, _>("cnt") >= 2;

                let obj_row = sqlx::query(
                    "SELECT COUNT(*)::bigint AS cnt FROM quality_objectives \
                     WHERE organization_id = $1 AND year = $2",
                )
                .bind(org_id)
                .bind(year)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;
                let has_quality_objectives = obj_row.get::<i64, _>("cnt") > 0;

                let rel_row = sqlx::query(
                    "SELECT COUNT(*)::bigint AS total, \
                            COUNT(*) FILTER (WHERE status = 'habilitado')::bigint AS hab \
                     FROM relators WHERE organization_id = $1",
                )
                .bind(org_id)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;
                let total_relators = usize::try_from(rel_row.get::<i64, _>("total")).unwrap_or(0);
                let habilitado_relators =
                    usize::try_from(rel_row.get::<i64, _>("hab")).unwrap_or(0);

                let sup_row = sqlx::query(
                    "SELECT COUNT(*)::bigint AS total, \
                            COUNT(*) FILTER (WHERE last_evaluated_at IS NOT NULL AND next_evaluation_on >= $2)::bigint AS valid \
                     FROM suppliers WHERE organization_id = $1 AND critical = true",
                )
                .bind(org_id)
                .bind(today)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;
                let total_critical_suppliers =
                    usize::try_from(sup_row.get::<i64, _>("total")).unwrap_or(0);
                let valid_critical_suppliers =
                    usize::try_from(sup_row.get::<i64, _>("valid")).unwrap_or(0);

                let run_row = sqlx::query(
                    "SELECT COUNT(*)::bigint AS total, \
                            COUNT(*) FILTER ( \
                                WHERE c.syllabus_key IS NOT NULL \
                                  AND rel.status = 'habilitado' \
                                  AND cr.attendance_key IS NOT NULL \
                                  AND cr.grades_key IS NOT NULL \
                                  AND EXISTS (SELECT 1 FROM survey_responses sr WHERE sr.course_run_id = cr.id AND sr.respondent_type = 'participant') \
                                  AND EXISTS (SELECT 1 FROM participants p WHERE p.course_run_id = cr.id AND p.diploma_code IS NOT NULL) \
                            )::bigint AS complete \
                     FROM course_runs cr \
                     JOIN courses c ON c.id = cr.course_id \
                     LEFT JOIN relators rel ON rel.id = cr.relator_id \
                     WHERE cr.organization_id = $1 \
                       AND EXTRACT(YEAR FROM cr.starts_on)::smallint = $2",
                )
                .bind(org_id)
                .bind(year)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;
                let total_course_runs =
                    usize::try_from(run_row.get::<i64, _>("total")).unwrap_or(0);
                let complete_course_runs =
                    usize::try_from(run_row.get::<i64, _>("complete")).unwrap_or(0);

                let surv_row = sqlx::query(
                    "SELECT COUNT(*)::bigint AS cnt \
                     FROM survey_responses sr \
                     JOIN course_runs cr ON cr.id = sr.course_run_id \
                     WHERE sr.organization_id = $1 \
                       AND sr.respondent_type = 'participant' \
                       AND EXTRACT(YEAR FROM cr.starts_on)::smallint = $2",
                )
                .bind(org_id)
                .bind(year)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;
                let has_participant_surveys = surv_row.get::<i64, _>("cnt") > 0;

                let ia_row = sqlx::query(
                    "SELECT COUNT(*)::bigint AS cnt FROM internal_audits \
                     WHERE organization_id = $1 AND year = $2 AND status = 'completed'",
                )
                .bind(org_id)
                .bind(year)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;
                let has_completed_internal_audit = ia_row.get::<i64, _>("cnt") > 0;

                let mr_row = sqlx::query(
                    "SELECT COUNT(*)::bigint AS cnt FROM management_reviews \
                     WHERE organization_id = $1 AND year = $2 AND approved_at IS NOT NULL",
                )
                .bind(org_id)
                .bind(year)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;
                let has_approved_management_review = mr_row.get::<i64, _>("cnt") > 0;

                let capa_row = sqlx::query(
                    "SELECT COUNT(*) FILTER (WHERE status IN ('open', 'in_progress') AND due_on < $2)::bigint AS overdue_open, \
                            COUNT(*) FILTER (WHERE status = 'pending_efficacy' AND efficacy_check_due_at < $2)::bigint AS overdue_eff \
                     FROM non_conformities WHERE organization_id = $1",
                )
                .bind(org_id)
                .bind(today)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;
                let overdue_open_capas =
                    usize::try_from(capa_row.get::<i64, _>("overdue_open")).unwrap_or(0);
                let overdue_efficacy_checks =
                    usize::try_from(capa_row.get::<i64, _>("overdue_eff")).unwrap_or(0);

                Ok(ReadinessInput {
                    onboarding_completed,
                    has_approved_pol_and_mtz,
                    has_quality_objectives,
                    total_relators,
                    habilitado_relators,
                    total_critical_suppliers,
                    valid_critical_suppliers,
                    total_course_runs,
                    complete_course_runs,
                    has_participant_surveys,
                    has_completed_internal_audit,
                    has_approved_management_review,
                    overdue_open_capas,
                    overdue_efficacy_checks,
                    next_audit_date,
                    now,
                })
            })
        })
        .await
    }

    async fn get_audit_room_meta_by_token_hash(
        &self,
        organization_id: Uuid,
        token_hash: &str,
    ) -> PortResult<AuditRoomPublicMeta> {
        let th = token_hash.to_owned();
        with_org_tx(&self.pool, organization_id, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "SELECT o.legal_name, ar.cycle_year, ar.auditor_label, ar.expires_at, ar.revoked_at \
                     FROM audit_rooms ar \
                     JOIN organizations o ON o.id = ar.organization_id \
                     WHERE ar.organization_id = $1 AND ar.token_hash = $2",
                )
                .bind(organization_id)
                .bind(&th)
                .fetch_optional(conn)
                .await
                .map_err(db_err)?
                .ok_or(PortError::TokenExpired)?;

                let revoked_at: Option<DateTime<Utc>> = row.get("revoked_at");
                let expires_at: DateTime<Utc> = row.get("expires_at");
                if revoked_at.is_some() || expires_at <= Utc::now() {
                    return Err(PortError::TokenExpired);
                }

                Ok(AuditRoomPublicMeta {
                    otec_legal_name: row.get("legal_name"),
                    cycle_year: row.get("cycle_year"),
                    auditor_label: row.get("auditor_label"),
                    expires_at,
                    pin_required: true,
                })
            })
        })
        .await
    }

    async fn load_audit_room_bundle(
        &self,
        organization_id: Uuid,
        cycle_year: i16,
    ) -> PortResult<AuditRoomBundle> {
        with_org_tx(&self.pool, organization_id, move |conn| {
            Box::pin(async move {
                let today = Utc::now().date_naive();

                let org_row = sqlx::query(
                    "SELECT id, slug, legal_name, brand_name, rut, sence_code, director_name, \
                            logo_key, director_signature_key, modalities, team_size, \
                            uses_franquicia_tributaria, certifying_body, next_audit_date, \
                            onboarding_completed_at, plan \
                     FROM organizations WHERE id = $1",
                )
                .bind(organization_id)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;

                let organization = OrganizationProfile {
                    id: org_row.get("id"),
                    slug: org_row.get("slug"),
                    legal_name: org_row.get("legal_name"),
                    brand_name: org_row.get("brand_name"),
                    rut: org_row.get("rut"),
                    sence_code: org_row.get("sence_code"),
                    director_name: org_row.get("director_name"),
                    logo_key: org_row.get("logo_key"),
                    director_signature_key: org_row.get("director_signature_key"),
                    modalities: org_row.get("modalities"),
                    team_size: org_row.get("team_size"),
                    uses_franquicia_tributaria: org_row.get("uses_franquicia_tributaria"),
                    certifying_body: org_row.get("certifying_body"),
                    next_audit_date: org_row.get("next_audit_date"),
                    onboarding_completed_at: org_row.get("onboarding_completed_at"),
                    plan: org_row.get("plan"),
                };

                let sgc_rows = sqlx::query(
                    "SELECT id, code, title, version, clause, status, content_md, storage_key, \
                            approved_by, approved_at, updated_at \
                     FROM sgc_documents \
                     WHERE organization_id = $1 AND status = 'approved' \
                     ORDER BY clause, code, version DESC",
                )
                .bind(organization_id)
                .fetch_all(&mut *conn)
                .await
                .map_err(db_err)?;
                let sgc_documents = sgc_rows
                    .iter()
                    .map(|r| SgcDocument {
                        id: r.get("id"),
                        code: r.get("code"),
                        title: r.get("title"),
                        version: r.get("version"),
                        clause: r.get("clause"),
                        status: r.get("status"),
                        content_md: r.get("content_md"),
                        storage_key: r.get("storage_key"),
                        approved_by: r.get("approved_by"),
                        approved_at: r.get("approved_at"),
                        updated_at: r.get("updated_at"),
                    })
                    .collect();

                let rel_rows = sqlx::query(
                    "SELECT id, rut, full_name, email, whatsapp_phone, specialties, status, \
                            cv_key, degrees_key, contract_key, reuf_key, last_evaluated_at \
                     FROM relators WHERE organization_id = $1 ORDER BY full_name",
                )
                .bind(organization_id)
                .fetch_all(&mut *conn)
                .await
                .map_err(db_err)?;
                let relators: Vec<Relator> = rel_rows
                    .iter()
                    .map(|r| Relator {
                        id: r.get("id"),
                        rut: r.get("rut"),
                        full_name: r.get("full_name"),
                        email: r.get("email"),
                        whatsapp_phone: r.get("whatsapp_phone"),
                        specialties: r.get("specialties"),
                        status: r.get("status"),
                        cv_key: r.get("cv_key"),
                        degrees_key: r.get("degrees_key"),
                        contract_key: r.get("contract_key"),
                        reuf_key: r.get("reuf_key"),
                        last_evaluated_at: r.get("last_evaluated_at"),
                    })
                    .collect();

                let sup_rows = sqlx::query(
                    "SELECT id, rut, name, category, critical, selection_criteria, status, \
                            next_evaluation_on, last_evaluated_at, last_score::float8 AS last_score \
                     FROM suppliers WHERE organization_id = $1 ORDER BY name",
                )
                .bind(organization_id)
                .fetch_all(&mut *conn)
                .await
                .map_err(db_err)?;
                let suppliers = sup_rows
                    .iter()
                    .map(|r| {
                        let next_eval: Option<NaiveDate> = r.get("next_evaluation_on");
                        let last_eval: Option<DateTime<Utc>> = r.get("last_evaluated_at");
                        let renewal_status =
                            compute_supplier_renewal(next_eval, last_eval, today).to_owned();
                        Supplier {
                            id: r.get("id"),
                            rut: r.get("rut"),
                            name: r.get("name"),
                            category: r.get("category"),
                            critical: r.get("critical"),
                            selection_criteria: r.get("selection_criteria"),
                            status: r.get("status"),
                            next_evaluation_on: next_eval,
                            last_evaluated_at: last_eval,
                            last_score: r.get("last_score"),
                            renewal_status,
                        }
                    })
                    .collect();

                let run_rows = sqlx::query(
                    "SELECT cr.id, cr.course_id, cr.relator_id, cr.client_company, cr.otic_name, \
                            cr.starts_on, cr.ends_on, cr.status, cr.attendance_key, cr.grades_key, \
                            cr.unlock_diploma_on_survey, cr.closed_at, \
                            c.name AS c_name, c.sence_code AS c_sence, c.modality AS c_mod, \
                            c.duration_hours::float8 AS c_hours, c.syllabus_key AS c_syl, \
                            c.objectives AS c_obj, c.evaluation_method AS c_eval, \
                            c.active AS c_active, c.created_at AS c_created, \
                            (SELECT COUNT(*)::bigint FROM participants p WHERE p.course_run_id = cr.id) AS part_cnt, \
                            (SELECT COUNT(*)::bigint FROM participants p WHERE p.course_run_id = cr.id AND p.diploma_code IS NOT NULL) AS dip_cnt, \
                            (SELECT COUNT(*)::bigint FROM survey_responses sr WHERE sr.course_run_id = cr.id AND sr.respondent_type = 'participant') AS surv_cnt \
                     FROM course_runs cr \
                     JOIN courses c ON c.id = cr.course_id \
                     WHERE cr.organization_id = $1 \
                       AND EXTRACT(YEAR FROM cr.starts_on)::smallint = $2 \
                     ORDER BY cr.starts_on DESC",
                )
                .bind(organization_id)
                .bind(cycle_year)
                .fetch_all(&mut *conn)
                .await
                .map_err(db_err)?;

                let mut course_runs = Vec::with_capacity(run_rows.len());
                for r in &run_rows {
                    let relator_id: Option<Uuid> = r.get("relator_id");
                    let relator = relator_id
                        .and_then(|rid| relators.iter().find(|rel| rel.id == rid).cloned());
                    let c_syl: Option<String> = r.get("c_syl");
                    let attendance_key: Option<String> = r.get("attendance_key");
                    let grades_key: Option<String> = r.get("grades_key");
                    let participant_count: i64 = r.get("part_cnt");
                    let dip_cnt: i64 = r.get("dip_cnt");
                    let survey_count: i64 = r.get("surv_cnt");
                    let checklist = compute_clause8_checklist(Clause8Input {
                        has_syllabus: c_syl.is_some(),
                        relator_habilitado: relator
                            .as_ref()
                            .is_some_and(|rel| rel.status == "habilitado"),
                        has_attendance: attendance_key.is_some(),
                        has_grades: grades_key.is_some(),
                        participant_survey_count: survey_count,
                        issued_diploma_count: dip_cnt,
                    });
                    let mod_str: String = r.get("c_mod");
                    let course_name: String = r.get("c_name");
                    course_runs.push(CourseRunDetail {
                        run: CourseRun {
                            id: r.get("id"),
                            course_id: r.get("course_id"),
                            course_name: Some(course_name.clone()),
                            relator_id,
                            client_company: r.get("client_company"),
                            otic_name: r.get("otic_name"),
                            starts_on: r.get("starts_on"),
                            ends_on: r.get("ends_on"),
                            status: r.get("status"),
                            attendance_key,
                            grades_key,
                            unlock_diploma_on_survey: r.get("unlock_diploma_on_survey"),
                            closed_at: r.get("closed_at"),
                        },
                        course: Course {
                            id: r.get("course_id"),
                            organization_id,
                            name: course_name,
                            sence_code: r.get("c_sence"),
                            modality: Modality::parse(&mod_str).unwrap_or(Modality::Presencial),
                            duration_hours: r.get("c_hours"),
                            syllabus_key: c_syl,
                            objectives: r.get("c_obj"),
                            evaluation_method: r.get("c_eval"),
                            active: r.get("c_active"),
                            created_at: r.get("c_created"),
                        },
                        relator,
                        relator_warning: None,
                        checklist,
                        participant_count,
                        survey_count,
                    });
                }

                let kpis = compute_kpi_summary_in_tx(conn, organization_id, cycle_year).await?;

                let nc_rows = sqlx::query(
                    "SELECT id, origin, clause, description, course_run_id, root_cause, \
                            root_cause_5_whys, corrective_action, action_plan_json, owner_name, \
                            due_on, status, efficacy_check_due_at, efficacy_result, \
                            efficacy_verified_at, complainant_contact, resolved_at, created_at \
                     FROM non_conformities \
                     WHERE organization_id = $1 \
                     ORDER BY created_at DESC",
                )
                .bind(organization_id)
                .fetch_all(&mut *conn)
                .await
                .map_err(db_err)?;
                let non_conformities = nc_rows.iter().map(capa_from_row).collect();

                let ia_rows = sqlx::query(
                    "SELECT id, year, auditor_name, performed_on, findings, status \
                     FROM internal_audits \
                     WHERE organization_id = $1 AND year = $2 \
                     ORDER BY created_at DESC",
                )
                .bind(organization_id)
                .bind(cycle_year)
                .fetch_all(&mut *conn)
                .await
                .map_err(db_err)?;
                let internal_audits = ia_rows.iter().map(internal_audit_from_row).collect();

                let mr_rows = sqlx::query(
                    "SELECT id, year, held_on, inputs, decisions, approved_by, approved_at, report_key \
                     FROM management_reviews \
                     WHERE organization_id = $1 AND year = $2 \
                     ORDER BY year DESC",
                )
                .bind(organization_id)
                .bind(cycle_year)
                .fetch_all(&mut *conn)
                .await
                .map_err(db_err)?;
                let management_reviews = mr_rows.iter().map(management_review_from_row).collect();

                Ok(AuditRoomBundle {
                    organization,
                    sgc_documents,
                    course_runs,
                    relators,
                    suppliers,
                    kpis,
                    non_conformities,
                    internal_audits,
                    management_reviews,
                    audit_events: vec![],
                })
            })
        })
        .await
    }
}
