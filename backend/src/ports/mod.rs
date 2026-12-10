//! Ports: async traits implemented by `adapters` and consumed by `application`.

use std::time::Duration;

use async_trait::async_trait;
use uuid::Uuid;

use crate::domain::audit::AuditEvent;
use crate::domain::entities::{Course, NewCourse, Organization, TokenRecord};
use crate::domain::nch2728::ReadinessScore;
use crate::domain::tenant::TenantContext;

/// Infrastructure-agnostic error. Details are logged, never returned to clients.
#[derive(Debug, thiserror::Error)]
pub enum PortError {
    #[error("not found")]
    NotFound,
    #[error("conflict: {0}")]
    Conflict(String),
    #[error("validation: {0}")]
    Validation(String),
    #[error("forbidden")]
    Forbidden,
    #[error("dependency unavailable: {0}")]
    Unavailable(String),
    #[error("internal: {0}")]
    Internal(String),
}

pub type PortResult<T> = Result<T, PortError>;

/// Write-once chronological evidence log (DynamoDB).
#[async_trait]
pub trait AuditEventStore: Send + Sync {
    /// Fails with `Conflict` if the event already exists (immutability).
    async fn append(&self, event: &AuditEvent) -> PortResult<()>;
    /// Newest first.
    async fn list_recent(&self, organization_id: Uuid, limit: i32) -> PortResult<Vec<AuditEvent>>;
    /// Newest first, for one NCh 2728 clause.
    async fn list_by_clause(
        &self,
        organization_id: Uuid,
        clause_ref: u8,
        limit: i32,
    ) -> PortResult<Vec<AuditEvent>>;
}

/// Zero-login tokens, stored by SHA-256 hash only.
#[async_trait]
pub trait TokenStore: Send + Sync {
    async fn put(&self, token_hash: &str, record: &TokenRecord) -> PortResult<()>;
    /// Returns `None` if missing or expired.
    async fn get(&self, token_hash: &str) -> PortResult<Option<TokenRecord>>;
}

#[async_trait]
pub trait EvidenceStorage: Send + Sync {
    async fn presign_put(
        &self,
        organization_id: Uuid,
        key: &str,
        content_type: &str,
        ttl: Duration,
    ) -> PortResult<String>;
    async fn presign_get(
        &self,
        organization_id: Uuid,
        key: &str,
        ttl: Duration,
    ) -> PortResult<String>;
}

#[async_trait]
pub trait ReadinessCache: Send + Sync {
    async fn get(&self, organization_id: Uuid, year: i32) -> PortResult<Option<ReadinessScore>>;
    async fn put(
        &self,
        organization_id: Uuid,
        year: i32,
        score: &ReadinessScore,
    ) -> PortResult<()>;
}

#[async_trait]
pub trait OrganizationRepository: Send + Sync {
    /// Organizations visible to the caller under RLS (consultants may see several).
    async fn list_accessible(&self, ctx: &TenantContext) -> PortResult<Vec<Organization>>;
}

#[async_trait]
pub trait CourseRepository: Send + Sync {
    async fn list(&self, ctx: &TenantContext) -> PortResult<Vec<Course>>;
    async fn create(&self, ctx: &TenantContext, new: &NewCourse) -> PortResult<Course>;
}
