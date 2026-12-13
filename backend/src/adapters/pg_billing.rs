//! PostgreSQL adapter for Phase 6 Billing & Plan Gating (RLS-protected).

use async_trait::async_trait;
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::adapters::postgres::{db_err, with_tenant_tx};
use crate::domain::entities::{
    BillingEventRecord, BillingInvoiceDetails, RecordBillingMutation, SubscriptionRecord,
    UpdateBillingInvoiceInput,
};
use crate::domain::tenant::TenantContext;
use crate::ports::{BillingRepository, PortResult};

#[derive(Clone)]
pub struct PgBillingRepository {
    pool: PgPool,
}

impl PgBillingRepository {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl BillingRepository for PgBillingRepository {
    async fn get_subscription_record(&self, ctx: &TenantContext) -> PortResult<SubscriptionRecord> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "SELECT id, plan, platform.access(id) AS plan_status, billing_provider, \
                            billing_rut, billing_legal_name, billing_giro, billing_address,billing_municipality,billing_city,billing_email, \
                            trial_starts_at, trial_ends_at, current_period_start, current_period_end \
                     FROM organizations WHERE id = $1",
                )
                .bind(org_id)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;

                Ok(SubscriptionRecord {
                    organization_id: row.get("id"),
                    plan: row.get("plan"),
                    plan_status: row.get("plan_status"),
                    billing_provider: row.get("billing_provider"),
                    billing_rut: row.get("billing_rut"),
                    billing_legal_name: row.get("billing_legal_name"),
                    billing_giro: row.get("billing_giro"),
                    billing_address: row.get("billing_address"),
                    billing_municipality: row.get("billing_municipality"),
                    billing_city: row.get("billing_city"),
                    billing_email: row.get("billing_email"),
                    trial_starts_at: row.get("trial_starts_at"),
                    trial_ends_at: row.get("trial_ends_at"),
                    current_period_start: row.get("current_period_start"),
                    current_period_end: row.get("current_period_end"),
                })
            })
        })
        .await
    }

    async fn count_course_runs_for_plan(
        &self,
        ctx: &TenantContext,
        plan: &str,
        year: i16,
    ) -> PortResult<i64> {
        let org_id = ctx.organization_id;
        let is_trial = plan == "trial";
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = if is_trial {
                    sqlx::query(
                        "SELECT COUNT(*)::bigint AS cnt \
                         FROM course_runs WHERE organization_id = $1",
                    )
                    .bind(org_id)
                    .fetch_one(conn)
                    .await
                    .map_err(db_err)?
                } else {
                    sqlx::query(
                        "SELECT COUNT(*)::bigint AS cnt \
                         FROM course_runs \
                         WHERE organization_id = $1 \
                           AND EXTRACT(YEAR FROM starts_on)::smallint = $2",
                    )
                    .bind(org_id)
                    .bind(year)
                    .fetch_one(conn)
                    .await
                    .map_err(db_err)?
                };
                Ok(row.get("cnt"))
            })
        })
        .await
    }

    async fn count_users(&self, ctx: &TenantContext) -> PortResult<i64> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "SELECT COUNT(*)::bigint AS cnt \
                     FROM memberships \
                     WHERE organization_id = $1 AND role <> 'consultant'",
                )
                .bind(org_id)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(row.get("cnt"))
            })
        })
        .await
    }

    async fn list_recent_events(
        &self,
        ctx: &TenantContext,
        limit: i64,
    ) -> PortResult<Vec<BillingEventRecord>> {
        let org_id = ctx.organization_id;
        let clamped = limit.clamp(1, 50);
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let rows = sqlx::query(
                    "SELECT id, provider, event_type, plan, \
                            amount_uf::float8 AS amount_uf, amount_clp, status, received_at \
                     FROM billing_events \
                     WHERE organization_id = $1 \
                     ORDER BY received_at DESC \
                     LIMIT $2",
                )
                .bind(org_id)
                .bind(clamped)
                .fetch_all(conn)
                .await
                .map_err(db_err)?;

                Ok(rows
                    .iter()
                    .map(|r| BillingEventRecord {
                        id: r.get("id"),
                        provider: r.get("provider"),
                        event_type: r.get("event_type"),
                        plan: r.get("plan"),
                        amount_uf: r.get("amount_uf"),
                        amount_clp: r.get("amount_clp"),
                        status: r.get("status"),
                        received_at: r.get("received_at"),
                    })
                    .collect())
            })
        })
        .await
    }

    async fn apply_webhook_event(&self, mutation: &RecordBillingMutation) -> PortResult<bool> {
        let org_id = mutation.organization_id;
        let mut tx = self.pool.begin().await.map_err(db_err)?;
        sqlx::query("SELECT set_config('app.current_organization_id', $1, true)")
            .bind(org_id.to_string())
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;

        let inserted: Option<Uuid> = sqlx::query_scalar(
            "INSERT INTO billing_events \
             (organization_id, provider, external_event_id, event_type, plan, \
              amount_uf, amount_clp, status, payload_json) \
             VALUES ($1, $2, $3, $4, $5, $6::float8::numeric, $7, $8, $9) \
             ON CONFLICT (provider, external_event_id) DO NOTHING \
             RETURNING id",
        )
        .bind(org_id)
        .bind(&mutation.provider)
        .bind(&mutation.external_event_id)
        .bind(&mutation.event_type)
        .bind(&mutation.plan)
        .bind(mutation.amount_uf)
        .bind(mutation.amount_clp)
        .bind(&mutation.event_status)
        .bind(&mutation.payload_json)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db_err)?;

        if inserted.is_none() {
            tx.commit().await.map_err(db_err)?;
            return Ok(false);
        }

        if let Some(ref next_status) = mutation.new_plan_status {
            if mutation.only_if_active {
                sqlx::query(
                    "UPDATE organizations \
                     SET plan_status = $2, updated_at = now() \
                     WHERE id = $1 AND plan_status = 'active'",
                )
                .bind(org_id)
                .bind(next_status)
                .execute(&mut *tx)
                .await
                .map_err(db_err)?;
            } else {
                sqlx::query(
                    "UPDATE organizations \
                     SET plan = COALESCE($2, plan), \
                         plan_status = $3, \
                         billing_provider = COALESCE($4, billing_provider), \
                         provider_customer_id = COALESCE($5, provider_customer_id), \
                         provider_subscription_id = COALESCE($6, provider_subscription_id), \
                         current_period_start = COALESCE($7, current_period_start), \
                         current_period_end = COALESCE($8, current_period_end), \
                         updated_at = now() \
                     WHERE id = $1",
                )
                .bind(org_id)
                .bind(&mutation.new_plan)
                .bind(next_status)
                .bind(&mutation.provider)
                .bind(&mutation.customer_id)
                .bind(&mutation.subscription_id)
                .bind(mutation.period_start)
                .bind(mutation.period_end)
                .execute(&mut *tx)
                .await
                .map_err(db_err)?;
            }
        }

        tx.commit().await.map_err(db_err)?;
        Ok(true)
    }

    async fn update_billing_invoice_details(
        &self,
        ctx: &TenantContext,
        input: &UpdateBillingInvoiceInput,
    ) -> PortResult<BillingInvoiceDetails> {
        let org_id = ctx.organization_id;
        let rut = input.billing_rut.clone();
        let legal_name = input.billing_legal_name.clone();
        let giro = input.billing_giro.clone();
        let address = input.billing_address.clone();
        let city = input.billing_city.clone();
        let municipality = input.billing_municipality.clone();
        let email = input.billing_email.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "UPDATE organizations \
                     SET billing_rut = $2, \
                         billing_legal_name = $3, \
                         billing_giro = $4, \
                         billing_email = $5,billing_address=$6,billing_municipality=$7,billing_city=$8, \
                         updated_at = now() \
                     WHERE id = $1 \
                     RETURNING billing_rut, billing_legal_name, billing_giro, billing_address,billing_municipality,billing_city,billing_email",
                )
                .bind(org_id)
                .bind(&rut)
                .bind(&legal_name)
                .bind(giro.as_deref())
                .bind(&email).bind(address).bind(municipality).bind(city)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;

                Ok(BillingInvoiceDetails {
                    billing_rut: row.get("billing_rut"),
                    billing_legal_name: row.get("billing_legal_name"),
                    billing_giro: row.get("billing_giro"),
                    billing_address: row.get("billing_address"),
                    billing_municipality: row.get("billing_municipality"),
                    billing_city: row.get("billing_city"),
                    billing_email: row.get("billing_email"),
                })
            })
        })
        .await
    }
}
