//! HTTP routes for Phase 6 Billing, Plan Status, Checkout & Webhooks (Flow.cl & Mercado Pago).

use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use serde_json::{json, Value};

use crate::app::AppState;
use crate::domain::entities::{CreateCheckoutInput, UpdateBillingInvoiceInput};
use crate::http::error::ApiError;
use crate::http::middleware::Tenant;

type Shared = State<Arc<AppState>>;

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

async fn get_subscription(State(s): Shared, Tenant(ctx): Tenant) -> Result<Json<Value>, ApiError> {
    let sub = s.billing.get_subscription(&ctx).await?;
    Ok(Json(json!({ "data": sub })))
}

async fn create_checkout(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<CreateCheckoutInput>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let session = s.billing.create_checkout(&ctx, input).await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": session }))))
}

async fn update_invoice_details(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<UpdateBillingInvoiceInput>,
) -> Result<Json<Value>, ApiError> {
    let updated = s.billing.update_invoice_details(&ctx, input).await?;
    Ok(Json(json!({ "data": updated })))
}

async fn flow_webhook(
    State(s): Shared,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Value>, ApiError> {
    let sig = header_str(&headers, "x-flow-signature");
    let ack = s.billing.process_flow_webhook(&body, sig).await?;
    Ok(Json(json!({ "data": ack })))
}

async fn mercado_pago_webhook(
    State(s): Shared,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Value>, ApiError> {
    let x_sig = header_str(&headers, "x-signature");
    let x_req_id = header_str(&headers, "x-request-id");
    let ack = s
        .billing
        .process_mercado_pago_webhook(&body, x_sig, x_req_id)
        .await?;
    Ok(Json(json!({ "data": ack })))
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/billing/subscription", get(get_subscription))
        .route("/api/v1/billing/checkout", post(create_checkout))
        .route(
            "/api/v1/billing/invoice-details",
            patch(update_invoice_details),
        )
        .route("/api/public/webhooks/flow", post(flow_webhook))
        .route(
            "/api/public/webhooks/mercado-pago",
            post(mercado_pago_webhook),
        )
}
