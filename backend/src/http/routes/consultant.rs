//! HTTP routes for Phase 6 Consultant Partner Multi-OTEC Portfolio.

use std::sync::Arc;

use axum::extract::{Query, State};
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};

use crate::app::AppState;
use crate::domain::entities::ConsultantQuery;
use crate::http::error::ApiError;
use crate::http::middleware::Tenant;

type Shared = State<Arc<AppState>>;

async fn list_consultant_organizations(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Query(query): Query<ConsultantQuery>,
) -> Result<Json<Value>, ApiError> {
    let (items, meta) = s.consultant.list_portfolio(&ctx, &query).await?;
    Ok(Json(json!({
        "data": items,
        "meta": meta
    })))
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new().route(
        "/api/v1/consultant/organizations",
        get(list_consultant_organizations),
    )
}
