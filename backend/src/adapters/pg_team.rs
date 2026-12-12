//! PostgreSQL adapter for per-OTEC team memberships, email invites, and ownership transfer (RLS).

use async_trait::async_trait;
use sqlx::postgres::PgRow;
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::adapters::postgres::{db_err, with_tenant_tx};
use crate::domain::entities::TeamMember;
use crate::domain::tenant::TenantContext;
use crate::ports::{PortError, PortResult, TeamRepository};

fn member_from_row(r: &PgRow) -> TeamMember {
    TeamMember {
        id: r.get("id"),
        organization_id: r.get("organization_id"),
        user_id: r.get("user_id"),
        email: r.get("email"),
        full_name: r.get("full_name"),
        avatar_url: r.get("avatar_url"),
        role: r.get("role"),
        is_pending: r.get("is_pending"),
        created_at: r.get("created_at"),
    }
}

#[derive(Clone)]
pub struct PgTeamRepository {
    pool: PgPool,
}

impl PgTeamRepository {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl TeamRepository for PgTeamRepository {
    async fn list_members(&self, ctx: &TenantContext) -> PortResult<Vec<TeamMember>> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let rows = sqlx::query(
                    "SELECT m.id, m.organization_id, m.user_id, m.email, \
                            u.full_name, u.avatar_url, m.role, \
                            (u.id IS NULL OR u.idp_subject LIKE 'invite:%') AS is_pending, \
                            m.created_at \
                     FROM memberships m \
                     LEFT JOIN users u ON u.id = m.user_id \
                     WHERE m.organization_id = $1 \
                     ORDER BY CASE m.role \
                                WHEN 'owner' THEN 0 \
                                WHEN 'admin' THEN 1 \
                                WHEN 'quality_coordinator' THEN 2 \
                                ELSE 3 \
                              END, m.created_at ASC",
                )
                .bind(org_id)
                .fetch_all(conn)
                .await
                .map_err(db_err)?;

                Ok(rows.iter().map(member_from_row).collect())
            })
        })
        .await
    }

    async fn invite_member(
        &self,
        ctx: &TenantContext,
        email: &str,
        role: &str,
    ) -> PortResult<TeamMember> {
        let row = sqlx::query(
            "SELECT id, organization_id, user_id, email, full_name, avatar_url, \
                    role, is_pending, created_at \
             FROM app_invite_org_member($1, $2, $3, $4)",
        )
        .bind(ctx.organization_id)
        .bind(ctx.user_id)
        .bind(email)
        .bind(role)
        .fetch_one(&self.pool)
        .await
        .map_err(db_err)?;

        Ok(member_from_row(&row))
    }

    async fn update_member_role(
        &self,
        ctx: &TenantContext,
        membership_id: Uuid,
        role: &str,
    ) -> PortResult<TeamMember> {
        let org_id = ctx.organization_id;
        let next_role = role.to_owned();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let updated = sqlx::query(
                    "UPDATE memberships \
                     SET role = $3, updated_at = now() \
                     WHERE id = $1 AND organization_id = $2 \
                     RETURNING id",
                )
                .bind(membership_id)
                .bind(org_id)
                .bind(&next_role)
                .fetch_optional(&mut *conn)
                .await
                .map_err(db_err)?;

                if updated.is_none() {
                    return Err(PortError::NotFound);
                }

                let row = sqlx::query(
                    "SELECT m.id, m.organization_id, m.user_id, m.email, \
                            u.full_name, u.avatar_url, m.role, \
                            (u.id IS NULL OR u.idp_subject LIKE 'invite:%') AS is_pending, \
                            m.created_at \
                     FROM memberships m \
                     LEFT JOIN users u ON u.id = m.user_id \
                     WHERE m.id = $1 AND m.organization_id = $2",
                )
                .bind(membership_id)
                .bind(org_id)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;

                Ok(member_from_row(&row))
            })
        })
        .await
    }

    async fn remove_member(&self, ctx: &TenantContext, membership_id: Uuid) -> PortResult<()> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let res = sqlx::query(
                    "DELETE FROM memberships \
                     WHERE id = $1 AND organization_id = $2",
                )
                .bind(membership_id)
                .bind(org_id)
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

    async fn transfer_ownership(
        &self,
        ctx: &TenantContext,
        target_membership_id: Uuid,
    ) -> PortResult<()> {
        sqlx::query("SELECT app_transfer_organization_ownership($1, $2, $3)")
            .bind(ctx.organization_id)
            .bind(ctx.user_id)
            .bind(target_membership_id)
            .fetch_one(&self.pool)
            .await
            .map_err(db_err)?;
        Ok(())
    }
}
