//! Subscription summary and invoice settings.

use std::sync::Arc;

use axum::extract::State;

use axum::routing::{get, patch};
use axum::{Json, Router};
use serde_json::{json, Value};

use crate::app::AppState;
use crate::domain::entities::UpdateBillingInvoiceInput;
use crate::http::error::ApiError;
use crate::http::middleware::Tenant;

type Shared = State<Arc<AppState>>;

async fn get_subscription(State(s): Shared, Tenant(ctx): Tenant) -> Result<Json<Value>, ApiError> {
    if !ctx.can_manage_organization() {
        return Err(ApiError::Forbidden);
    }
    let sub = s.billing.get_subscription(&ctx).await?;
    let mut data = json!(sub);
    data["recurring"] = super::mp::summary(&s, ctx.organization_id).await?;
    Ok(Json(json!({"data":data})))
}

async fn update_invoice_details(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<UpdateBillingInvoiceInput>,
) -> Result<Json<Value>, ApiError> {
    let updated = s.billing.update_invoice_details(&ctx, input).await?;
    Ok(Json(json!({ "data": updated })))
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/billing/subscription", get(get_subscription))
        .route(
            "/api/v1/billing/invoice-details",
            patch(update_invoice_details),
        )
}
