//! Composition root: wires adapters into application services.

use std::sync::Arc;

use crate::adapters::dynamodb::DynamoStore;
use crate::adapters::postgres::{connect_lazy, PgRepository};
use crate::adapters::s3::S3Evidence;
use crate::application::{
    AuditTrailService, CourseService, EvidenceService, HealthService, OrganizationService,
    ReadinessService,
};
use crate::config::AppConfig;

pub struct AppState {
    pub config: AppConfig,
    pub health: HealthService,
    pub audit: Arc<AuditTrailService>,
    pub evidence: EvidenceService,
    pub readiness: ReadinessService,
    pub organizations: OrganizationService,
    pub courses: CourseService,
}

pub async fn build_state(config: AppConfig) -> Arc<AppState> {
    let aws = aws_config::load_defaults(aws_config::BehaviorVersion::latest()).await;
    let dynamo = Arc::new(DynamoStore::new(
        aws_sdk_dynamodb::Client::new(&aws),
        config.dynamodb_table_name.clone(),
    ));
    let s3 = Arc::new(S3Evidence::new(
        aws_sdk_s3::Client::new(&aws),
        config.evidence_bucket.clone(),
    ));
    let pool = connect_lazy(&config);
    let pg = Arc::new(PgRepository::new(pool.clone()));
    let audit = Arc::new(AuditTrailService::new(dynamo.clone()));

    Arc::new(AppState {
        health: HealthService::new(pool, config.environment.clone()),
        evidence: EvidenceService::new(s3),
        readiness: ReadinessService::new(dynamo),
        organizations: OrganizationService::new(pg.clone()),
        courses: CourseService::new(pg, audit.clone()),
        audit,
        config,
    })
}
