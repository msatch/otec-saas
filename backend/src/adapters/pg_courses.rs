//! PostgreSQL adapter for Module 2: Courses, Carpeta del Curso, Participants & Diplomas.

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use sqlx::postgres::PgRow;
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::adapters::postgres::{db_err, with_tenant_tx};
use crate::application::courses::CourseExtras;
use crate::domain::entities::{
    BulkParticipantRow, Course, CourseRun, CourseRunListItem, CourseRunPage, CreateCourseRunInput,
    DiplomaVerification, ListQuery, Participant, UpdateCourseInput, UpdateCourseRunInput,
    UpdateParticipantInput,
};
use crate::domain::nch2728::Modality;
use crate::domain::tenant::TenantContext;
use crate::ports::{CourseOpsRepository, PortError, PortResult};

pub(super) const CLAUSE8: &str = include_str!("clause8.sql");

pub(super) fn checklist_from_row(r: &PgRow) -> crate::domain::entities::Clause8Checklist {
    crate::domain::readiness::compute_clause8_checklist(crate::domain::readiness::Clause8Input {
        has_syllabus: r.get("has_syllabus"),
        relator_habilitado: r.get("habilitado"),
        has_attendance: r.get("has_attendance"),
        has_grades: r.get("has_grades"),
        participant_survey_count: r.get("surv_cnt"),
        issued_diploma_count: r.get("qualifying_diplomas"),
    })
}

const COURSE_COLS: &str = "id, organization_id, name, sence_code, modality, \
    duration_hours::float8 AS duration_hours, syllabus_key, objectives, \
    evaluation_method, active, created_at";

const RUN_COLS: &str = "cr.id, cr.course_id, c.name AS course_name, cr.relator_id, \
    cr.client_company, cr.otic_name, cr.starts_on, cr.ends_on, cr.status, \
    cr.attendance_key, cr.grades_key, cr.unlock_diploma_on_survey, cr.closed_at";

const PARTICIPANT_COLS: &str = "id, course_run_id, rut, full_name, email, whatsapp_phone, \
    attendance_pct::float8 AS attendance_pct, final_grade::float8 AS final_grade, \
    passed, diploma_code, survey_completed_at";

fn course_from_row(r: &PgRow) -> PortResult<Course> {
    let modality: String = r.get("modality");
    Ok(Course {
        id: r.get("id"),
        organization_id: r.get("organization_id"),
        name: r.get("name"),
        sence_code: r.get("sence_code"),
        modality: Modality::parse(&modality)
            .ok_or_else(|| PortError::Internal("unknown modality in database".to_owned()))?,
        duration_hours: r.get("duration_hours"),
        syllabus_key: r.get("syllabus_key"),
        objectives: r.get("objectives"),
        evaluation_method: r.get("evaluation_method"),
        active: r.get("active"),
        created_at: r.get("created_at"),
    })
}

fn run_from_row(r: &PgRow) -> CourseRun {
    CourseRun {
        id: r.get("id"),
        course_id: r.get("course_id"),
        course_name: r.get("course_name"),
        relator_id: r.get("relator_id"),
        client_company: r.get("client_company"),
        otic_name: r.get("otic_name"),
        starts_on: r.get("starts_on"),
        ends_on: r.get("ends_on"),
        status: r.get("status"),
        attendance_key: r.get("attendance_key"),
        grades_key: r.get("grades_key"),
        unlock_diploma_on_survey: r.get("unlock_diploma_on_survey"),
        closed_at: r.get("closed_at"),
    }
}

fn participant_from_row(r: &PgRow) -> Participant {
    Participant {
        id: r.get("id"),
        course_run_id: r.get("course_run_id"),
        rut: r.get("rut"),
        full_name: r.get("full_name"),
        email: r.get("email"),
        whatsapp_phone: r.get("whatsapp_phone"),
        attendance_pct: r.get("attendance_pct"),
        final_grade: r.get("final_grade"),
        passed: r.get("passed"),
        diploma_code: r.get("diploma_code"),
        survey_completed_at: r.get("survey_completed_at"),
    }
}

fn mask_rut(rut: &str) -> String {
    if let Some((body, dv)) = rut.rsplit_once('-') {
        let visible: String = body
            .chars()
            .rev()
            .take(4)
            .collect::<String>()
            .chars()
            .rev()
            .collect();
        format!("**.***{visible}-{dv}")
    } else {
        "**.***-X".to_owned()
    }
}

#[derive(Clone)]
pub struct PgCourseOpsRepository {
    pool: PgPool,
}

impl PgCourseOpsRepository {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl CourseOpsRepository for PgCourseOpsRepository {
    async fn update_course(
        &self,
        ctx: &TenantContext,
        course_id: Uuid,
        input: &UpdateCourseInput,
    ) -> PortResult<Course> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        let modality_str = input.modality.map(|m| m.as_str().to_owned());
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "UPDATE courses SET \
                        name = COALESCE($3, name), \
                        sence_code = COALESCE($4, sence_code), \
                        modality = COALESCE($5, modality), \
                        duration_hours = COALESCE($6::float8::numeric, duration_hours), \
                        syllabus_key = COALESCE($7, syllabus_key), \
                        objectives = COALESCE($8, objectives), \
                        evaluation_method = COALESCE($9, evaluation_method), \
                        active = COALESCE($10, active), \
                        updated_at = now() \
                     WHERE id = $1 AND organization_id = $2 \
                     RETURNING {COURSE_COLS}"
                ))
                .bind(course_id)
                .bind(org_id)
                .bind(&input.name)
                .bind(&input.sence_code)
                .bind(&modality_str)
                .bind(input.duration_hours)
                .bind(&input.syllabus_key)
                .bind(&input.objectives)
                .bind(&input.evaluation_method)
                .bind(input.active)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                course_from_row(&row)
            })
        })
        .await
    }

    async fn list_runs(&self, ctx: &TenantContext, query: &ListQuery) -> PortResult<CourseRunPage> {
        let org_id = ctx.organization_id;
        let limit = query.normalized_limit();
        let offset = query.normalized_offset();
        let status = query.status.clone();
        let year = query.year.map(i32::from);
        let incomplete = query.incomplete.unwrap_or(false);
        let search = query
            .search
            .as_ref()
            .map(|s| format!("%{}%", s.trim().to_lowercase()));
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let rows = sqlx::query(&format!(
                    "WITH runs AS (
                        SELECT {RUN_COLS}, cr.created_at, c.sence_code, c.modality,
                               rel.full_name AS relator_name, rel.status AS relator_status,
                               evidence.*, checklist.complete
                        {CLAUSE8}
                        WHERE cr.organization_id = $1
                          AND ($2::text IS NULL OR cr.status = $2)
                          AND ($3::int IS NULL OR EXTRACT(YEAR FROM cr.starts_on)::int = $3)
                          AND ($4::text IS NULL OR LOWER(c.name) LIKE $4 OR LOWER(COALESCE(cr.client_company, '')) LIKE $4)
                    ), totals AS (
                        SELECT count(*) AS cycle_total, count(*) FILTER (WHERE complete) AS complete_count,
                               count(*) FILTER (WHERE NOT $7 OR NOT complete) AS total FROM runs
                    ), page AS (
                        SELECT * FROM runs WHERE NOT $7 OR NOT complete
                        ORDER BY starts_on DESC, created_at DESC, id LIMIT $5 OFFSET $6
                    )
                    SELECT totals.*, page.* FROM totals LEFT JOIN page ON true
                    ORDER BY starts_on DESC, created_at DESC, id"
                ))
                .bind(org_id)
                .bind(&status)
                .bind(year)
                .bind(&search)
                .bind(limit)
                .bind(offset)
                .bind(incomplete)
                .fetch_all(conn)
                .await
                .map_err(db_err)?;

                // The aggregate always returns one row, even beyond the final page.
                let items = rows.iter()
                    .filter(|r| r.get::<Option<Uuid>, _>("id").is_some())
                    .map(|r| CourseRunListItem {
                        run: run_from_row(r),
                        checklist: checklist_from_row(r),
                        relator_name: r.get("relator_name"),
                        relator_status: r.get("relator_status"),
                        sence_code: r.get("sence_code"),
                        modality: r.get("modality"),
                    })
                    .collect();
                Ok(CourseRunPage {
                    total: rows[0].get("total"),
                    cycle_total: rows[0].get("cycle_total"),
                    complete: rows[0].get("complete_count"),
                    items,
                })
            })
        })
        .await
    }

    async fn create_run(
        &self,
        ctx: &TenantContext,
        input: &CreateCourseRunInput,
        survey_token_hash: &str,
        client_survey_token_hash: &str,
    ) -> PortResult<CourseRun> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        let survey_hash = survey_token_hash.to_owned();
        let client_hash = client_survey_token_hash.to_owned();
        let unlock = input.unlock_diploma_on_survey.unwrap_or(true);
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let inserted_id: Uuid = sqlx::query_scalar(
                    "INSERT INTO course_runs \
                     (organization_id, course_id, relator_id, client_company, otic_name, \
                      starts_on, ends_on, unlock_diploma_on_survey, survey_token_hash, \
                      client_survey_token_hash) \
                     SELECT $1, c.id, $3, $4, $5, $6, $7, $8, $9, $10 \
                     FROM courses c WHERE c.id = $2 AND c.organization_id = $1 \
                       AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM relators r \
                            WHERE r.id = $3 AND r.organization_id = $1)) \
                     RETURNING id",
                )
                .bind(org_id)
                .bind(input.course_id)
                .bind(input.relator_id)
                .bind(&input.client_company)
                .bind(&input.otic_name)
                .bind(input.starts_on)
                .bind(input.ends_on)
                .bind(unlock)
                .bind(&survey_hash)
                .bind(&client_hash)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;

                let row = sqlx::query(&format!(
                    "SELECT {RUN_COLS} \
                     FROM course_runs cr \
                     JOIN courses c ON c.id = cr.course_id \
                     WHERE cr.id = $1 AND cr.organization_id = $2"
                ))
                .bind(inserted_id)
                .bind(org_id)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(run_from_row(&row))
            })
        })
        .await
    }

    async fn get_run(&self, ctx: &TenantContext, run_id: Uuid) -> PortResult<CourseRun> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "SELECT {RUN_COLS} \
                     FROM course_runs cr \
                     JOIN courses c ON c.id = cr.course_id \
                     WHERE cr.id = $1 AND cr.organization_id = $2"
                ))
                .bind(run_id)
                .bind(org_id)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(run_from_row(&row))
            })
        })
        .await
    }

    async fn update_run(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
        input: &UpdateCourseRunInput,
    ) -> PortResult<CourseRun> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                sqlx::query(
                    "UPDATE course_runs SET \
                        relator_id = COALESCE($3, relator_id), \
                        client_company = COALESCE($4, client_company), \
                        otic_name = COALESCE($5, otic_name), \
                        starts_on = COALESCE($6, starts_on), \
                        ends_on = COALESCE($7, ends_on), \
                        attendance_key = COALESCE($8, attendance_key), \
                        grades_key = COALESCE($9, grades_key), \
                        unlock_diploma_on_survey = COALESCE($10, unlock_diploma_on_survey), \
                        status = COALESCE($11, status), \
                        updated_at = now() \
                     WHERE id = $1 AND organization_id = $2 \
                       AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM relators r \
                            WHERE r.id = $3 AND r.organization_id = $2)) \
                     RETURNING id",
                )
                .bind(run_id)
                .bind(org_id)
                .bind(input.relator_id)
                .bind(&input.client_company)
                .bind(&input.otic_name)
                .bind(input.starts_on)
                .bind(input.ends_on)
                .bind(&input.attendance_key)
                .bind(&input.grades_key)
                .bind(input.unlock_diploma_on_survey)
                .bind(&input.status)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;

                let row = sqlx::query(&format!(
                    "SELECT {RUN_COLS} \
                     FROM course_runs cr \
                     JOIN courses c ON c.id = cr.course_id \
                     WHERE cr.id = $1 AND cr.organization_id = $2"
                ))
                .bind(run_id)
                .bind(org_id)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(run_from_row(&row))
            })
        })
        .await
    }

    async fn close_run(&self, ctx: &TenantContext, run_id: Uuid) -> PortResult<CourseRun> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                sqlx::query(
                    "UPDATE course_runs \
                     SET status = 'closed', closed_at = COALESCE(closed_at, now()), updated_at = now() \
                     WHERE id = $1 AND organization_id = $2",
                )
                .bind(run_id)
                .bind(org_id)
                .execute(&mut *conn)
                .await
                .map_err(db_err)?;

                let row = sqlx::query(&format!(
                    "SELECT {RUN_COLS} \
                     FROM course_runs cr \
                     JOIN courses c ON c.id = cr.course_id \
                     WHERE cr.id = $1 AND cr.organization_id = $2"
                ))
                .bind(run_id)
                .bind(org_id)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(run_from_row(&row))
            })
        })
        .await
    }

    async fn list_participants(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
    ) -> PortResult<Vec<Participant>> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let rows = sqlx::query(&format!(
                    "SELECT {PARTICIPANT_COLS} \
                     FROM participants \
                     WHERE organization_id = $1 AND course_run_id = $2 \
                     ORDER BY full_name ASC"
                ))
                .bind(org_id)
                .bind(run_id)
                .fetch_all(conn)
                .await
                .map_err(db_err)?;
                Ok(rows.iter().map(participant_from_row).collect())
            })
        })
        .await
    }

    async fn bulk_insert_participants(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
        rows: &[BulkParticipantRow],
    ) -> PortResult<(usize, usize)> {
        let org_id = ctx.organization_id;
        let rows = rows.to_vec();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let mut imported: usize = 0;
                let mut skipped: usize = 0;
                for r in rows {
                    let res = sqlx::query(
                        "INSERT INTO participants \
                         (organization_id, course_run_id, rut, full_name, email, whatsapp_phone) \
                         VALUES ($1, $2, $3, $4, $5, $6) \
                         ON CONFLICT (course_run_id, rut) DO NOTHING",
                    )
                    .bind(org_id)
                    .bind(run_id)
                    .bind(&r.rut)
                    .bind(&r.full_name)
                    .bind(&r.email)
                    .bind(&r.whatsapp_phone)
                    .execute(&mut *conn)
                    .await
                    .map_err(db_err)?;
                    if res.rows_affected() > 0 {
                        imported += 1;
                    } else {
                        skipped += 1;
                    }
                }
                Ok((imported, skipped))
            })
        })
        .await
    }

    async fn update_participant(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
        participant_id: Uuid,
        input: &UpdateParticipantInput,
    ) -> PortResult<Participant> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "UPDATE participants SET \
                        attendance_pct = COALESCE($4::float8::numeric, attendance_pct), \
                        final_grade = COALESCE($5::float8::numeric, final_grade), \
                        passed = COALESCE($6, passed), \
                        updated_at = now() \
                     WHERE id = $1 AND course_run_id = $2 AND organization_id = $3 \
                     RETURNING {PARTICIPANT_COLS}"
                ))
                .bind(participant_id)
                .bind(run_id)
                .bind(org_id)
                .bind(input.attendance_pct)
                .bind(input.final_grade)
                .bind(input.passed)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(participant_from_row(&row))
            })
        })
        .await
    }

    async fn assign_diploma_code(
        &self,
        ctx: &TenantContext,
        participant_id: Uuid,
        diploma_code: &str,
    ) -> PortResult<Participant> {
        let org_id = ctx.organization_id;
        let code = diploma_code.to_owned();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "UPDATE participants \
                     SET diploma_code = COALESCE(diploma_code, $3), updated_at = now() \
                     WHERE id = $1 AND organization_id = $2 \
                     RETURNING {PARTICIPANT_COLS}"
                ))
                .bind(participant_id)
                .bind(org_id)
                .bind(&code)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(participant_from_row(&row))
            })
        })
        .await
    }
}

#[async_trait]
impl CourseExtras for PgCourseOpsRepository {
    async fn count_participant_surveys(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
    ) -> PortResult<i64> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let count: i64 = sqlx::query_scalar(
                    "SELECT COUNT(*) FROM survey_responses \
                     WHERE organization_id = $1 AND course_run_id = $2 \
                       AND respondent_type = 'participant'",
                )
                .bind(org_id)
                .bind(run_id)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(count)
            })
        })
        .await
    }

    async fn get_diploma_verification(
        &self,
        organization_id: Uuid,
        participant_id: Uuid,
        diploma_code: &str,
    ) -> PortResult<DiplomaVerification> {
        let mut tx = self.pool.begin().await.map_err(db_err)?;
        sqlx::query("SELECT set_config('app.current_organization_id', $1, true)")
            .bind(organization_id.to_string())
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;

        let row = sqlx::query(
            "SELECT p.full_name, p.rut AS participant_rut, p.diploma_code, p.updated_at, \
                    c.name AS course_name, c.sence_code, c.duration_hours::float8 AS duration_hours, \
                    cr.starts_on, cr.ends_on, \
                    o.legal_name AS otec_legal_name, o.rut AS otec_rut \
             FROM participants p \
             JOIN course_runs cr ON cr.id = p.course_run_id \
             JOIN courses c ON c.id = cr.course_id \
             JOIN organizations o ON o.id = p.organization_id \
             WHERE p.organization_id = $1 AND p.id = $2 AND p.diploma_code = $3",
        )
        .bind(organization_id)
        .bind(participant_id)
        .bind(diploma_code)
        .fetch_one(&mut *tx)
        .await
        .map_err(db_err)?;
        tx.commit().await.map_err(db_err)?;

        let participant_rut: String = row.get("participant_rut");
        let issued_at: DateTime<Utc> = row.get("updated_at");
        Ok(DiplomaVerification {
            valid: true,
            diploma_code: row.get("diploma_code"),
            participant_name: row.get("full_name"),
            participant_rut_masked: mask_rut(&participant_rut),
            course_name: row.get("course_name"),
            sence_code: row.get("sence_code"),
            duration_hours: row.get("duration_hours"),
            starts_on: row.get("starts_on"),
            ends_on: row.get("ends_on"),
            otec_legal_name: row.get("otec_legal_name"),
            otec_rut: row.get("otec_rut"),
            issued_at,
        })
    }
}
