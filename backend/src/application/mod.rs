//! Application services: orchestration over ports (`Arc<dyn Port>` injection).

pub mod audit_room;
pub mod capa;
pub mod courses;
pub mod relators;
pub mod sgc;
pub mod surveys;

use std::sync::Arc;
use std::time::Duration;

use chrono::Datelike;
use serde::Serialize;
use sqlx::PgPool;

use crate::domain::audit::AuditEvent;
use crate::domain::entities::{Course, NewCourse, Organization};
use crate::domain::nch2728::{readiness_from_clauses, ReadinessScore};
use crate::domain::tenant::TenantContext;
use crate::ports::{
    AuditEventStore, CourseRepository, EvidenceStorage, OrganizationRepository, PortError,
    PortResult, ReadinessCache,
};

#[derive(Debug, Serialize)]
pub struct HealthReport {
    pub status: &'static str,
    pub environment: String,
    pub config: &'static str,
    pub database: &'static str,
}

pub struct HealthService {
    pool: PgPool,
    environment: String,
}

impl HealthService {
    pub fn new(pool: PgPool, environment: String) -> Self {
        Self { pool, environment }
    }

    /// Config is loaded at cold start (reaching here means it is valid); DB is pinged.
    pub async fn check(&self) -> HealthReport {
        let db_ok = tokio::time::timeout(
            Duration::from_secs(3),
            sqlx::query("SELECT 1").execute(&self.pool),
        )
        .await
        .is_ok_and(|r| r.is_ok());
        HealthReport {
            status: if db_ok { "ok" } else { "degraded" },
            environment: self.environment.clone(),
            config: "ok",
            database: if db_ok { "up" } else { "down" },
        }
    }
}

pub struct AuditTrailService {
    store: Arc<dyn AuditEventStore>,
}

impl AuditTrailService {
    pub fn new(store: Arc<dyn AuditEventStore>) -> Self {
        Self { store }
    }

    pub async fn record(&self, event: AuditEvent) -> PortResult<()> {
        self.store.append(&event).await
    }

    pub async fn recent(&self, ctx: &TenantContext, limit: i32) -> PortResult<Vec<AuditEvent>> {
        self.store.list_recent(ctx.organization_id, limit).await
    }
}

pub struct EvidenceService {
    storage: Arc<dyn EvidenceStorage>,
}

#[derive(Debug, Serialize)]
pub struct PresignedUpload {
    pub key: String,
    pub url: String,
    pub expires_in_seconds: u64,
}

const PRESIGN_TTL: Duration = Duration::from_secs(300);

/// Keeps only `[A-Za-z0-9._-]`, never starting with a dot.
pub fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_start_matches('.');
    if trimmed.is_empty() {
        "archivo".to_owned()
    } else {
        trimmed.chars().take(100).collect()
    }
}

impl EvidenceService {
    pub fn new(storage: Arc<dyn EvidenceStorage>) -> Self {
        Self { storage }
    }

    pub async fn presign_upload(
        &self,
        ctx: &TenantContext,
        filename: &str,
        content_type: &str,
    ) -> PortResult<PresignedUpload> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        if content_type.is_empty() || content_type.len() > 100 {
            return Err(PortError::Validation("content_type".to_owned()));
        }
        let key = format!(
            "orgs/{}/evidence/{}-{}",
            ctx.organization_id,
            ulid::Ulid::new(),
            sanitize_filename(filename)
        );
        let url = self
            .storage
            .presign_put(ctx.organization_id, &key, content_type, PRESIGN_TTL)
            .await?;
        Ok(PresignedUpload {
            key,
            url,
            expires_in_seconds: PRESIGN_TTL.as_secs(),
        })
    }

    pub async fn presign_download(&self, ctx: &TenantContext, key: &str) -> PortResult<String> {
        self.storage
            .presign_get(ctx.organization_id, key, PRESIGN_TTL)
            .await
    }
}

/// Stub: serves cached score or an all-zero baseline until clause evaluators land.
pub struct ReadinessService {
    cache: Arc<dyn ReadinessCache>,
}

impl ReadinessService {
    pub fn new(cache: Arc<dyn ReadinessCache>) -> Self {
        Self { cache }
    }

    pub async fn current(&self, ctx: &TenantContext) -> PortResult<ReadinessScore> {
        let year = chrono::Utc::now().year();
        match self.cache.get(ctx.organization_id, year).await? {
            Some(score) => Ok(score),
            None => Ok(readiness_from_clauses(&[])),
        }
    }
}

pub struct OrganizationService {
    repo: Arc<dyn OrganizationRepository>,
}

impl OrganizationService {
    pub fn new(repo: Arc<dyn OrganizationRepository>) -> Self {
        Self { repo }
    }

    pub async fn list(&self, ctx: &TenantContext) -> PortResult<Vec<Organization>> {
        self.repo.list_accessible(ctx).await
    }
}

pub struct CourseService {
    repo: Arc<dyn CourseRepository>,
    audit: Arc<AuditTrailService>,
}

impl CourseService {
    pub fn new(repo: Arc<dyn CourseRepository>, audit: Arc<AuditTrailService>) -> Self {
        Self { repo, audit }
    }

    pub async fn list(&self, ctx: &TenantContext) -> PortResult<Vec<Course>> {
        self.repo.list(ctx).await
    }

    pub async fn create(&self, ctx: &TenantContext, new: NewCourse) -> PortResult<Course> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        let name = new.name.trim().to_owned();
        if name.is_empty() || name.len() > 200 {
            return Err(PortError::Validation("name".to_owned()));
        }
        if !new.duration_hours.is_finite() || new.duration_hours <= 0.0 {
            return Err(PortError::Validation("duration_hours".to_owned()));
        }
        let course = self.repo.create(ctx, &NewCourse { name, ..new }).await?;
        self.audit
            .record(AuditEvent::new(
                ctx.organization_id,
                8,
                "course.created",
                Some(ctx.user_id),
                "course",
                &course.id.to_string(),
                serde_json::json!({ "name": course.name }),
            ))
            .await?;
        Ok(course)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_filenames() {
        assert_eq!(sanitize_filename("../../etc/passwd"), "_.._etc_passwd");
        assert_eq!(sanitize_filename("..."), "archivo");
        assert_eq!(sanitize_filename("Informe Final.pdf"), "Informe_Final.pdf");
    }
}
