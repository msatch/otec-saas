use std::future::Future;
use std::pin::Pin;
use std::time::Duration;

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions, PgSslMode};
use sqlx::{PgConnection, PgPool, Row};
use uuid::Uuid;

use crate::config::AppConfig;
use crate::domain::entities::{Course, NewCourse, Organization};
use crate::domain::nch2728::Modality;
use crate::domain::tenant::{Role, TenantContext};
use crate::ports::{CourseRepository, OrganizationRepository, PortError, PortResult};

pub type TxFuture<'c, T> = Pin<Box<dyn Future<Output = PortResult<T>> + Send + 'c>>;

/// Lazy pool: the Lambda starts even if the DB is momentarily unreachable.
pub fn connect_lazy(cfg: &AppConfig) -> PgPool {
    let ssl = if cfg.environment == "local" {
        PgSslMode::Prefer
    } else {
        PgSslMode::Require
    };
    let opts = PgConnectOptions::new()
        .host(&cfg.db_host)
        .port(cfg.db_port)
        .database(&cfg.db_name)
        .username(&cfg.db_username)
        .password(&cfg.db_password)
        .ssl_mode(ssl);
    PgPoolOptions::new()
        .max_connections(5)
        .acquire_timeout(Duration::from_secs(5))
        .connect_lazy_with(opts)
}

pub fn db_err(e: sqlx::Error) -> PortError {
    match &e {
        sqlx::Error::RowNotFound => PortError::NotFound,
        sqlx::Error::Database(d) if d.is_unique_violation() => {
            PortError::Conflict("duplicate record".to_owned())
        }
        sqlx::Error::Database(d) if d.is_check_violation() || d.is_foreign_key_violation() => {
            PortError::Validation("constraint violation".to_owned())
        }
        sqlx::Error::PoolTimedOut | sqlx::Error::Io(_) | sqlx::Error::PoolClosed => {
            PortError::Unavailable(e.to_string())
        }
        _ => PortError::Internal(e.to_string()),
    }
}

/// Runs `f` inside a transaction with the RLS session variables set via
/// `set_config(..., is_local = true)` (equivalent to `SET LOCAL`, but bindable).
pub async fn with_tenant_tx<T, F>(pool: &PgPool, ctx: &TenantContext, f: F) -> PortResult<T>
where
    T: Send,
    F: for<'c> FnOnce(&'c mut PgConnection) -> TxFuture<'c, T> + Send,
{
    let mut tx = pool.begin().await.map_err(db_err)?;
    sqlx::query(
        "SELECT set_config('app.current_organization_id', $1, true), \
                set_config('app.current_user_id', $2, true)",
    )
    .bind(ctx.organization_id.to_string())
    .bind(ctx.user_id.to_string())
    .execute(&mut *tx)
    .await
    .map_err(db_err)?;
    let out = f(&mut tx).await?;
    tx.commit().await.map_err(db_err)?;
    Ok(out)
}

#[derive(Clone)]
pub struct PgRepository {
    pool: PgPool,
}

impl PgRepository {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl OrganizationRepository for PgRepository {
    async fn list_accessible(&self, ctx: &TenantContext) -> PortResult<Vec<Organization>> {
        let user_id = ctx.user_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let rows = sqlx::query(
                    "SELECT o.id, o.slug, o.legal_name, o.brand_name, o.rut, o.sence_code, \
                            m.role, o.plan, platform.access(o.id) AS plan_status \
                     FROM organizations o \
                     JOIN memberships m ON m.organization_id = o.id \
                     WHERE m.user_id = $1 \
                     ORDER BY o.legal_name",
                )
                .bind(user_id)
                .fetch_all(conn)
                .await
                .map_err(db_err)?;
                Ok(rows
                    .iter()
                    .map(|r| Organization {
                        id: r.get("id"),
                        slug: r.get("slug"),
                        legal_name: r.get("legal_name"),
                        brand_name: r.get("brand_name"),
                        rut: r.get("rut"),
                        sence_code: r.get("sence_code"),
                        role: r.get("role"),
                        plan: r.get("plan"),
                        plan_status: r.get("plan_status"),
                    })
                    .collect())
            })
        })
        .await
    }

    async fn resolve_membership(
        &self,
        user_id: Uuid,
        organization_id: Uuid,
    ) -> PortResult<Option<Role>> {
        let mut tx = self.pool.begin().await.map_err(db_err)?;
        sqlx::query("SELECT set_config('app.current_user_id', $1, true)")
            .bind(user_id.to_string())
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;
        let row =
            sqlx::query("SELECT role FROM memberships WHERE user_id = $1 AND organization_id = $2")
                .bind(user_id)
                .bind(organization_id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(db_err)?;
        tx.commit().await.map_err(db_err)?;

        let Some(row) = row else {
            return Ok(None);
        };
        let role_str: String = row.get("role");
        let role = Role::parse(&role_str)
            .ok_or_else(|| PortError::Internal("unknown membership role in database".to_owned()))?;
        Ok(Some(role))
    }
}

fn course_from_row(r: &sqlx::postgres::PgRow) -> PortResult<Course> {
    let modality: String = r.get("modality");
    Ok(Course {
        id: r.get::<Uuid, _>("id"),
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
        created_at: r.get::<DateTime<Utc>, _>("created_at"),
    })
}

const COURSE_COLS: &str = "id, organization_id, name, sence_code, modality, \
    duration_hours::float8 AS duration_hours, syllabus_key, objectives, \
    evaluation_method, active, created_at";

#[async_trait]
impl CourseRepository for PgRepository {
    async fn list(&self, ctx: &TenantContext) -> PortResult<Vec<Course>> {
        let org = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let rows = sqlx::query(&format!(
                    "SELECT {COURSE_COLS} FROM courses WHERE organization_id = $1 ORDER BY created_at DESC"
                ))
                .bind(org)
                .fetch_all(conn)
                .await
                .map_err(db_err)?;
                rows.iter().map(course_from_row).collect()
            })
        })
        .await
    }

    async fn create(&self, ctx: &TenantContext, new: &NewCourse) -> PortResult<Course> {
        let org = ctx.organization_id;
        let new = new.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "INSERT INTO courses \
                     (organization_id, name, sence_code, modality, duration_hours, syllabus_key, objectives, evaluation_method) \
                     VALUES ($1, $2, $3, $4, $5::float8::numeric, $6, $7, $8) RETURNING {COURSE_COLS}"
                ))
                .bind(org)
                .bind(&new.name)
                .bind(&new.sence_code)
                .bind(new.modality.as_str())
                .bind(new.duration_hours)
                .bind(&new.syllabus_key)
                .bind(&new.objectives)
                .bind(&new.evaluation_method)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                course_from_row(&row)
            })
        })
        .await
    }
}
