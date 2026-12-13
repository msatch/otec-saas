//! PostgreSQL adapter for Phase 6 Consultant Multi-OTEC Portfolio (strict membership + per-org RLS).

use async_trait::async_trait;
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::adapters::pg_audit_room::load_readiness_input_in_tx;
use crate::adapters::postgres::db_err;
use crate::domain::entities::ConsultantLinkedOrg;
use crate::domain::readiness::ReadinessInput;
use crate::ports::{ConsultantRepository, PortError, PortResult};

#[derive(Clone)]
pub struct PgConsultantRepository {
    pool: PgPool,
}

impl PgConsultantRepository {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl ConsultantRepository for PgConsultantRepository {
    async fn list_consultant_linked_orgs(
        &self,
        user_id: Uuid,
    ) -> PortResult<Vec<ConsultantLinkedOrg>> {
        let mut tx = self.pool.begin().await.map_err(db_err)?;
        sqlx::query("SELECT set_config('app.current_user_id', $1, true)")
            .bind(user_id.to_string())
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;

        let rows = sqlx::query(
            "SELECT o.id AS organization_id, o.slug, o.legal_name, o.brand_name, o.rut, \
                    o.plan, platform.access(o.id) AS plan_status, o.certifying_body, o.next_audit_date \
             FROM organizations o \
             JOIN memberships m ON m.organization_id = o.id \
             WHERE m.user_id = $1 AND m.role = 'consultant' \
             ORDER BY o.legal_name ASC",
        )
        .bind(user_id)
        .fetch_all(&mut *tx)
        .await
        .map_err(db_err)?;

        tx.commit().await.map_err(db_err)?;

        Ok(rows
            .iter()
            .map(|r| ConsultantLinkedOrg {
                organization_id: r.get("organization_id"),
                slug: r.get("slug"),
                legal_name: r.get("legal_name"),
                brand_name: r.get("brand_name"),
                rut: r.get("rut"),
                plan: r.get("plan"),
                plan_status: r.get("plan_status"),
                certifying_body: r.get("certifying_body"),
                next_audit_date: r.get("next_audit_date"),
            })
            .collect())
    }

    async fn load_org_readiness_for_consultant(
        &self,
        user_id: Uuid,
        organization_id: Uuid,
        year: i16,
    ) -> PortResult<ReadinessInput> {
        let mut tx = self.pool.begin().await.map_err(db_err)?;
        sqlx::query(
            "SELECT set_config('app.current_organization_id', $1, true), \
                    set_config('app.current_user_id', $2, true)",
        )
        .bind(organization_id.to_string())
        .bind(user_id.to_string())
        .execute(&mut *tx)
        .await
        .map_err(db_err)?;

        // Defense in depth: re-verify explicit consultant membership inside the isolated tx.
        let linked: Option<Uuid> = sqlx::query_scalar(
            "SELECT organization_id FROM memberships \
             WHERE user_id = $1 AND organization_id = $2 AND role = 'consultant'",
        )
        .bind(user_id)
        .bind(organization_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db_err)?;

        if linked.is_none() {
            return Err(PortError::Forbidden);
        }

        let input = load_readiness_input_in_tx(&mut tx, organization_id, year).await?;
        tx.commit().await.map_err(db_err)?;
        Ok(input)
    }
}
