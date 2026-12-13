pub mod audit_room;
pub mod auth;
pub mod billing;
pub mod capa;
pub mod consultant;
pub mod control;
pub mod courses;
pub mod mp;
pub mod relators;
pub mod self_assessment;
pub mod sgc;
pub mod surveys;
pub mod team;

use std::sync::Arc;

use axum::extract::State;
use axum::http::{header, HeaderName, HeaderValue, Method, StatusCode};
use axum::middleware::from_fn;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::request_id::{MakeRequestUuid, PropagateRequestIdLayer, SetRequestIdLayer};
use tower_http::trace::TraceLayer;

use super::error::{inject_request_id, ApiError};
use super::middleware::Tenant;
use crate::app::AppState;
use crate::domain::nch2728::CLAUSES;

type Shared = State<Arc<AppState>>;

async fn health(State(s): Shared) -> (StatusCode, Json<Value>) {
    let report = s.health.check().await;
    let status = if report.status == "ok" {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };
    (status, Json(json!(report)))
}

async fn clauses() -> Json<Value> {
    Json(json!({ "norm": "NCh 2728:2015", "clauses": CLAUSES }))
}

async fn organizations(State(s): Shared, Tenant(ctx): Tenant) -> Result<Json<Value>, ApiError> {
    Ok(Json(json!({ "data": s.organizations.list(&ctx).await? })))
}

#[derive(Deserialize)]
struct PresignRequest {
    module: Option<String>,
    entity_id: Option<String>,
    filename: String,
    content_type: Option<String>,
    operation: Option<String>,
}

async fn presign(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(req): Json<PresignRequest>,
) -> Result<Json<Value>, ApiError> {
    let out = s
        .evidence
        .presign(
            &ctx,
            req.module.as_deref(),
            req.entity_id.as_deref(),
            &req.filename,
            req.content_type.as_deref(),
            req.operation.as_deref(),
        )
        .await?;
    Ok(Json(json!({ "data": out })))
}

async fn not_found() -> ApiError {
    ApiError::NotFound
}

fn cors(origins: &[String]) -> CorsLayer {
    let allowed: Vec<HeaderValue> = origins.iter().filter_map(|o| o.parse().ok()).collect();
    CorsLayer::new()
        .allow_origin(AllowOrigin::list(allowed))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
        ])
        .allow_headers([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            HeaderName::from_static("x-organization-id"),
            HeaderName::from_static("idempotency-key"),
            HeaderName::from_static("x-requested-with"),
        ])
        .allow_credentials(true)
}

pub fn router(state: Arc<AppState>) -> Router {
    let request_id = HeaderName::from_static("x-request-id");
    let cors = cors(&state.config.cors_allowed_origins);
    Router::new()
        .route("/api/health", get(health))
        .route("/api/v1/nch2728/clauses", get(clauses))
        .route("/api/v1/organizations", get(organizations))
        .route("/api/v1/evidence/presign", post(presign))
        .merge(auth::router())
        .merge(sgc::router())
        .merge(courses::router())
        .merge(relators::router())
        .merge(surveys::router())
        .merge(capa::router())
        .merge(audit_room::router())
        .merge(billing::router())
        .merge(mp::router())
        .merge(control::router())
        .merge(consultant::router())
        .merge(self_assessment::router())
        .merge(team::router())
        .fallback(not_found)
        .with_state(state)
        .layer(from_fn(inject_request_id))
        .layer(TraceLayer::new_for_http())
        .layer(cors)
        .layer(PropagateRequestIdLayer::new(request_id.clone()))
        .layer(SetRequestIdLayer::new(request_id, MakeRequestUuid))
}
