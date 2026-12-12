use async_trait::async_trait;
use chrono::{Duration, Utc};
use serde_json::json;
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::adapters::pg_surveys::compute_kpi_summary_in_tx;
use crate::adapters::postgres::{db_err, with_tenant_tx};
use crate::application::capa::CapaExtStore;
use crate::domain::entities::{
    AuditRoom, CreateAuditRoomInput, CreateCapaInput, CreateInternalAuditInput, InternalAudit,
    ListQuery, ManagementReview, NonConformity, UpdateCapaInput, UpdateInternalAuditInput,
    UpdateManagementReviewInput,
};
use crate::domain::templates::default_internal_audit_findings;
use crate::domain::tenant::TenantContext;
use crate::ports::{CapaAuditRepository, PortError, PortResult};

#[derive(Clone)]
pub struct PgCapaRepository {
    pool: PgPool,
}

impl PgCapaRepository {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

const CAPA_COLS: &str = "id, origin, clause, description, course_run_id, root_cause, \
    root_cause_5_whys, corrective_action, action_plan_json, owner_name, due_on, status, \
    efficacy_check_due_at, efficacy_result, efficacy_verified_at, complainant_contact, \
    resolved_at, created_at";

pub(crate) fn capa_from_row(r: &sqlx::postgres::PgRow) -> NonConformity {
    NonConformity {
        id: r.get("id"),
        origin: r.get("origin"),
        clause: r.get("clause"),
        description: r.get("description"),
        course_run_id: r.get("course_run_id"),
        root_cause: r.get("root_cause"),
        root_cause_5_whys: r.get("root_cause_5_whys"),
        corrective_action: r.get("corrective_action"),
        action_plan_json: r.get("action_plan_json"),
        owner_name: r.get("owner_name"),
        due_on: r.get("due_on"),
        status: r.get("status"),
        efficacy_check_due_at: r.get("efficacy_check_due_at"),
        efficacy_result: r.get("efficacy_result"),
        efficacy_verified_at: r.get("efficacy_verified_at"),
        complainant_contact: r.get("complainant_contact"),
        resolved_at: r.get("resolved_at"),
        created_at: r.get("created_at"),
    }
}

pub(crate) fn internal_audit_from_row(r: &sqlx::postgres::PgRow) -> InternalAudit {
    InternalAudit {
        id: r.get("id"),
        year: r.get("year"),
        auditor_name: r.get("auditor_name"),
        performed_on: r.get("performed_on"),
        findings: r.get("findings"),
        status: r.get("status"),
    }
}

pub(crate) fn management_review_from_row(r: &sqlx::postgres::PgRow) -> ManagementReview {
    ManagementReview {
        id: r.get("id"),
        year: r.get("year"),
        held_on: r.get("held_on"),
        inputs: r.get("inputs"),
        decisions: r.get("decisions"),
        approved_by: r.get("approved_by"),
        approved_at: r.get("approved_at"),
        report_key: r.get("report_key"),
    }
}

fn audit_room_from_row(r: &sqlx::postgres::PgRow) -> AuditRoom {
    AuditRoom {
        id: r.get("id"),
        auditor_label: r.get("auditor_label"),
        cycle_year: r.get("cycle_year"),
        expires_at: r.get("expires_at"),
        revoked_at: r.get("revoked_at"),
        created_at: r.get("created_at"),
    }
}

#[async_trait]
impl CapaAuditRepository for PgCapaRepository {
    async fn list_capas(
        &self,
        ctx: &TenantContext,
        query: &ListQuery,
    ) -> PortResult<Vec<NonConformity>> {
        let org_id = ctx.organization_id;
        let status = query.status.clone();
        let search = query.search.clone();
        let limit = query.normalized_limit();
        let offset = query.normalized_offset();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let rows = sqlx::query(&format!(
                    "SELECT {CAPA_COLS} FROM non_conformities \
                     WHERE organization_id = $1 \
                       AND ($2::text IS NULL OR status = $2) \
                       AND ($3::text IS NULL OR description ILIKE '%' || $3 || '%') \
                     ORDER BY created_at DESC \
                     LIMIT $4 OFFSET $5"
                ))
                .bind(org_id)
                .bind(&status)
                .bind(&search)
                .bind(limit)
                .bind(offset)
                .fetch_all(conn)
                .await
                .map_err(db_err)?;
                Ok(rows.iter().map(capa_from_row).collect())
            })
        })
        .await
    }

    async fn create_capa(
        &self,
        ctx: &TenantContext,
        input: &CreateCapaInput,
    ) -> PortResult<NonConformity> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "INSERT INTO non_conformities \
                     (organization_id, origin, clause, description, course_run_id, due_on, status) \
                     VALUES ($1, $2, $3, $4, $5, $6, 'open') RETURNING {CAPA_COLS}"
                ))
                .bind(org_id)
                .bind(&input.origin)
                .bind(input.clause)
                .bind(input.description.trim())
                .bind(input.course_run_id)
                .bind(input.due_on)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(capa_from_row(&row))
            })
        })
        .await
    }

    async fn update_capa(
        &self,
        ctx: &TenantContext,
        capa_id: Uuid,
        input: &UpdateCapaInput,
    ) -> PortResult<NonConformity> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "UPDATE non_conformities \
                     SET status = COALESCE($3, status), \
                         root_cause = COALESCE($4, root_cause), \
                         root_cause_5_whys = COALESCE($5, root_cause_5_whys), \
                         corrective_action = COALESCE($6, corrective_action), \
                         action_plan_json = COALESCE($7, action_plan_json), \
                         owner_name = COALESCE($8, owner_name), \
                         due_on = COALESCE($9, due_on), \
                         efficacy_check_due_at = COALESCE($10, efficacy_check_due_at), \
                         updated_at = now() \
                     WHERE organization_id = $1 AND id = $2 \
                     RETURNING {CAPA_COLS}"
                ))
                .bind(org_id)
                .bind(capa_id)
                .bind(&input.status)
                .bind(&input.root_cause)
                .bind(&input.root_cause_5_whys)
                .bind(&input.corrective_action)
                .bind(&input.action_plan_json)
                .bind(&input.owner_name)
                .bind(input.due_on)
                .bind(input.efficacy_check_due_at)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(capa_from_row(&row))
            })
        })
        .await
    }

    async fn verify_capa_efficacy(
        &self,
        ctx: &TenantContext,
        capa_id: Uuid,
        efficacy_result: &str,
    ) -> PortResult<NonConformity> {
        let org_id = ctx.organization_id;
        let result = efficacy_result.to_owned();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "UPDATE non_conformities \
                     SET status = 'closed', \
                         efficacy_result = $3, \
                         efficacy_verified_at = now(), \
                         resolved_at = now(), \
                         updated_at = now() \
                     WHERE organization_id = $1 AND id = $2 \
                     RETURNING {CAPA_COLS}"
                ))
                .bind(org_id)
                .bind(capa_id)
                .bind(&result)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(capa_from_row(&row))
            })
        })
        .await
    }

    async fn list_internal_audits(&self, ctx: &TenantContext) -> PortResult<Vec<InternalAudit>> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let rows = sqlx::query(
                    "SELECT id, year, auditor_name, performed_on, findings, status \
                     FROM internal_audits \
                     WHERE organization_id = $1 \
                     ORDER BY year DESC, created_at DESC",
                )
                .bind(org_id)
                .fetch_all(conn)
                .await
                .map_err(db_err)?;
                Ok(rows.iter().map(internal_audit_from_row).collect())
            })
        })
        .await
    }

    async fn create_internal_audit(
        &self,
        ctx: &TenantContext,
        input: &CreateInternalAuditInput,
    ) -> PortResult<InternalAudit> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        let default_findings = serde_json::to_value(default_internal_audit_findings())
            .map_err(|e| PortError::Internal(e.to_string()))?;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "INSERT INTO internal_audits \
                     (organization_id, year, auditor_name, performed_on, findings, status) \
                     VALUES ($1, $2, $3, $4, $5, 'planned') \
                     RETURNING id, year, auditor_name, performed_on, findings, status",
                )
                .bind(org_id)
                .bind(input.year)
                .bind(input.auditor_name.trim())
                .bind(input.performed_on)
                .bind(&default_findings)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(internal_audit_from_row(&row))
            })
        })
        .await
    }

    async fn update_internal_audit(
        &self,
        ctx: &TenantContext,
        audit_id: Uuid,
        input: &UpdateInternalAuditInput,
    ) -> PortResult<InternalAudit> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "UPDATE internal_audits \
                     SET performed_on = COALESCE($3, performed_on), \
                         findings = COALESCE($4, findings), \
                         status = COALESCE($5, status), \
                         updated_at = now() \
                     WHERE organization_id = $1 AND id = $2 \
                     RETURNING id, year, auditor_name, performed_on, findings, status",
                )
                .bind(org_id)
                .bind(audit_id)
                .bind(input.performed_on)
                .bind(&input.findings)
                .bind(&input.status)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(internal_audit_from_row(&row))
            })
        })
        .await
    }

    async fn list_management_reviews(
        &self,
        ctx: &TenantContext,
    ) -> PortResult<Vec<ManagementReview>> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let rows = sqlx::query(
                    "SELECT id, year, held_on, inputs, decisions, approved_by, approved_at, report_key \
                     FROM management_reviews \
                     WHERE organization_id = $1 \
                     ORDER BY year DESC",
                )
                .bind(org_id)
                .fetch_all(conn)
                .await
                .map_err(db_err)?;
                Ok(rows.iter().map(management_review_from_row).collect())
            })
        })
        .await
    }

    async fn upsert_management_review(
        &self,
        ctx: &TenantContext,
        year: i16,
        inputs: &serde_json::Value,
    ) -> PortResult<ManagementReview> {
        let org_id = ctx.organization_id;
        let inputs = inputs.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "INSERT INTO management_reviews (organization_id, year, inputs) \
                     VALUES ($1, $2, $3) \
                     ON CONFLICT (organization_id, year) DO UPDATE \
                     SET inputs = CASE WHEN management_reviews.approved_at IS NULL THEN EXCLUDED.inputs ELSE management_reviews.inputs END, \
                         updated_at = now() \
                     RETURNING id, year, held_on, inputs, decisions, approved_by, approved_at, report_key",
                )
                .bind(org_id)
                .bind(year)
                .bind(&inputs)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(management_review_from_row(&row))
            })
        })
        .await
    }

    async fn update_management_review(
        &self,
        ctx: &TenantContext,
        review_id: Uuid,
        input: &UpdateManagementReviewInput,
    ) -> PortResult<ManagementReview> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "UPDATE management_reviews \
                     SET held_on = COALESCE($3, held_on), \
                         decisions = $4, \
                         updated_at = now() \
                     WHERE organization_id = $1 AND id = $2 AND approved_at IS NULL \
                     RETURNING id, year, held_on, inputs, decisions, approved_by, approved_at, report_key",
                )
                .bind(org_id)
                .bind(review_id)
                .bind(input.held_on)
                .bind(&input.decisions)
                .fetch_optional(conn)
                .await
                .map_err(db_err)?
                .ok_or_else(|| {
                    PortError::Conflict(
                        "La Revisión por la Dirección no existe o ya está aprobada".to_owned(),
                    )
                })?;
                Ok(management_review_from_row(&row))
            })
        })
        .await
    }

    async fn approve_management_review(
        &self,
        ctx: &TenantContext,
        review_id: Uuid,
    ) -> PortResult<ManagementReview> {
        let org_id = ctx.organization_id;
        let user_id = ctx.user_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "UPDATE management_reviews \
                     SET approved_by = $3, approved_at = now(), updated_at = now() \
                     WHERE organization_id = $1 AND id = $2 AND approved_at IS NULL \
                     RETURNING id, year, held_on, inputs, decisions, approved_by, approved_at, report_key",
                )
                .bind(org_id)
                .bind(review_id)
                .bind(user_id)
                .fetch_optional(conn)
                .await
                .map_err(db_err)?
                .ok_or_else(|| {
                    PortError::Conflict(
                        "La Revisión por la Dirección no existe o ya fue aprobada".to_owned(),
                    )
                })?;
                Ok(management_review_from_row(&row))
            })
        })
        .await
    }

    async fn list_audit_rooms(&self, ctx: &TenantContext) -> PortResult<Vec<AuditRoom>> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let rows = sqlx::query(
                    "SELECT id, auditor_label, cycle_year, expires_at, revoked_at, created_at \
                     FROM audit_rooms \
                     WHERE organization_id = $1 \
                     ORDER BY created_at DESC",
                )
                .bind(org_id)
                .fetch_all(conn)
                .await
                .map_err(db_err)?;
                Ok(rows.iter().map(audit_room_from_row).collect())
            })
        })
        .await
    }

    async fn create_audit_room(
        &self,
        ctx: &TenantContext,
        input: &CreateAuditRoomInput,
        token_hash: &str,
        pin_hash: &str,
    ) -> PortResult<AuditRoom> {
        let org_id = ctx.organization_id;
        let user_id = ctx.user_id;
        let label = input.auditor_label.clone();
        let cycle_year = input.cycle_year;
        let days = input.expires_in_days.unwrap_or(14).clamp(1, 90);
        let expires_at = Utc::now() + Duration::days(days);
        let th = token_hash.to_owned();
        let ph = pin_hash.to_owned();

        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "INSERT INTO audit_rooms \
                     (organization_id, token_hash, auditor_label, cycle_year, pin_hash, expires_at, created_by) \
                     VALUES ($1, $2, $3, $4, $5, $6, $7) \
                     RETURNING id, auditor_label, cycle_year, expires_at, revoked_at, created_at",
                )
                .bind(org_id)
                .bind(&th)
                .bind(&label)
                .bind(cycle_year)
                .bind(&ph)
                .bind(expires_at)
                .bind(user_id)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(audit_room_from_row(&row))
            })
        })
        .await
    }

    async fn revoke_audit_room(&self, ctx: &TenantContext, room_id: Uuid) -> PortResult<()> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let res = sqlx::query(
                    "UPDATE audit_rooms SET revoked_at = now() \
                     WHERE organization_id = $1 AND id = $2 AND revoked_at IS NULL",
                )
                .bind(org_id)
                .bind(room_id)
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
}

#[async_trait]
impl CapaExtStore for PgCapaRepository {
    async fn get_capa(&self, ctx: &TenantContext, capa_id: Uuid) -> PortResult<NonConformity> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "SELECT {CAPA_COLS} FROM non_conformities \
                     WHERE organization_id = $1 AND id = $2"
                ))
                .bind(org_id)
                .bind(capa_id)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(capa_from_row(&row))
            })
        })
        .await
    }

    async fn get_internal_audit(
        &self,
        ctx: &TenantContext,
        audit_id: Uuid,
    ) -> PortResult<InternalAudit> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "SELECT id, year, auditor_name, performed_on, findings, status \
                     FROM internal_audits \
                     WHERE organization_id = $1 AND id = $2",
                )
                .bind(org_id)
                .bind(audit_id)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(internal_audit_from_row(&row))
            })
        })
        .await
    }

    async fn get_management_review(
        &self,
        ctx: &TenantContext,
        review_id: Uuid,
    ) -> PortResult<ManagementReview> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "SELECT id, year, held_on, inputs, decisions, approved_by, approved_at, report_key \
                     FROM management_reviews \
                     WHERE organization_id = $1 AND id = $2",
                )
                .bind(org_id)
                .bind(review_id)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(management_review_from_row(&row))
            })
        })
        .await
    }

    async fn aggregate_management_review_inputs(
        &self,
        ctx: &TenantContext,
        year: i16,
    ) -> PortResult<serde_json::Value> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let kpis = compute_kpi_summary_in_tx(conn, org_id, year).await?;

                let run_row = sqlx::query(
                    "SELECT COUNT(*)::bigint AS total_runs, \
                            COUNT(*) FILTER (WHERE status = 'closed')::bigint AS closed_runs \
                     FROM course_runs \
                     WHERE organization_id = $1 AND EXTRACT(YEAR FROM starts_on)::smallint = $2",
                )
                .bind(org_id)
                .bind(year)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;

                let part_row = sqlx::query(
                    "SELECT COUNT(*)::bigint AS total_participants \
                     FROM participants p \
                     JOIN course_runs cr ON cr.id = p.course_run_id \
                     WHERE p.organization_id = $1 AND EXTRACT(YEAR FROM cr.starts_on)::smallint = $2",
                )
                .bind(org_id)
                .bind(year)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;

                let capa_row = sqlx::query(
                    "SELECT COUNT(*) FILTER (WHERE status = 'open')::bigint AS open_cnt, \
                            COUNT(*) FILTER (WHERE status = 'in_progress')::bigint AS prog_cnt, \
                            COUNT(*) FILTER (WHERE status = 'pending_efficacy')::bigint AS pend_cnt, \
                            COUNT(*) FILTER (WHERE status = 'closed')::bigint AS closed_cnt, \
                            COUNT(*) FILTER (WHERE origin = 'complaint')::bigint AS complaints_cnt \
                     FROM non_conformities \
                     WHERE organization_id = $1 AND EXTRACT(YEAR FROM created_at)::smallint = $2",
                )
                .bind(org_id)
                .bind(year)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;

                let rel_row = sqlx::query(
                    "SELECT COUNT(*)::bigint AS total_rel, \
                            COUNT(*) FILTER (WHERE status = 'habilitado')::bigint AS hab_rel \
                     FROM relators WHERE organization_id = $1",
                )
                .bind(org_id)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;

                let ia_row = sqlx::query(
                    "SELECT COUNT(*)::bigint AS total_ia, \
                            COUNT(*) FILTER (WHERE status = 'completed')::bigint AS comp_ia \
                     FROM internal_audits WHERE organization_id = $1 AND year = $2",
                )
                .bind(org_id)
                .bind(year)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;

                let total_rel: i64 = rel_row.get("total_rel");
                let hab_rel: i64 = rel_row.get("hab_rel");
                let rel_compliance_pct = if total_rel > 0 {
                    Some((hab_rel as f64 / total_rel as f64) * 100.0)
                } else {
                    None
                };

                Ok(json!({
                    "year": year,
                    "course_runs": {
                        "total": run_row.get::<i64, _>("total_runs"),
                        "closed": run_row.get::<i64, _>("closed_runs"),
                    },
                    "total_participants": part_row.get::<i64, _>("total_participants"),
                    "kpis": {
                        "participant_satisfaction": kpis.participant_satisfaction,
                        "client_satisfaction": kpis.client_satisfaction,
                        "folder_completeness": kpis.folder_completeness,
                        "complaint_sla": kpis.complaint_sla,
                        "relator_avg_score": kpis.relator_avg_score,
                    },
                    "capa": {
                        "open": capa_row.get::<i64, _>("open_cnt"),
                        "in_progress": capa_row.get::<i64, _>("prog_cnt"),
                        "pending_efficacy": capa_row.get::<i64, _>("pend_cnt"),
                        "closed": capa_row.get::<i64, _>("closed_cnt"),
                        "complaints": capa_row.get::<i64, _>("complaints_cnt"),
                    },
                    "relators": {
                        "total": total_rel,
                        "habilitado": hab_rel,
                        "compliance_pct": rel_compliance_pct,
                    },
                    "internal_audits": {
                        "total": ia_row.get::<i64, _>("total_ia"),
                        "completed": ia_row.get::<i64, _>("comp_ia"),
                    }
                }))
            })
        })
        .await
    }
}
