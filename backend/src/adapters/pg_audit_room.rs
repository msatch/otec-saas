use crate::adapters::pg_courses::CLAUSE8;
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
use crate::domain::readiness::{compute_supplier_renewal, ReadinessInput};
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

pub(crate) async fn load_readiness_input_in_tx(
    conn: &mut PgConnection,
    org_id: Uuid,
    year: i16,
) -> PortResult<ReadinessInput> {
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
    let habilitado_relators = usize::try_from(rel_row.get::<i64, _>("hab")).unwrap_or(0);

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
    let total_critical_suppliers = usize::try_from(sup_row.get::<i64, _>("total")).unwrap_or(0);
    let valid_critical_suppliers = usize::try_from(sup_row.get::<i64, _>("valid")).unwrap_or(0);

    let run_row = sqlx::query(&format!(
        "SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE complete) AS complete
         {CLAUSE8}
         WHERE cr.organization_id = $1 AND EXTRACT(YEAR FROM cr.starts_on)::smallint = $2"
    ))
    .bind(org_id)
    .bind(year)
    .fetch_one(&mut *conn)
    .await
    .map_err(db_err)?;
    let total_course_runs = usize::try_from(run_row.get::<i64, _>("total")).unwrap_or(0);
    let complete_course_runs = usize::try_from(run_row.get::<i64, _>("complete")).unwrap_or(0);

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
    let overdue_open_capas = usize::try_from(capa_row.get::<i64, _>("overdue_open")).unwrap_or(0);
    let overdue_efficacy_checks =
        usize::try_from(capa_row.get::<i64, _>("overdue_eff")).unwrap_or(0);

    Ok(ReadinessInput {
        year,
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
            Box::pin(async move { load_readiness_input_in_tx(conn, org_id, year).await })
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

                let run_rows = sqlx::query(&format!(
                    "SELECT cr.id, cr.course_id, cr.relator_id, cr.client_company, cr.otic_name, \
                            cr.starts_on, cr.ends_on, cr.status, cr.attendance_key, cr.grades_key, \
                            cr.unlock_diploma_on_survey, cr.closed_at, \
                            c.name AS c_name, c.sence_code AS c_sence, c.modality AS c_mod, \
                            c.duration_hours::float8 AS c_hours, c.syllabus_key AS c_syl, \
                            c.objectives AS c_obj, c.evaluation_method AS c_eval, \
                            c.active AS c_active, c.created_at AS c_created, \
                            part_cnt, passed_cnt, diploma_count, evidence.*
                     {CLAUSE8}
                     WHERE cr.organization_id = $1
                       AND EXTRACT(YEAR FROM cr.starts_on)::smallint = $2
                     ORDER BY cr.starts_on DESC"
                ))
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
                    let passed_count: i64 = r.get("passed_cnt");
                    let survey_response_count: i64 = r.get("surv_cnt");
                    let checklist = crate::adapters::pg_courses::checklist_from_row(r);
                    let mod_str: String = r.get("c_mod");
                    let course_name: String = r.get("c_name");
                    course_runs.push(CourseRunDetail {
                        diploma_count:r.get("diploma_count"),
                        course_run: CourseRun {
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
                        passed_count,
                        survey_response_count,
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
                    kpi_summary: kpis,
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::application::courses::{compute_clause8_checklist, CourseExtras};
    use crate::domain::tenant::Role;
    use crate::ports::CourseOpsRepository;

    // Run against a disposable migrated database with a seed role that can SET ROLE otec_app.
    #[tokio::test]
    #[ignore = "requires OTEC_TEST_DATABASE_URL"]
    async fn clause8_postgres() {
        let url = std::env::var("OTEC_TEST_DATABASE_URL").unwrap();
        let pool = sqlx::postgres::PgPoolOptions::new()
            .after_connect(|conn, _| {
                Box::pin(async move {
                    sqlx::query("SET ROLE otec_app").execute(conn).await?;
                    Ok(())
                })
            })
            .connect(&url)
            .await
            .unwrap();
        let seed = PgPool::connect(&url).await.unwrap();
        let repo = PgAuditRoomRepository::new(pool.clone());
        let ctx = TenantContext {
            organization_id: Uuid::new_v4(),
            user_id: Uuid::new_v4(),
            role: Role::Consultant,
        };
        let other = Uuid::new_v4();
        for org in [ctx.organization_id, other] {
            let mut tx = seed.begin().await.unwrap();
            sqlx::query("SELECT set_config('app.current_organization_id',$1,true)")
                .bind(org.to_string())
                .execute(&mut *tx)
                .await
                .unwrap();
            sqlx::raw_sql(include_str!("clause8_fixture.sql"))
                .execute(&mut *tx)
                .await
                .unwrap();
            tx.commit().await.unwrap();
        }
        sqlx::query("INSERT INTO memberships (organization_id,user_id,email,role) VALUES ($1,$2,'consultant@example.invalid','consultant')")
          .bind(ctx.organization_id).bind(ctx.user_id).execute(&seed).await.unwrap();
        let ops = crate::adapters::pg_courses::PgCourseOpsRepository::new(pool.clone());
        let query = serde_json::from_value(
            serde_json::json!({"year":2026,"incomplete":true,"limit":2,"offset":4}),
        )
        .unwrap();
        let page = ops.list_runs(&ctx, &query).await.unwrap();
        assert_eq!(
            (
                page.items.len(),
                page.total,
                page.cycle_total,
                page.complete
            ),
            (1, 5, 7, 2)
        );
        assert!(page.items[0].checklist.completed_count < 6);
        let input = repo.load_readiness_input(&ctx, 2026).await.unwrap();
        assert_eq!(
            (input.total_course_runs, input.complete_course_runs),
            (7, 2)
        );
        let bundle = repo
            .load_audit_room_bundle(ctx.organization_id, 2026)
            .await
            .unwrap();
        assert_eq!(bundle.course_runs.len(), 7);
        assert!((bundle.kpi_summary.folder_completeness.unwrap() - 200.0 / 7.0).abs() < 0.001);
        let report = crate::domain::readiness::compute_readiness_score(&input);
        let gap = report.gaps.iter().find(|g| g.clause == 8).unwrap();
        assert_eq!(gap.message, "Ver 5 carpetas pendientes");
        assert_eq!(gap.action_route, "/cursos?year=2026&incomplete=true");
        for (year, expected) in [(2024, 0), (2025, 1)] {
            let stats = repo.load_readiness_input(&ctx, year).await.unwrap();
            assert_eq!(
                (stats.total_course_runs, stats.complete_course_runs),
                (expected, expected)
            );
        }
        for (suffix, expired, revoked) in [
            ("valid", false, false),
            ("expired", true, false),
            ("revoked", false, true),
        ] {
            let token = format!("{}-{suffix}", ctx.organization_id);
            sqlx::query("INSERT INTO audit_rooms(organization_id,token_hash,created_by,expires_at,revoked_at) VALUES($1,$2,$3,CASE WHEN $4 THEN now()-interval '1 day' ELSE now()+interval '1 day' END, CASE WHEN $5 THEN now() END)")
                .bind(ctx.organization_id).bind(&token).bind(ctx.user_id).bind(expired).bind(revoked).execute(&seed).await.unwrap();
            let meta = repo
                .get_audit_room_meta_by_token_hash(ctx.organization_id, &token)
                .await;
            if expired || revoked {
                assert!(matches!(meta, Err(PortError::TokenExpired)));
            } else {
                meta.unwrap();
            }
            assert!(matches!(
                repo.get_audit_room_meta_by_token_hash(Uuid::new_v4(), &token)
                    .await,
                Err(PortError::TokenExpired)
            ));
        }
        let foreign_relator: Uuid =
            sqlx::query_scalar("SELECT id FROM relators WHERE organization_id=$1")
                .bind(other)
                .fetch_one(&seed)
                .await
                .unwrap();
        let run = &bundle.course_runs[0].course_run;
        let assignment =
            serde_json::from_value(serde_json::json!({"relator_id":foreign_relator})).unwrap();
        let editor = TenantContext {
            role: Role::Owner,
            ..ctx.clone()
        };
        assert!(matches!(
            ops.update_run(&editor, run.id, &assignment).await,
            Err(PortError::NotFound)
        ));
        assert_eq!(
            ops.get_run(&ctx, run.id).await.unwrap().relator_id,
            run.relator_id
        );
        let foreign_course: Uuid =
            sqlx::query_scalar("SELECT id FROM courses WHERE organization_id=$1")
                .bind(other)
                .fetch_one(&seed)
                .await
                .unwrap();
        let new_run = |course_id: Uuid, relator_id: Option<Uuid>| {
            serde_json::from_value(serde_json::json!({
                "course_id":course_id,"relator_id":relator_id,"starts_on":"2027-01-01"
            }))
            .unwrap()
        };
        for invalid in [
            new_run(run.course_id, Some(foreign_relator)),
            new_run(foreign_course, None),
        ] {
            assert!(matches!(
                ops.create_run(&editor, &invalid, "participant", "client")
                    .await,
                Err(PortError::NotFound)
            ));
        }
        let created = ops
            .create_run(
                &editor,
                &new_run(run.course_id, run.relator_id),
                &Uuid::new_v4().to_string(),
                &Uuid::new_v4().to_string(),
            )
            .await
            .unwrap();
        assert_eq!(created.relator_id, run.relator_id);
        assert_eq!(
            repo.load_readiness_input(&ctx, 2027)
                .await
                .unwrap()
                .total_course_runs,
            1
        );
        for detail in bundle.course_runs {
            let run = ops.get_run(&ctx, detail.course_run.id).await.unwrap();
            let people = ops.list_participants(&ctx, run.id).await.unwrap();
            let surveys = ops.count_participant_surveys(&ctx, run.id).await.unwrap();
            assert_eq!(
                detail.checklist,
                compute_clause8_checklist(
                    &detail.course,
                    &run,
                    detail.relator.as_ref(),
                    &people,
                    surveys
                )
            );
            let name = detail.course_run.client_company.unwrap();
            assert_eq!(
                detail.checklist.completed_count == 6,
                matches!(name.as_str(), "grade" | "file"),
                "{name}"
            );
        }
    }
}
