use std::sync::Arc;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use chrono::Datelike;
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::app::AppState;
use crate::domain::entities::{
    CreateCapaInput, CreateInternalAuditInput, ListQuery, UpdateCapaInput,
    UpdateInternalAuditInput, UpdateManagementReviewInput, VerifyEfficacyInput,
};
use crate::http::error::ApiError;
use crate::http::middleware::Tenant;

type Shared = State<Arc<AppState>>;

#[derive(Debug, Deserialize)]
struct GenerateReviewBody {
    year: Option<i16>,
}

async fn list_capas(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Query(q): Query<ListQuery>,
) -> Result<Json<Value>, ApiError> {
    let items = s.capa.list_capas(&ctx, &q).await?;
    Ok(Json(json!({ "data": items })))
}

async fn create_capa(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<CreateCapaInput>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let created = s.capa.create_capa(&ctx, input).await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": created }))))
}

async fn update_capa(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
    Json(input): Json<UpdateCapaInput>,
) -> Result<Json<Value>, ApiError> {
    let updated = s.capa.update_capa(&ctx, id, input).await?;
    Ok(Json(json!({ "data": updated })))
}

async fn verify_capa_efficacy(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
    Json(input): Json<VerifyEfficacyInput>,
) -> Result<Json<Value>, ApiError> {
    let closed = s
        .capa
        .verify_capa_efficacy(&ctx, id, input.efficacy_result)
        .await?;
    Ok(Json(json!({ "data": closed })))
}

async fn list_internal_audits(
    State(s): Shared,
    Tenant(ctx): Tenant,
) -> Result<Json<Value>, ApiError> {
    let items = s.capa.list_internal_audits(&ctx).await?;
    Ok(Json(json!({ "data": items })))
}

async fn create_internal_audit(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<CreateInternalAuditInput>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let created = s.capa.create_internal_audit(&ctx, input).await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": created }))))
}

async fn update_internal_audit(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
    Json(input): Json<UpdateInternalAuditInput>,
) -> Result<Json<Value>, ApiError> {
    let updated = s.capa.update_internal_audit(&ctx, id, input).await?;
    Ok(Json(json!({ "data": updated })))
}

async fn promote_finding_to_capa(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path((audit_id, finding_id)): Path<(Uuid, String)>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let capa = s
        .capa
        .promote_finding_to_capa(&ctx, audit_id, &finding_id)
        .await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": capa }))))
}

async fn list_management_reviews(
    State(s): Shared,
    Tenant(ctx): Tenant,
) -> Result<Json<Value>, ApiError> {
    let items = s.capa.list_management_reviews(&ctx).await?;
    Ok(Json(json!({ "data": items })))
}

async fn generate_management_review(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(body): Json<GenerateReviewBody>,
) -> Result<Json<Value>, ApiError> {
    let year = body
        .year
        .unwrap_or_else(|| chrono::Utc::now().year() as i16);
    let review = s.capa.generate_management_review(&ctx, year).await?;
    Ok(Json(json!({ "data": review })))
}

async fn update_management_review(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
    Json(input): Json<UpdateManagementReviewInput>,
) -> Result<Json<Value>, ApiError> {
    let updated = s.capa.update_management_review(&ctx, id, input).await?;
    Ok(Json(json!({ "data": updated })))
}

async fn approve_management_review(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let approved = s.capa.approve_management_review(&ctx, id).await?;
    Ok(Json(json!({ "data": approved })))
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/capa", get(list_capas).post(create_capa))
        .route("/api/v1/capa/{id}", put(update_capa))
        .route(
            "/api/v1/capa/{id}/verify-efficacy",
            post(verify_capa_efficacy),
        )
        .route(
            "/api/v1/internal-audits",
            get(list_internal_audits).post(create_internal_audit),
        )
        .route("/api/v1/internal-audits/{id}", put(update_internal_audit))
        .route(
            "/api/v1/internal-audits/{id}/findings/{finding_id}/promote-capa",
            post(promote_finding_to_capa),
        )
        .route("/api/v1/management-reviews", get(list_management_reviews))
        .route(
            "/api/v1/management-reviews/generate",
            post(generate_management_review),
        )
        .route(
            "/api/v1/management-reviews/{id}",
            put(update_management_review),
        )
        .route(
            "/api/v1/management-reviews/{id}/approve",
            post(approve_management_review),
        )
}
