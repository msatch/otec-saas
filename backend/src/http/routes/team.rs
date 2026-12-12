//! HTTP routes for per-OTEC Team & Membership management, invites, and ownership transfer.

use std::sync::Arc;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::app::AppState;
use crate::domain::entities::{
    InviteTeamMemberInput, TransferOwnershipInput, UpdateTeamMemberRoleInput,
};
use crate::http::error::ApiError;
use crate::http::middleware::Tenant;

type Shared = State<Arc<AppState>>;

async fn list_team(State(s): Shared, Tenant(ctx): Tenant) -> Result<Json<Value>, ApiError> {
    let overview = s.team.list_team(&ctx).await?;
    Ok(Json(json!({ "data": overview })))
}

async fn invite_member(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<InviteTeamMemberInput>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let member = s.team.invite_member(&ctx, input).await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": member }))))
}

async fn update_member_role(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(membership_id): Path<Uuid>,
    Json(input): Json<UpdateTeamMemberRoleInput>,
) -> Result<Json<Value>, ApiError> {
    let member = s
        .team
        .update_member_role(&ctx, membership_id, input)
        .await?;
    Ok(Json(json!({ "data": member })))
}

async fn remove_member(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(membership_id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    s.team.remove_member(&ctx, membership_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn transfer_ownership(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<TransferOwnershipInput>,
) -> Result<Json<Value>, ApiError> {
    s.team.transfer_ownership(&ctx, input).await?;
    Ok(Json(json!({ "data": { "ok": true } })))
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/team", get(list_team))
        .route("/api/v1/team/invite", post(invite_member))
        .route("/api/v1/team/transfer-ownership", post(transfer_ownership))
        .route(
            "/api/v1/team/{membership_id}",
            patch(update_member_role).delete(remove_member),
        )
}
