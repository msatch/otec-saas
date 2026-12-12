//! PostgreSQL adapter for Module 3: Relators, Self-Service Magic Upload & Critical Suppliers.

use async_trait::async_trait;
use chrono::{DateTime, Duration, NaiveDate, Utc};
use sqlx::postgres::PgRow;
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::adapters::postgres::{db_err, with_tenant_tx};
use crate::application::relators::{compute_relator_status, compute_renewal_status, RelatorExtras};
use crate::domain::entities::{
    CreateEvaluationInput, CreateRelatorInput, CreateSupplierInput, Evaluation, Relator,
    RelatorPublicPortalInfo, Supplier, UpdateRelatorInput, UpdateSupplierInput,
};
use crate::domain::tenant::TenantContext;
use crate::ports::{PortResult, RelatorSupplierRepository};

const RELATOR_COLS: &str = "id, rut, full_name, email, whatsapp_phone, specialties, status, \
    cv_key, degrees_key, contract_key, reuf_key, last_evaluated_at";

const SUPPLIER_COLS: &str = "id, rut, name, category, critical, selection_criteria, status, \
    next_evaluation_on, last_evaluated_at, last_score::float8 AS last_score";

const EVAL_COLS: &str = "id, subject_type, subject_id, period_year, \
    survey_avg::float8 AS survey_avg, coordinator_score::float8 AS coordinator_score, \
    form_json, notes, evaluated_by, evaluated_at";

fn relator_from_row(r: &PgRow) -> Relator {
    Relator {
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
    }
}

fn supplier_from_row(r: &PgRow) -> Supplier {
    let next_eval: Option<NaiveDate> = r.get("next_evaluation_on");
    let last_eval: Option<DateTime<Utc>> = r.get("last_evaluated_at");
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
        renewal_status: compute_renewal_status(next_eval, last_eval).to_owned(),
    }
}

fn eval_from_row(r: &PgRow) -> Evaluation {
    Evaluation {
        id: r.get("id"),
        subject_type: r.get("subject_type"),
        subject_id: r.get("subject_id"),
        period_year: r.get("period_year"),
        survey_avg: r.get("survey_avg"),
        coordinator_score: r.get("coordinator_score"),
        form_json: r.get("form_json"),
        notes: r.get("notes"),
        evaluated_by: r.get("evaluated_by"),
        evaluated_at: r.get("evaluated_at"),
    }
}

#[derive(Clone)]
pub struct PgRelatorSupplierRepository {
    pool: PgPool,
}

impl PgRelatorSupplierRepository {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl RelatorSupplierRepository for PgRelatorSupplierRepository {
    async fn list_relators(&self, ctx: &TenantContext) -> PortResult<Vec<Relator>> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let rows = sqlx::query(&format!(
                    "SELECT {RELATOR_COLS} FROM relators \
                     WHERE organization_id = $1 ORDER BY full_name ASC"
                ))
                .bind(org_id)
                .fetch_all(conn)
                .await
                .map_err(db_err)?;
                Ok(rows.iter().map(relator_from_row).collect())
            })
        })
        .await
    }

    async fn get_relator(&self, ctx: &TenantContext, relator_id: Uuid) -> PortResult<Relator> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "SELECT {RELATOR_COLS} FROM relators \
                     WHERE id = $1 AND organization_id = $2"
                ))
                .bind(relator_id)
                .bind(org_id)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(relator_from_row(&row))
            })
        })
        .await
    }

    async fn create_relator(
        &self,
        ctx: &TenantContext,
        input: &CreateRelatorInput,
    ) -> PortResult<Relator> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        let specialties = input.specialties.unwrap_or_default();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "INSERT INTO relators \
                     (organization_id, rut, full_name, email, whatsapp_phone, specialties, status) \
                     VALUES ($1, $2, $3, $4, $5, $6, 'docs_pendientes') \
                     RETURNING {RELATOR_COLS}"
                ))
                .bind(org_id)
                .bind(&input.rut)
                .bind(&input.full_name)
                .bind(&input.email)
                .bind(&input.whatsapp_phone)
                .bind(&specialties)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(relator_from_row(&row))
            })
        })
        .await
    }

    async fn update_relator(
        &self,
        ctx: &TenantContext,
        relator_id: Uuid,
        input: &UpdateRelatorInput,
    ) -> PortResult<Relator> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "UPDATE relators SET \
                        full_name = COALESCE($3, full_name), \
                        email = COALESCE($4, email), \
                        whatsapp_phone = COALESCE($5, whatsapp_phone), \
                        specialties = COALESCE($6, specialties), \
                        cv_key = COALESCE($7, cv_key), \
                        degrees_key = COALESCE($8, degrees_key), \
                        contract_key = COALESCE($9, contract_key), \
                        reuf_key = COALESCE($10, reuf_key), \
                        updated_at = now() \
                     WHERE id = $1 AND organization_id = $2 \
                     RETURNING {RELATOR_COLS}"
                ))
                .bind(relator_id)
                .bind(org_id)
                .bind(&input.full_name)
                .bind(&input.email)
                .bind(&input.whatsapp_phone)
                .bind(&input.specialties)
                .bind(&input.cv_key)
                .bind(&input.degrees_key)
                .bind(&input.contract_key)
                .bind(&input.reuf_key)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;

                let mut relator = relator_from_row(&row);
                let new_status = compute_relator_status(
                    relator.cv_key.as_deref(),
                    relator.degrees_key.as_deref(),
                    relator.contract_key.as_deref(),
                    relator.last_evaluated_at,
                );
                if relator.status != new_status {
                    sqlx::query(
                        "UPDATE relators SET status = $3, updated_at = now() \
                         WHERE id = $1 AND organization_id = $2",
                    )
                    .bind(relator_id)
                    .bind(org_id)
                    .bind(new_status)
                    .execute(conn)
                    .await
                    .map_err(db_err)?;
                    relator.status = new_status.to_owned();
                }
                Ok(relator)
            })
        })
        .await
    }

    async fn list_evaluations(
        &self,
        ctx: &TenantContext,
        subject_type: &str,
        subject_id: Uuid,
    ) -> PortResult<Vec<Evaluation>> {
        let org_id = ctx.organization_id;
        let stype = subject_type.to_owned();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let rows = sqlx::query(&format!(
                    "SELECT {EVAL_COLS} FROM evaluations \
                     WHERE organization_id = $1 AND subject_type = $2 AND subject_id = $3 \
                     ORDER BY evaluated_at DESC"
                ))
                .bind(org_id)
                .bind(&stype)
                .bind(subject_id)
                .fetch_all(conn)
                .await
                .map_err(db_err)?;
                Ok(rows.iter().map(eval_from_row).collect())
            })
        })
        .await
    }

    async fn create_evaluation(
        &self,
        ctx: &TenantContext,
        subject_type: &str,
        subject_id: Uuid,
        input: &CreateEvaluationInput,
    ) -> PortResult<Evaluation> {
        let org_id = ctx.organization_id;
        let actor_id = ctx.user_id;
        let stype = subject_type.to_owned();
        let input = input.clone();
        let form_json = input
            .form_json
            .unwrap_or_else(|| serde_json::json!({}));
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let survey_avg: Option<f64> = if stype == "relator" {
                    sqlx::query_scalar(
                        "SELECT AVG(sr.relator_score)::float8 \
                         FROM survey_responses sr \
                         JOIN course_runs cr ON cr.id = sr.course_run_id \
                         WHERE sr.organization_id = $1 AND cr.relator_id = $2 \
                           AND sr.relator_score IS NOT NULL \
                           AND EXTRACT(YEAR FROM cr.starts_on)::smallint = $3",
                    )
                    .bind(org_id)
                    .bind(subject_id)
                    .bind(input.period_year)
                    .fetch_one(&mut *conn)
                    .await
                    .map_err(db_err)?
                } else {
                    None
                };

                let row = sqlx::query(&format!(
                    "INSERT INTO evaluations \
                     (organization_id, subject_type, subject_id, period_year, survey_avg, \
                      coordinator_score, form_json, notes, evaluated_by) \
                     VALUES ($1, $2, $3, $4, $5::float8::numeric, $6::float8::numeric, $7, $8, $9) \
                     RETURNING {EVAL_COLS}"
                ))
                .bind(org_id)
                .bind(&stype)
                .bind(subject_id)
                .bind(input.period_year)
                .bind(survey_avg)
                .bind(input.coordinator_score)
                .bind(&form_json)
                .bind(&input.notes)
                .bind(actor_id)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;
                let eval = eval_from_row(&row);

                if stype == "relator" {
                    let rel_row = sqlx::query(&format!(
                        "UPDATE relators \
                         SET last_evaluated_at = now(), updated_at = now() \
                         WHERE id = $1 AND organization_id = $2 \
                         RETURNING {RELATOR_COLS}"
                    ))
                    .bind(subject_id)
                    .bind(org_id)
                    .fetch_one(&mut *conn)
                    .await
                    .map_err(db_err)?;
                    let rel = relator_from_row(&rel_row);
                    let new_status = compute_relator_status(
                        rel.cv_key.as_deref(),
                        rel.degrees_key.as_deref(),
                        rel.contract_key.as_deref(),
                        rel.last_evaluated_at,
                    );
                    sqlx::query(
                        "UPDATE relators SET status = $3, updated_at = now() \
                         WHERE id = $1 AND organization_id = $2",
                    )
                    .bind(subject_id)
                    .bind(org_id)
                    .bind(new_status)
                    .execute(conn)
                    .await
                    .map_err(db_err)?;
                } else if stype == "supplier" {
                    let next_eval = (Utc::now() + Duration::days(365)).date_naive();
                    sqlx::query(
                        "UPDATE suppliers \
                         SET last_evaluated_at = now(), \
                             last_score = $3::float8::numeric, \
                             next_evaluation_on = $4, \
                             status = 'approved', \
                             updated_at = now() \
                         WHERE id = $1 AND organization_id = $2",
                    )
                    .bind(subject_id)
                    .bind(org_id)
                    .bind(input.coordinator_score)
                    .bind(next_eval)
                    .execute(conn)
                    .await
                    .map_err(db_err)?;
                }

                Ok(eval)
            })
        })
        .await
    }

    async fn list_suppliers(&self, ctx: &TenantContext) -> PortResult<Vec<Supplier>> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let rows = sqlx::query(&format!(
                    "SELECT {SUPPLIER_COLS} FROM suppliers \
                     WHERE organization_id = $1 ORDER BY name ASC"
                ))
                .bind(org_id)
                .fetch_all(conn)
                .await
                .map_err(db_err)?;
                Ok(rows.iter().map(supplier_from_row).collect())
            })
        })
        .await
    }

    async fn create_supplier(
        &self,
        ctx: &TenantContext,
        input: &CreateSupplierInput,
    ) -> PortResult<Supplier> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "INSERT INTO suppliers \
                     (organization_id, rut, name, category, critical, selection_criteria, next_evaluation_on) \
                     VALUES ($1, $2, $3, $4, $5, $6, $7) \
                     RETURNING {SUPPLIER_COLS}"
                ))
                .bind(org_id)
                .bind(&input.rut)
                .bind(&input.name)
                .bind(&input.category)
                .bind(input.critical)
                .bind(&input.selection_criteria)
                .bind(input.next_evaluation_on)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(supplier_from_row(&row))
            })
        })
        .await
    }

    async fn update_supplier(
        &self,
        ctx: &TenantContext,
        supplier_id: Uuid,
        input: &UpdateSupplierInput,
    ) -> PortResult<Supplier> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "UPDATE suppliers SET \
                        name = COALESCE($3, name), \
                        category = COALESCE($4, category), \
                        critical = COALESCE($5, critical), \
                        selection_criteria = COALESCE($6, selection_criteria), \
                        next_evaluation_on = COALESCE($7, next_evaluation_on), \
                        updated_at = now() \
                     WHERE id = $1 AND organization_id = $2 \
                     RETURNING {SUPPLIER_COLS}"
                ))
                .bind(supplier_id)
                .bind(org_id)
                .bind(&input.name)
                .bind(&input.category)
                .bind(input.critical)
                .bind(&input.selection_criteria)
                .bind(input.next_evaluation_on)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(supplier_from_row(&row))
            })
        })
        .await
    }
}

#[async_trait]
impl RelatorExtras for PgRelatorSupplierRepository {
    async fn computed_survey_avg(
        &self,
        ctx: &TenantContext,
        relator_id: Uuid,
        year: i32,
    ) -> PortResult<Option<f64>> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let avg: Option<f64> = sqlx::query_scalar(
                    "SELECT AVG(sr.relator_score)::float8 \
                     FROM survey_responses sr \
                     JOIN course_runs cr ON cr.id = sr.course_run_id \
                     WHERE sr.organization_id = $1 AND cr.relator_id = $2 \
                       AND sr.relator_score IS NOT NULL \
                       AND EXTRACT(YEAR FROM cr.starts_on)::int = $3",
                )
                .bind(org_id)
                .bind(relator_id)
                .bind(year)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(avg)
            })
        })
        .await
    }

    async fn get_public_relator_portal(
        &self,
        organization_id: Uuid,
        relator_id: Uuid,
    ) -> PortResult<RelatorPublicPortalInfo> {
        let mut tx = self.pool.begin().await.map_err(db_err)?;
        sqlx::query("SELECT set_config('app.current_organization_id', $1, true)")
            .bind(organization_id.to_string())
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;

        let row = sqlx::query(
            "SELECT COALESCE(o.brand_name, o.legal_name) AS otec_name, \
                    r.full_name, r.rut, r.email, r.whatsapp_phone, r.specialties, \
                    r.cv_key, r.degrees_key, r.contract_key, r.reuf_key \
             FROM relators r \
             JOIN organizations o ON o.id = r.organization_id \
             WHERE r.organization_id = $1 AND r.id = $2",
        )
        .bind(organization_id)
        .bind(relator_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(db_err)?;
        tx.commit().await.map_err(db_err)?;

        let cv_key: Option<String> = row.get("cv_key");
        let degrees_key: Option<String> = row.get("degrees_key");
        let contract_key: Option<String> = row.get("contract_key");
        let reuf_key: Option<String> = row.get("reuf_key");

        Ok(RelatorPublicPortalInfo {
            otec_name: row.get("otec_name"),
            full_name: row.get("full_name"),
            rut: row.get("rut"),
            email: row.get("email"),
            whatsapp_phone: row.get("whatsapp_phone"),
            specialties: row.get("specialties"),
            has_cv: cv_key.is_some(),
            has_degrees: degrees_key.is_some(),
            has_contract: contract_key.is_some(),
            has_reuf: reuf_key.is_some(),
        })
    }

    async fn complete_public_relator_upload(
        &self,
        organization_id: Uuid,
        relator_id: Uuid,
        input: &UpdateRelatorInput,
    ) -> PortResult<Relator> {
        let mut tx = self.pool.begin().await.map_err(db_err)?;
        sqlx::query("SELECT set_config('app.current_organization_id', $1, true)")
            .bind(organization_id.to_string())
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;

        let row = sqlx::query(&format!(
            "UPDATE relators SET \
                full_name = COALESCE($3, full_name), \
                email = COALESCE($4, email), \
                whatsapp_phone = COALESCE($5, whatsapp_phone), \
                specialties = COALESCE($6, specialties), \
                cv_key = COALESCE($7, cv_key), \
                degrees_key = COALESCE($8, degrees_key), \
                contract_key = COALESCE($9, contract_key), \
                reuf_key = COALESCE($10, reuf_key), \
                updated_at = now() \
             WHERE id = $1 AND organization_id = $2 \
             RETURNING {RELATOR_COLS}"
        ))
        .bind(relator_id)
        .bind(organization_id)
        .bind(&input.full_name)
        .bind(&input.email)
        .bind(&input.whatsapp_phone)
        .bind(&input.specialties)
        .bind(&input.cv_key)
        .bind(&input.degrees_key)
        .bind(&input.contract_key)
        .bind(&input.reuf_key)
        .fetch_one(&mut *tx)
        .await
        .map_err(db_err)?;

        let mut relator = relator_from_row(&row);
        let new_status = compute_relator_status(
            relator.cv_key.as_deref(),
            relator.degrees_key.as_deref(),
            relator.contract_key.as_deref(),
            relator.last_evaluated_at,
        );
        if relator.status != new_status {
            sqlx::query(
                "UPDATE relators SET status = $3, updated_at = now() \
                 WHERE id = $1 AND organization_id = $2",
            )
            .bind(relator_id)
            .bind(organization_id)
            .bind(new_status)
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;
            relator.status = new_status.to_owned();
        }
        tx.commit().await.map_err(db_err)?;
        Ok(relator)
    }
}
