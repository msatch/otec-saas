use async_trait::async_trait;
use chrono::{Datelike, NaiveDate, Utc};
use sqlx::{PgConnection, PgPool, Row};
use uuid::Uuid;

use crate::adapters::postgres::{db_err, with_tenant_tx, TxFuture};
use crate::application::surveys::SurveyPortalStore;
use crate::domain::entities::{
    ComplaintPublicOrg, KpiItem, KpiModalityPoint, KpiMonthlyPoint, KpiSummary, LowScoreAlert,
    QualityObjective, SubmitComplaintInput, SurveyPublicInfo, UpdateQualityObjectiveInput,
};
use crate::domain::templates::generate_diploma_code;
use crate::domain::tenant::TenantContext;
use crate::ports::{PortError, PortResult, RecordSurveyInput, SurveyKpiRepository};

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
pub struct PgSurveyRepository {
    pool: PgPool,
}

impl PgSurveyRepository {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

fn objective_from_row(r: &sqlx::postgres::PgRow) -> QualityObjective {
    QualityObjective {
        id: r.get("id"),
        name: r.get("name"),
        metric_key: r.get("metric_key"),
        operator: r.get("operator"),
        target_value: r.get("target_value"),
        unit: r.get("unit"),
        current_value: r.get("current_value"),
        year: r.get("year"),
    }
}

pub(crate) async fn compute_kpi_summary_in_tx(
    conn: &mut PgConnection,
    org_id: Uuid,
    year: i16,
) -> PortResult<KpiSummary> {
    let part_row = sqlx::query(
        "SELECT AVG(overall_score)::float8 * 20.0 AS sat, \
                AVG(relator_score)::float8 * 20.0 AS rel \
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
    let participant_satisfaction: Option<f64> = part_row.get("sat");
    let relator_avg_score: Option<f64> = part_row.get("rel");

    let client_row = sqlx::query(
        "SELECT AVG(overall_score)::float8 * 20.0 AS sat \
         FROM survey_responses sr \
         JOIN course_runs cr ON cr.id = sr.course_run_id \
         WHERE sr.organization_id = $1 \
           AND sr.respondent_type = 'corporate_client' \
           AND EXTRACT(YEAR FROM cr.starts_on)::smallint = $2",
    )
    .bind(org_id)
    .bind(year)
    .fetch_one(&mut *conn)
    .await
    .map_err(db_err)?;
    let client_satisfaction: Option<f64> = client_row.get("sat");

    let folder_row = sqlx::query(
        "SELECT COUNT(*) FILTER (WHERE cr.status = 'closed')::float8 AS total_closed, \
                COUNT(*) FILTER (WHERE cr.status = 'closed' \
                  AND c.syllabus_key IS NOT NULL \
                  AND rel.status = 'habilitado' \
                  AND cr.attendance_key IS NOT NULL \
                  AND cr.grades_key IS NOT NULL \
                  AND EXISTS (SELECT 1 FROM survey_responses sr WHERE sr.course_run_id = cr.id AND sr.respondent_type = 'participant') \
                  AND EXISTS (SELECT 1 FROM participants p WHERE p.course_run_id = cr.id AND p.diploma_code IS NOT NULL) \
                )::float8 AS complete_closed \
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
    let total_closed: f64 = folder_row.get("total_closed");
    let complete_closed: f64 = folder_row.get("complete_closed");
    let folder_completeness = if total_closed > 0.0 {
        Some((complete_closed / total_closed) * 100.0)
    } else {
        None
    };

    let sla_row = sqlx::query(
        "SELECT COUNT(*)::float8 AS total_c, \
                COUNT(*) FILTER (WHERE status = 'closed' AND (due_on IS NULL OR resolved_at::date <= due_on))::float8 AS on_time \
         FROM non_conformities \
         WHERE organization_id = $1 \
           AND origin = 'complaint' \
           AND EXTRACT(YEAR FROM created_at)::smallint = $2",
    )
    .bind(org_id)
    .bind(year)
    .fetch_one(&mut *conn)
    .await
    .map_err(db_err)?;
    let total_c: f64 = sla_row.get("total_c");
    let on_time: f64 = sla_row.get("on_time");
    let complaint_sla = if total_c > 0.0 {
        Some((on_time / total_c) * 100.0)
    } else {
        None
    };

    let obj_rows = sqlx::query(
        "SELECT id, name, metric_key, operator, target_value::float8 AS target_value, \
                unit, current_value::float8 AS current_value, year \
         FROM quality_objectives \
         WHERE organization_id = $1 AND year = $2 \
         ORDER BY name",
    )
    .bind(org_id)
    .bind(year)
    .fetch_all(&mut *conn)
    .await
    .map_err(db_err)?;
    let mut objectives: Vec<QualityObjective> = obj_rows.iter().map(objective_from_row).collect();
    for obj in &mut objectives {
        obj.current_value = match obj.metric_key.as_deref() {
            Some("participant_satisfaction") => participant_satisfaction,
            Some("client_satisfaction") => client_satisfaction,
            Some("folder_completeness") => folder_completeness,
            Some("complaint_sla") => complaint_sla,
            Some("relator_avg_score") => relator_avg_score,
            _ => obj.current_value,
        };
    }

    let kpis: Vec<KpiItem> = objectives
        .iter()
        .map(|obj| {
            let status = match obj.current_value {
                None => "amarillo",
                Some(actual) if obj.operator == "lte" => {
                    if actual <= obj.target_value {
                        "verde"
                    } else if actual <= obj.target_value + 10.0 {
                        "amarillo"
                    } else {
                        "rojo"
                    }
                }
                Some(actual) => {
                    if actual >= obj.target_value {
                        "verde"
                    } else if actual + 10.0 >= obj.target_value {
                        "amarillo"
                    } else {
                        "rojo"
                    }
                }
            };
            KpiItem {
                metric_key: obj
                    .metric_key
                    .clone()
                    .unwrap_or_else(|| obj.id.to_string()),
                name: obj.name.clone(),
                actual_value: obj.current_value,
                target_value: obj.target_value,
                operator: obj.operator.clone(),
                status: status.to_owned(),
            }
        })
        .collect();

    let trend_rows = sqlx::query(
        "SELECT to_char(sr.submitted_at, 'YYYY-MM') AS month, \
                AVG(sr.overall_score)::float8 * 20.0 AS pct, \
                COUNT(*)::bigint AS cnt \
         FROM survey_responses sr \
         JOIN course_runs cr ON cr.id = sr.course_run_id \
         WHERE sr.organization_id = $1 \
           AND sr.respondent_type = 'participant' \
           AND EXTRACT(YEAR FROM cr.starts_on)::smallint = $2 \
         GROUP BY 1 ORDER BY 1",
    )
    .bind(org_id)
    .bind(year)
    .fetch_all(&mut *conn)
    .await
    .map_err(db_err)?;
    let monthly_trend = trend_rows
        .iter()
        .map(|r| KpiMonthlyPoint {
            month: r.get("month"),
            participant_pct: r.get("pct"),
            response_count: r.get("cnt"),
        })
        .collect();

    let mod_rows = sqlx::query(
        "SELECT c.modality AS modality, \
                AVG(sr.overall_score)::float8 * 20.0 AS pct, \
                COUNT(DISTINCT cr.id)::bigint AS run_cnt \
         FROM survey_responses sr \
         JOIN course_runs cr ON cr.id = sr.course_run_id \
         JOIN courses c ON c.id = cr.course_id \
         WHERE sr.organization_id = $1 \
           AND sr.respondent_type = 'participant' \
           AND EXTRACT(YEAR FROM cr.starts_on)::smallint = $2 \
         GROUP BY c.modality ORDER BY c.modality",
    )
    .bind(org_id)
    .bind(year)
    .fetch_all(&mut *conn)
    .await
    .map_err(db_err)?;
    let by_modality = mod_rows
        .iter()
        .map(|r| KpiModalityPoint {
            modality: r.get("modality"),
            participant_pct: r.get("pct"),
            run_count: r.get("run_cnt"),
        })
        .collect();

    let alert_rows = sqlx::query(
        "SELECT cr.id AS course_run_id, c.name AS course_name, cr.starts_on, \
                AVG(sr.overall_score)::float8 * 20.0 AS pct, \
                COUNT(*)::bigint AS cnt \
         FROM survey_responses sr \
         JOIN course_runs cr ON cr.id = sr.course_run_id \
         JOIN courses c ON c.id = cr.course_id \
         WHERE sr.organization_id = $1 \
           AND sr.respondent_type = 'participant' \
           AND EXTRACT(YEAR FROM cr.starts_on)::smallint = $2 \
           AND NOT EXISTS ( \
               SELECT 1 FROM non_conformities nc \
               WHERE nc.organization_id = $1 AND nc.course_run_id = cr.id \
           ) \
         GROUP BY cr.id, c.name, cr.starts_on \
         HAVING AVG(sr.overall_score)::float8 * 20.0 < 75.0 \
         ORDER BY pct ASC",
    )
    .bind(org_id)
    .bind(year)
    .fetch_all(&mut *conn)
    .await
    .map_err(db_err)?;
    let low_score_alerts = alert_rows
        .iter()
        .map(|r| LowScoreAlert {
            course_run_id: r.get("course_run_id"),
            course_name: r.get("course_name"),
            starts_on: r.get("starts_on"),
            participant_pct: r.get("pct"),
            response_count: r.get("cnt"),
        })
        .collect();

    Ok(KpiSummary {
        year,
        kpis,
        participant_satisfaction,
        client_satisfaction,
        folder_completeness,
        complaint_sla,
        relator_avg_score,
        objectives,
        monthly_trend,
        by_modality,
        low_score_alerts,
    })
}

#[async_trait]
impl SurveyKpiRepository for PgSurveyRepository {
    async fn record_survey_response(&self, input: &RecordSurveyInput<'_>) -> PortResult<Uuid> {
        let org_id = input.organization_id;
        let run_id = input.course_run_id;
        let respondent_type = input.respondent_type.to_owned();
        let overall_score = input.overall_score;
        let relator_score = input.relator_score;
        let scores_json = input.scores_json.clone();
        let comment = input.comment.map(str::to_owned);

        with_org_tx(&self.pool, org_id, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "INSERT INTO survey_responses \
                     (organization_id, course_run_id, respondent_type, overall_score, relator_score, scores_json, comment) \
                     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id",
                )
                .bind(org_id)
                .bind(run_id)
                .bind(&respondent_type)
                .bind(overall_score)
                .bind(relator_score)
                .bind(&scores_json)
                .bind(&comment)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(row.get("id"))
            })
        })
        .await
    }

    async fn record_public_complaint(
        &self,
        org_slug: &str,
        input: &SubmitComplaintInput,
        due_on: NaiveDate,
    ) -> PortResult<(Uuid, Uuid)> {
        let org_row = sqlx::query("SELECT id FROM organizations WHERE slug = $1")
            .bind(org_slug)
            .fetch_optional(&self.pool)
            .await
            .map_err(db_err)?
            .ok_or(PortError::NotFound)?;
        let org_id: Uuid = org_row.get("id");
        let desc = format!(
            "[{}] {}",
            input.kind.to_uppercase(),
            input.description.trim()
        );
        let contact = input.contact.trim().to_owned();
        let run_id = input.course_run_id;

        let ticket_id = with_org_tx(&self.pool, org_id, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "INSERT INTO non_conformities \
                     (organization_id, origin, clause, description, course_run_id, due_on, status, complainant_contact) \
                     VALUES ($1, 'complaint', 10, $2, $3, $4, 'open', $5) RETURNING id",
                )
                .bind(org_id)
                .bind(&desc)
                .bind(run_id)
                .bind(due_on)
                .bind(&contact)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(row.get::<Uuid, _>("id"))
            })
        })
        .await?;

        Ok((org_id, ticket_id))
    }

    async fn kpi_summary(&self, ctx: &TenantContext, year: i16) -> PortResult<KpiSummary> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move { compute_kpi_summary_in_tx(conn, org_id, year).await })
        })
        .await
    }

    async fn list_objectives(
        &self,
        ctx: &TenantContext,
        year: i16,
    ) -> PortResult<Vec<QualityObjective>> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let rows = sqlx::query(
                    "SELECT id, name, metric_key, operator, target_value::float8 AS target_value, \
                            unit, current_value::float8 AS current_value, year \
                     FROM quality_objectives \
                     WHERE organization_id = $1 AND year = $2 \
                     ORDER BY name",
                )
                .bind(org_id)
                .bind(year)
                .fetch_all(conn)
                .await
                .map_err(db_err)?;
                Ok(rows.iter().map(objective_from_row).collect())
            })
        })
        .await
    }

    async fn update_objective(
        &self,
        ctx: &TenantContext,
        objective_id: Uuid,
        input: &UpdateQualityObjectiveInput,
    ) -> PortResult<QualityObjective> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "UPDATE quality_objectives \
                     SET name = COALESCE($3, name), \
                         target_value = COALESCE($4::float8::numeric, target_value), \
                         operator = COALESCE($5, operator), \
                         updated_at = now() \
                     WHERE organization_id = $1 AND id = $2 \
                     RETURNING id, name, metric_key, operator, target_value::float8 AS target_value, \
                               unit, current_value::float8 AS current_value, year",
                )
                .bind(org_id)
                .bind(objective_id)
                .bind(&input.name)
                .bind(input.target_value)
                .bind(&input.operator)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(objective_from_row(&row))
            })
        })
        .await
    }
}

#[async_trait]
impl SurveyPortalStore for PgSurveyRepository {
    async fn update_course_run_survey_tokens(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
        participant_token_hash: &str,
        client_token_hash: &str,
    ) -> PortResult<()> {
        let org_id = ctx.organization_id;
        let p_hash = participant_token_hash.to_owned();
        let c_hash = client_token_hash.to_owned();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let res = sqlx::query(
                    "UPDATE course_runs \
                     SET survey_token_hash = $3, client_survey_token_hash = $4, updated_at = now() \
                     WHERE organization_id = $1 AND id = $2",
                )
                .bind(org_id)
                .bind(run_id)
                .bind(&p_hash)
                .bind(&c_hash)
                .execute(conn)
                .await
                .map_err(db_err)?;
                if res.rows_affected() == 0 {
                    return Err(PortError::NotFound);
                }
                Ok(())
            })
        })
        .await
    }

    async fn get_survey_public_info(
        &self,
        organization_id: Uuid,
        course_run_id: Uuid,
        respondent_type: &str,
    ) -> PortResult<SurveyPublicInfo> {
        let rtype = respondent_type.to_owned();
        with_org_tx(&self.pool, organization_id, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "SELECT COALESCE(o.brand_name, o.legal_name) AS otec_name, \
                            c.name AS course_name, cr.starts_on, cr.ends_on, \
                            rel.full_name AS relator_name, cr.unlock_diploma_on_survey \
                     FROM course_runs cr \
                     JOIN organizations o ON o.id = cr.organization_id \
                     JOIN courses c ON c.id = cr.course_id \
                     LEFT JOIN relators rel ON rel.id = cr.relator_id \
                     WHERE cr.organization_id = $1 AND cr.id = $2",
                )
                .bind(organization_id)
                .bind(course_run_id)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;

                Ok(SurveyPublicInfo {
                    otec_legal_name: row.get("otec_name"),
                    course_name: row.get("course_name"),
                    starts_on: row.get("starts_on"),
                    ends_on: row.get("ends_on"),
                    relator_name: row.get("relator_name"),
                    respondent_type: rtype,
                    unlock_diploma_on_survey: row.get("unlock_diploma_on_survey"),
                })
            })
        })
        .await
    }

    async fn match_and_unlock_diploma(
        &self,
        organization_id: Uuid,
        course_run_id: Uuid,
        normalized_rut: Option<&str>,
        email: Option<&str>,
    ) -> PortResult<Option<String>> {
        let rut = normalized_rut.map(str::to_owned);
        let email = email.map(str::to_owned);
        with_org_tx(&self.pool, organization_id, move |conn| {
            Box::pin(async move {
                let run_row = sqlx::query(
                    "SELECT unlock_diploma_on_survey, EXTRACT(YEAR FROM starts_on)::int AS yr \
                     FROM course_runs WHERE organization_id = $1 AND id = $2",
                )
                .bind(organization_id)
                .bind(course_run_id)
                .fetch_optional(&mut *conn)
                .await
                .map_err(db_err)?;
                let Some(run_row) = run_row else {
                    return Ok(None);
                };
                let unlock: bool = run_row.get("unlock_diploma_on_survey");
                let year: i32 = run_row.get("yr");

                let part_row = sqlx::query(
                    "SELECT id, passed, diploma_code \
                     FROM participants \
                     WHERE organization_id = $1 AND course_run_id = $2 \
                       AND (($3::text IS NOT NULL AND rut = $3) \
                         OR ($4::text IS NOT NULL AND LOWER(email) = $4)) \
                     LIMIT 1",
                )
                .bind(organization_id)
                .bind(course_run_id)
                .bind(&rut)
                .bind(&email)
                .fetch_optional(&mut *conn)
                .await
                .map_err(db_err)?;

                let Some(part_row) = part_row else {
                    return Ok(None);
                };
                let part_id: Uuid = part_row.get("id");
                let passed: Option<bool> = part_row.get("passed");
                let existing_code: Option<String> = part_row.get("diploma_code");

                let eligible = unlock && passed != Some(false);
                let final_code = if eligible {
                    Some(existing_code.unwrap_or_else(|| {
                        let y = if year > 0 { year } else { Utc::now().year() };
                        generate_diploma_code(y, organization_id, part_id)
                    }))
                } else {
                    None
                };

                sqlx::query(
                    "UPDATE participants \
                     SET survey_completed_at = now(), \
                         diploma_code = COALESCE(diploma_code, $3), \
                         updated_at = now() \
                     WHERE organization_id = $1 AND id = $2",
                )
                .bind(organization_id)
                .bind(part_id)
                .bind(&final_code)
                .execute(&mut *conn)
                .await
                .map_err(db_err)?;

                Ok(final_code)
            })
        })
        .await
    }

    async fn get_complaint_org_by_slug(&self, org_slug: &str) -> PortResult<ComplaintPublicOrg> {
        let row =
            sqlx::query("SELECT slug, legal_name, brand_name FROM organizations WHERE slug = $1")
                .bind(org_slug)
                .fetch_optional(&self.pool)
                .await
                .map_err(db_err)?
                .ok_or(PortError::NotFound)?;

        Ok(ComplaintPublicOrg {
            slug: row.get("slug"),
            legal_name: row.get("legal_name"),
            brand_name: row.get("brand_name"),
        })
    }
}
