//! Composition root: wires adapters into application services.

use std::sync::Arc;

use crate::adapters::dynamodb::DynamoStore;
use crate::adapters::google_oidc::HttpGoogleJwksProvider;
use crate::adapters::pg_audit_room::PgAuditRoomRepository;
use crate::adapters::pg_auth::PgAuthRepository;
use crate::adapters::pg_billing::PgBillingRepository;
use crate::adapters::pg_capa::PgCapaRepository;
use crate::adapters::pg_consultant::PgConsultantRepository;
use crate::adapters::pg_courses::PgCourseOpsRepository;
use crate::adapters::pg_relators::PgRelatorSupplierRepository;
use crate::adapters::pg_reminders::PgReminderRepository;
use crate::adapters::pg_self_assessment::PgSelfAssessmentRepository;
use crate::adapters::pg_sgc::PgSgcRepository;
use crate::adapters::pg_surveys::PgSurveyRepository;
use crate::adapters::pg_team::PgTeamRepository;
use crate::adapters::postgres::{connect_lazy, PgRepository};
use crate::adapters::s3::S3Evidence;
use crate::application::audit_room::AuditRoomService;
use crate::application::auth::{AuthConfig, AuthService};
use crate::application::billing::{BillingConfig, BillingService};
use crate::application::capa::CapaService;
use crate::application::consultant::ConsultantService;
use crate::application::courses::CourseOpsService;
use crate::application::relators::RelatorSupplierService;
use crate::application::reminders::ReminderService;
use crate::application::self_assessment::SelfAssessmentService;
use crate::application::sgc::SgcService;
use crate::application::surveys::SurveyKpiService;
use crate::application::team::TeamService;
use crate::application::{AuditTrailService, EvidenceService, HealthService, OrganizationService};
use crate::config::AppConfig;

pub struct AppState {
    pub ses: aws_sdk_sesv2::Client,
    pub pool: sqlx::PgPool,
    pub control: Option<sqlx::PgPool>,
    pub config: AppConfig,
    pub health: HealthService,
    pub auth: Arc<AuthService>,
    pub audit: Arc<AuditTrailService>,
    pub evidence: EvidenceService,
    pub organizations: OrganizationService,
    pub sgc: Arc<SgcService>,
    pub courses: Arc<CourseOpsService>,
    pub relators: Arc<RelatorSupplierService>,
    pub surveys: Arc<SurveyKpiService>,
    pub capa: Arc<CapaService>,
    pub audit_room: Arc<AuditRoomService>,
    pub billing: Arc<BillingService>,
    pub consultant: Arc<ConsultantService>,
    pub self_assessment: Arc<SelfAssessmentService>,
    pub reminders: Arc<ReminderService>,
    pub team: Arc<TeamService>,
}

pub(crate) fn database_pools(config: &AppConfig) -> (sqlx::PgPool, Option<sqlx::PgPool>) {
    let control = (!config.platform_password.is_empty()).then(|| {
        let mut cfg = config.clone();
        cfg.db_username = "otec_platform".into();
        cfg.db_password = config.platform_password.clone();
        connect_lazy(&cfg)
    });
    (connect_lazy(config), control)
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
    let (pool, control) = database_pools(&config);
    let pg = Arc::new(PgRepository::new(pool.clone()));
    let pg_sgc = Arc::new(PgSgcRepository::new(pool.clone()));
    let pg_courses = Arc::new(PgCourseOpsRepository::new(pool.clone()));
    let pg_relators = Arc::new(PgRelatorSupplierRepository::new(pool.clone()));
    let pg_surveys = Arc::new(PgSurveyRepository::new(pool.clone()));
    let pg_capa = Arc::new(PgCapaRepository::new(pool.clone()));
    let pg_audit_room = Arc::new(PgAuditRoomRepository::new(pool.clone()));
    let pg_billing = Arc::new(PgBillingRepository::new(pool.clone()));
    let pg_team = Arc::new(PgTeamRepository::new(pool.clone()));
    let pg_consultant = Arc::new(PgConsultantRepository::new(pool.clone()));
    let pg_self_assessment = Arc::new(PgSelfAssessmentRepository::new(pool.clone()));
    let pg_reminders = Arc::new(PgReminderRepository::new(pool.clone()));
    let pg_auth = Arc::new(PgAuthRepository::new(pool.clone()));
    let google_jwks = Arc::new(HttpGoogleJwksProvider::new());
    let audit = Arc::new(AuditTrailService::new(dynamo.clone()));
    let auth = Arc::new(AuthService::new(
        pg_auth,
        google_jwks,
        dynamo.clone(),
        dynamo.clone(),
        dynamo.clone(),
        audit.clone(),
        AuthConfig::from(&config),
    ));

    let billing = Arc::new(BillingService::new(
        pg_billing.clone(),
        dynamo.clone(),
        dynamo.clone(),
        BillingConfig::from(&config),
    ));
    let team = Arc::new(TeamService::new(pg_team, pg_billing, audit.clone()));
    let consultant = Arc::new(ConsultantService::new(pg_consultant));
    let self_assessment = Arc::new(SelfAssessmentService::new(
        pg_self_assessment,
        dynamo.clone(),
        dynamo.clone(),
    ));
    let reminders = Arc::new(ReminderService::new(
        pg_reminders,
        dynamo.clone(),
        dynamo.clone(),
    ));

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
        billing.clone(),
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
        dynamo,
        billing.clone(),
    ));

    Arc::new(AppState {
        ses: aws_sdk_sesv2::Client::from_conf(
            aws_sdk_sesv2::config::Builder::from(&aws)
                .retry_config(aws_config::retry::RetryConfig::disabled())
                .build(),
        ),
        pool: pool.clone(),
        control,
        health: HealthService::new(pool, config.environment.clone()),
        auth,
        evidence: EvidenceService::new(s3),
        organizations: OrganizationService::new(pg),
        audit,
        sgc,
        courses,
        relators,
        surveys,
        capa,
        audit_room,
        billing,
        consultant,
        self_assessment,
        reminders,
        team,
        config,
    })
}
