use std::sync::Arc;

use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::app::AppState;
use crate::domain::entities::CreateAuditRoomInput;
use crate::http::error::ApiError;
use crate::http::middleware::Tenant;

type Shared = State<Arc<AppState>>;

#[derive(Debug, Deserialize)]
struct YearQuery {
    year: Option<i16>,
}

#[derive(Debug, Deserialize)]
struct UnlockPinBody {
    pin: String,
}

async fn get_readiness(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Query(q): Query<YearQuery>,
) -> Result<Json<Value>, ApiError> {
    let report = s.audit_room.get_readiness(&ctx, q.year).await?;
    Ok(Json(json!({ "data": report })))
}

async fn export_annual_audit_zip(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Query(q): Query<YearQuery>,
) -> Result<Response, ApiError> {
    let (filename, zip_bytes) = s.audit_room.export_annual_zip(&ctx, q.year).await?;
    let disposition = format!("attachment; filename=\"{filename}\"");
    let mut res = (StatusCode::OK, zip_bytes).into_response();
    res.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/zip"),
    );
    if let Ok(val) = HeaderValue::from_str(&disposition) {
        res.headers_mut().insert(header::CONTENT_DISPOSITION, val);
    }
    res.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    Ok(res)
}

async fn list_audit_rooms(State(s): Shared, Tenant(ctx): Tenant) -> Result<Json<Value>, ApiError> {
    let rooms = s.audit_room.list_audit_rooms(&ctx).await?;
    Ok(Json(json!({ "data": rooms })))
}

async fn create_audit_room(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<CreateAuditRoomInput>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let created = s.audit_room.create_audit_room(&ctx, input).await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": created }))))
}

async fn revoke_audit_room(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    s.audit_room.revoke_audit_room(&ctx, id).await?;
    Ok(Json(json!({ "data": { "ok": true } })))
}

async fn get_public_audit_room_meta(
    State(s): Shared,
    Path(token): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let meta = s.audit_room.get_public_audit_room_meta(&token).await?;
    Ok(Json(json!({ "data": meta })))
}

async fn unlock_public_audit_room(
    State(s): Shared,
    Path(token): Path<String>,
    Json(body): Json<UnlockPinBody>,
) -> Result<Json<Value>, ApiError> {
    let bundle = s
        .audit_room
        .unlock_public_audit_room(&token, &body.pin)
        .await?;
    Ok(Json(json!({ "data": bundle })))
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/readiness", get(get_readiness))
        .route("/api/v1/audit/export", get(export_annual_audit_zip))
        .route(
            "/api/v1/audit-room",
            get(list_audit_rooms).post(create_audit_room),
        )
        .route("/api/v1/audit-room/{id}/revoke", post(revoke_audit_room))
        .route(
            "/api/public/audit-room/{token}",
            get(get_public_audit_room_meta),
        )
        .route(
            "/api/public/audit-room/{token}/unlock",
            post(unlock_public_audit_room),
        )
}
