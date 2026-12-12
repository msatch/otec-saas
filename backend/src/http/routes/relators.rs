//! HTTP routes for Module 3: Relator Competency Hub, Magic Upload & Critical Suppliers.

use std::sync::Arc;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::app::AppState;
use crate::domain::entities::{
    CreateEvaluationInput, CreateRelatorInput, CreateSupplierInput, ListMeta, UpdateRelatorInput,
    UpdateSupplierInput,
};
use crate::http::error::ApiError;
use crate::http::middleware::Tenant;

type Shared = State<Arc<AppState>>;

#[derive(Debug, Deserialize)]
struct PublicPresignRequest {
    doc_type: String,
    filename: String,
    content_type: String,
}

async fn list_relators(State(s): Shared, Tenant(ctx): Tenant) -> Result<Json<Value>, ApiError> {
    let items = s.relators.list_relators(&ctx).await?;
    let total = items.len() as i64;
    Ok(Json(json!({
        "data": items,
        "meta": ListMeta { total, limit: total.max(50), offset: 0 }
    })))
}

async fn create_relator(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<CreateRelatorInput>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let relator = s.relators.create_relator(&ctx, input).await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": relator }))))
}

async fn get_relator(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let detail = s.relators.get_relator_detail(&ctx, id).await?;
    Ok(Json(json!({ "data": detail })))
}

async fn update_relator(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
    Json(input): Json<UpdateRelatorInput>,
) -> Result<Json<Value>, ApiError> {
    let relator = s.relators.update_relator(&ctx, id, input).await?;
    Ok(Json(json!({ "data": relator })))
}

async fn create_upload_link(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let link = s.relators.create_upload_link(&ctx, id).await?;
    Ok(Json(json!({ "data": link })))
}

async fn list_relator_evaluations(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let res = s.relators.list_relator_evaluations(&ctx, id).await?;
    Ok(Json(json!({ "data": res })))
}

async fn create_relator_evaluation(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
    Json(input): Json<CreateEvaluationInput>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let eval = s
        .relators
        .create_relator_evaluation(&ctx, id, input)
        .await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": eval }))))
}

async fn list_suppliers(State(s): Shared, Tenant(ctx): Tenant) -> Result<Json<Value>, ApiError> {
    let items = s.relators.list_suppliers(&ctx).await?;
    let total = items.len() as i64;
    Ok(Json(json!({
        "data": items,
        "meta": ListMeta { total, limit: total.max(50), offset: 0 }
    })))
}

async fn create_supplier(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<CreateSupplierInput>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let supplier = s.relators.create_supplier(&ctx, input).await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": supplier }))))
}

async fn update_supplier(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
    Json(input): Json<UpdateSupplierInput>,
) -> Result<Json<Value>, ApiError> {
    let supplier = s.relators.update_supplier(&ctx, id, input).await?;
    Ok(Json(json!({ "data": supplier })))
}

async fn list_supplier_evaluations(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let items = s.relators.list_supplier_evaluations(&ctx, id).await?;
    let total = items.len() as i64;
    Ok(Json(json!({
        "data": items,
        "meta": ListMeta { total, limit: total.max(50), offset: 0 }
    })))
}

async fn create_supplier_evaluation(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
    Json(input): Json<CreateEvaluationInput>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let eval = s
        .relators
        .create_supplier_evaluation(&ctx, id, input)
        .await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": eval }))))
}

async fn get_public_portal(
    State(s): Shared,
    Path(token): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let info = s.relators.get_public_portal(&token).await?;
    Ok(Json(json!({ "data": info })))
}

async fn presign_public_upload(
    State(s): Shared,
    Path(token): Path<String>,
    Json(req): Json<PublicPresignRequest>,
) -> Result<Json<Value>, ApiError> {
    let out = s
        .relators
        .presign_public_upload(&token, &req.doc_type, &req.filename, &req.content_type)
        .await?;
    Ok(Json(json!({ "data": out })))
}

async fn complete_public_upload(
    State(s): Shared,
    Path(token): Path<String>,
    Json(input): Json<UpdateRelatorInput>,
) -> Result<Json<Value>, ApiError> {
    let relator = s.relators.complete_public_upload(&token, input).await?;
    Ok(Json(json!({ "data": relator })))
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/relators", get(list_relators).post(create_relator))
        .route(
            "/api/v1/relators/{id}",
            get(get_relator).put(update_relator),
        )
        .route(
            "/api/v1/relators/{id}/upload-link",
            post(create_upload_link),
        )
        .route(
            "/api/v1/relators/{id}/evaluations",
            get(list_relator_evaluations).post(create_relator_evaluation),
        )
        .route(
            "/api/v1/suppliers",
            get(list_suppliers).post(create_supplier),
        )
        .route("/api/v1/suppliers/{id}", put(update_supplier))
        .route(
            "/api/v1/suppliers/{id}/evaluations",
            get(list_supplier_evaluations).post(create_supplier_evaluation),
        )
        .route("/api/public/relator-upload/{token}", get(get_public_portal))
        .route(
            "/api/public/relator-upload/{token}/presign",
            post(presign_public_upload),
        )
        .route(
            "/api/public/relator-upload/{token}/complete",
            post(complete_public_upload),
        )
}
