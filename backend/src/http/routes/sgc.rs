//! HTTP routes for Module 1: Organization profile, Onboarding & SGC Lista Maestra.

use std::sync::Arc;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::app::AppState;
use crate::domain::entities::{
    CompleteOnboardingInput, CreateSgcDocumentInput, ListMeta, UpdateOrganizationInput,
    UpdateSgcDocumentInput,
};
use crate::http::error::ApiError;
use crate::http::middleware::Tenant;

type Shared = State<Arc<AppState>>;

#[derive(Debug, Default, Deserialize)]
struct ListDocumentsQuery {
    clause: Option<i16>,
    status: Option<String>,
    latest_only: Option<bool>,
}

async fn get_current_org(State(s): Shared, Tenant(ctx): Tenant) -> Result<Json<Value>, ApiError> {
    let org = s.sgc.get_current_organization(&ctx).await?;
    Ok(Json(json!({ "data": org })))
}

async fn update_current_org(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<UpdateOrganizationInput>,
) -> Result<Json<Value>, ApiError> {
    let org = s.sgc.update_organization(&ctx, input).await?;
    Ok(Json(json!({ "data": org })))
}

async fn complete_onboarding(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<CompleteOnboardingInput>,
) -> Result<Json<Value>, ApiError> {
    let result = s.sgc.complete_onboarding(&ctx, input).await?;
    Ok(Json(json!({ "data": result })))
}

async fn list_documents(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Query(q): Query<ListDocumentsQuery>,
) -> Result<Json<Value>, ApiError> {
    let docs = s
        .sgc
        .list_documents(
            &ctx,
            q.clause,
            q.status.as_deref(),
            q.latest_only.unwrap_or(false),
        )
        .await?;
    let total = docs.len() as i64;
    Ok(Json(json!({
        "data": docs,
        "meta": ListMeta { total, limit: total.max(50), offset: 0 }
    })))
}

async fn create_document(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<CreateSgcDocumentInput>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let doc = s.sgc.create_document(&ctx, input).await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": doc }))))
}

async fn update_document(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
    Json(input): Json<UpdateSgcDocumentInput>,
) -> Result<Json<Value>, ApiError> {
    let doc = s.sgc.update_document(&ctx, id, input).await?;
    Ok(Json(json!({ "data": doc })))
}

async fn approve_document(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let doc = s.sgc.approve_document(&ctx, id).await?;
    Ok(Json(json!({ "data": doc })))
}

async fn new_document_version(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
    input: Option<Json<UpdateSgcDocumentInput>>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let body = input
        .map(|Json(v)| v)
        .unwrap_or(UpdateSgcDocumentInput {
            title: None,
            content_md: None,
            storage_key: None,
        });
    let doc = s.sgc.new_document_version(&ctx, id, body).await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": doc }))))
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route(
            "/api/v1/organizations/current",
            get(get_current_org).put(update_current_org),
        )
        .route("/api/v1/onboarding/complete", post(complete_onboarding))
        .route(
            "/api/v1/sgc/documents",
            get(list_documents).post(create_document),
        )
        .route("/api/v1/sgc/documents/{id}", put(update_document))
        .route(
            "/api/v1/sgc/documents/{id}/approve",
            post(approve_document),
        )
        .route(
            "/api/v1/sgc/documents/{id}/new-version",
            post(new_document_version),
        )
}
