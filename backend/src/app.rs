//! Composition root: wires adapters into application services.

use std::sync::Arc;

use crate::adapters::dynamodb::DynamoStore;
use crate::adapters::pg_audit_room::PgAuditRoomRepository;
use crate::adapters::pg_capa::PgCapaRepository;
use crate::adapters::pg_courses::PgCourseOpsRepository;
use crate::adapters::pg_relators::PgRelatorSupplierRepository;
use crate::adapters::pg_sgc::PgSgcRepository;
use crate::adapters::pg_surveys::PgSurveyRepository;
use crate::adapters::postgres::{connect_lazy, PgRepository};
use crate::adapters::s3::S3Evidence;
use crate::application::audit_room::AuditRoomService;
use crate::application::capa::CapaService;
use crate::application::courses::CourseOpsService;
use crate::application::relators::RelatorSupplierService;
use crate::application::sgc::SgcService;
use crate::application::surveys::SurveyKpiService;
use crate::application::{
    AuditTrailService, EvidenceService, HealthService, OrganizationService, ReadinessService,
};
use crate::config::AppConfig;

pub struct AppState {
    pub config: AppConfig,
    pub health: HealthService,
    pub audit: Arc<AuditTrailService>,
    pub evidence: EvidenceService,
    pub readiness: ReadinessService,
    pub organizations: OrganizationService,
    pub sgc: Arc<SgcService>,
    pub courses: Arc<CourseOpsService>,
    pub relators: Arc<RelatorSupplierService>,
    pub surveys: Arc<SurveyKpiService>,
    pub capa: Arc<CapaService>,
    pub audit_room: Arc<AuditRoomService>,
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
    let pg_sgc = Arc::new(PgSgcRepository::new(pool.clone()));
    let pg_courses = Arc::new(PgCourseOpsRepository::new(pool.clone()));
    let pg_relators = Arc::new(PgRelatorSupplierRepository::new(pool.clone()));
    let pg_surveys = Arc::new(PgSurveyRepository::new(pool.clone()));
    let pg_capa = Arc::new(PgCapaRepository::new(pool.clone()));
    let pg_audit_room = Arc::new(PgAuditRoomRepository::new(pool.clone()));
    let audit = Arc::new(AuditTrailService::new(dynamo.clone()));

    let sgc = Arc::new(SgcService::new(
        pg_sgc.clone(),
        audit.clone(),
        dynamo.clone(),
    ));
    let courses = Arc::new(CourseOpsService::new(
        pg.clone(),
        pg_courses.clone(),
        pg_courses,
        pg_sgc,
        pg_relators.clone(),
        dynamo.clone(),
        s3.clone(),
        audit.clone(),
        dynamo.clone(),
    ));
    let relators = Arc::new(RelatorSupplierService::new(
        pg_relators.clone(),
        pg_relators,
        dynamo.clone(),
        s3.clone(),
        audit.clone(),
        dynamo.clone(),
    ));
    let surveys = Arc::new(SurveyKpiService::new(
        pg_surveys.clone(),
        pg_surveys,
        dynamo.clone(),
        dynamo.clone(),
        dynamo.clone(),
        dynamo.clone(),
    ));
    let capa = Arc::new(CapaService::new(
        pg_capa.clone(),
        pg_capa.clone(),
        dynamo.clone(),
        dynamo.clone(),
    ));
    let audit_room = Arc::new(AuditRoomService::new(
        pg_capa,
        pg_audit_room,
        dynamo.clone(),
        dynamo.clone(),
        dynamo.clone(),
        dynamo.clone(),
    ));

    Arc::new(AppState {
        health: HealthService::new(pool, config.environment.clone()),
        evidence: EvidenceService::new(s3),
        readiness: ReadinessService::new(dynamo),
        organizations: OrganizationService::new(pg),
        audit,
        sgc,
        courses,
        relators,
        surveys,
        capa,
        audit_room,
        config,
    })
}
