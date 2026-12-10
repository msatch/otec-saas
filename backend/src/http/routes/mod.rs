use std::sync::Arc;

use axum::extract::{Path, State};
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
use crate::domain::entities::NewCourse;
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

async fn list_courses(State(s): Shared, Tenant(ctx): Tenant) -> Result<Json<Value>, ApiError> {
    Ok(Json(json!({ "data": s.courses.list(&ctx).await? })))
}

async fn create_course(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(new): Json<NewCourse>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let course = s.courses.create(&ctx, new).await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": course }))))
}

#[derive(Deserialize)]
struct PresignRequest {
    filename: String,
    content_type: String,
}

async fn presign(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(req): Json<PresignRequest>,
) -> Result<Json<Value>, ApiError> {
    let out = s
        .evidence
        .presign_upload(&ctx, &req.filename, &req.content_type)
        .await?;
    Ok(Json(json!({ "data": out })))
}

async fn audit_room(State(s): Shared, Tenant(ctx): Tenant) -> Result<Json<Value>, ApiError> {
    let events = s.audit.recent(&ctx, 50).await?;
    let readiness = s.readiness.current(&ctx).await?;
    Ok(Json(
        json!({ "data": { "events": events, "readiness": readiness } }),
    ))
}

/// Authenticated module route not built yet.
async fn stub_private(_t: Tenant) -> ApiError {
    ApiError::NotImplemented
}

async fn not_found() -> ApiError {
    ApiError::NotFound
}

async fn stub_public_param(Path(_p): Path<String>) -> ApiError {
    ApiError::NotImplemented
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
        ])
}

pub fn router(state: Arc<AppState>) -> Router {
    let request_id = HeaderName::from_static("x-request-id");
    let cors = cors(&state.config.cors_allowed_origins);
    Router::new()
        .route("/api/health", get(health))
        .route("/api/v1/nch2728/clauses", get(clauses))
        .route("/api/v1/organizations", get(organizations))
        .route("/api/v1/courses", get(list_courses).post(create_course))
        .route("/api/v1/course-runs", get(stub_private).post(stub_private))
        .route("/api/v1/relators", get(stub_private).post(stub_private))
        .route("/api/v1/suppliers", get(stub_private).post(stub_private))
        .route(
            "/api/v1/sgc/documents",
            get(stub_private).post(stub_private),
        )
        .route("/api/v1/surveys", get(stub_private).post(stub_private))
        .route("/api/v1/capa", get(stub_private).post(stub_private))
        .route("/api/v1/audit-room", get(audit_room))
        .route("/api/v1/evidence/presign", post(presign))
        .route(
            "/api/public/relator-upload/{token}",
            get(stub_public_param).post(stub_public_param),
        )
        .route(
            "/api/public/surveys/{token}",
            get(stub_public_param).post(stub_public_param),
        )
        .route("/api/public/complaints/{org_slug}", post(stub_public_param))
        .route("/api/public/audit-room/{token}", get(stub_public_param))
        .route("/api/public/verify/{diploma_code}", get(stub_public_param))
        .fallback(not_found)
        .with_state(state)
        .layer(from_fn(inject_request_id))
        .layer(TraceLayer::new_for_http())
        .layer(cors)
        .layer(PropagateRequestIdLayer::new(request_id.clone()))
        .layer(SetRequestIdLayer::new(request_id, MakeRequestUuid))
}
