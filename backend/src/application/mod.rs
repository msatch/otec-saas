//! Application services: orchestration over ports (`Arc<dyn Port>` injection).

pub mod audit_room;
pub mod billing;
pub mod capa;
pub mod consultant;
pub mod courses;
pub mod relators;
pub mod reminders;
pub mod self_assessment;
pub mod sgc;
pub mod surveys;

use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

use crate::domain::audit::AuditEvent;
use crate::domain::entities::Organization;
use crate::domain::tenant::{Role, TenantContext};
use crate::ports::{
    AuditEventStore, EvidenceStorage, OrganizationRepository, PortError, PortResult,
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

const ALLOWED_MODULES: [&str; 10] = [
    "branding",
    "sgc",
    "courses",
    "course-runs",
    "relators",
    "suppliers",
    "surveys",
    "audits",
    "improvement",
    "evidence",
];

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

fn validate_module(module: &str) -> PortResult<&str> {
    let trimmed = module.trim();
    if ALLOWED_MODULES.contains(&trimmed) {
        Ok(trimmed)
    } else {
        Err(PortError::Validation(format!(
            "módulo de evidencia no permitido: {trimmed}"
        )))
    }
}

fn validate_entity_id(entity_id: &str) -> PortResult<&str> {
    let trimmed = entity_id.trim();
    let valid = !trimmed.is_empty()
        && trimmed.len() <= 64
        && trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'));
    if valid {
        Ok(trimmed)
    } else {
        Err(PortError::Validation("entity_id inválido".to_owned()))
    }
}

impl EvidenceService {
    pub fn new(storage: Arc<dyn EvidenceStorage>) -> Self {
        Self { storage }
    }

    pub async fn presign(
        &self,
        ctx: &TenantContext,
        module: Option<&str>,
        entity_id: Option<&str>,
        filename: &str,
        content_type: Option<&str>,
        operation: Option<&str>,
    ) -> PortResult<PresignedUpload> {
        let op = operation.map(str::trim).unwrap_or("put");
        if !matches!(op, "put" | "get") {
            return Err(PortError::Validation(
                "operation debe ser 'put' o 'get'".to_owned(),
            ));
        }

        if op == "get" {
            let trimmed = filename.trim();
            let key = if trimmed.starts_with("orgs/") {
                trimmed.to_owned()
            } else {
                let m = validate_module(module.unwrap_or("evidence"))?;
                let eid = validate_entity_id(entity_id.unwrap_or("general"))?;
                let safe_file = sanitize_filename(trimmed);
                format!("orgs/{}/{m}/{eid}/{safe_file}", ctx.organization_id)
            };
            let url = self
                .storage
                .presign_get(ctx.organization_id, &key, PRESIGN_TTL)
                .await?;
            return Ok(PresignedUpload {
                key,
                url,
                expires_in_seconds: PRESIGN_TTL.as_secs(),
            });
        }

        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        let ct = content_type.map(str::trim).unwrap_or("");
        if ct.is_empty() || ct.len() > 100 {
            return Err(PortError::Validation("content_type".to_owned()));
        }
        let m = validate_module(module.unwrap_or("evidence"))?;
        let eid = match entity_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(id) => validate_entity_id(id)?.to_owned(),
            None => ulid::Ulid::new().to_string(),
        };
        let safe_file = sanitize_filename(filename);
        let key = format!("orgs/{}/{m}/{eid}/{safe_file}", ctx.organization_id);
        let url = self
            .storage
            .presign_put(ctx.organization_id, &key, ct, PRESIGN_TTL)
            .await?;
        Ok(PresignedUpload {
            key,
            url,
            expires_in_seconds: PRESIGN_TTL.as_secs(),
        })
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

    pub async fn resolve_membership(
        &self,
        user_id: Uuid,
        organization_id: Uuid,
    ) -> PortResult<Option<Role>> {
        self.repo.resolve_membership(user_id, organization_id).await
    }
}

#[cfg(test)]
mod tests {
    use async_trait::async_trait;

    use super::*;

    struct FakeStorage;
    #[async_trait]
    impl EvidenceStorage for FakeStorage {
        async fn presign_put(
            &self,
            org_id: Uuid,
            key: &str,
            _ct: &str,
            _ttl: Duration,
        ) -> PortResult<String> {
            crate::adapters::s3::validate_key(org_id, key)?;
            Ok(format!("https://s3.local/put/{key}"))
        }

        async fn presign_get(
            &self,
            org_id: Uuid,
            key: &str,
            _ttl: Duration,
        ) -> PortResult<String> {
            crate::adapters::s3::validate_key(org_id, key)?;
            Ok(format!("https://s3.local/get/{key}"))
        }
    }

    #[test]
    fn sanitizes_filenames() {
        assert_eq!(sanitize_filename("../../etc/passwd"), "_.._etc_passwd");
        assert_eq!(sanitize_filename("..."), "archivo");
        assert_eq!(sanitize_filename("Informe Final.pdf"), "Informe_Final.pdf");
    }

    #[tokio::test]
    async fn presign_supports_module_entity_put_and_get_with_path_safety() {
        let svc = EvidenceService::new(Arc::new(FakeStorage));
        let org_id = Uuid::new_v4();
        let entity_id = Uuid::new_v4().to_string();
        let owner_ctx = TenantContext {
            organization_id: org_id,
            user_id: Uuid::new_v4(),
            role: Role::Owner,
        };
        let consultant_ctx = TenantContext {
            organization_id: org_id,
            user_id: Uuid::new_v4(),
            role: Role::Consultant,
        };

        let put = svc
            .presign(
                &owner_ctx,
                Some("course-runs"),
                Some(&entity_id),
                "asistencia-lce.pdf",
                Some("application/pdf"),
                Some("put"),
            )
            .await
            .unwrap();
        assert_eq!(
            put.key,
            format!("orgs/{org_id}/course-runs/{entity_id}/asistencia-lce.pdf")
        );

        // Consultant cannot PUT, but CAN GET
        assert!(matches!(
            svc.presign(
                &consultant_ctx,
                Some("course-runs"),
                Some(&entity_id),
                "asistencia-lce.pdf",
                Some("application/pdf"),
                Some("put"),
            )
            .await
            .unwrap_err(),
            PortError::Forbidden
        ));
        let get = svc
            .presign(
                &consultant_ctx,
                Some("course-runs"),
                Some(&entity_id),
                &put.key,
                None,
                Some("get"),
            )
            .await
            .unwrap();
        assert!(get.url.contains("/get/orgs/"));

        // Traversal in entity_id or unknown module rejected
        assert!(matches!(
            svc.presign(
                &owner_ctx,
                Some("course-runs"),
                Some("../other"),
                "a.pdf",
                Some("application/pdf"),
                Some("put"),
            )
            .await
            .unwrap_err(),
            PortError::Validation(_)
        ));
        assert!(matches!(
            svc.presign(
                &owner_ctx,
                Some("secrets"),
                Some(&entity_id),
                "a.pdf",
                Some("application/pdf"),
                Some("put"),
            )
            .await
            .unwrap_err(),
            PortError::Validation(_)
        ));
    }
}
