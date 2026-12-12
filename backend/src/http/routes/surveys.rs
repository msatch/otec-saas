use std::sync::Arc;

use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::app::AppState;
use crate::domain::entities::{
    SubmitComplaintInput, SubmitSurveyInput, UpdateQualityObjectiveInput,
};
use crate::http::error::ApiError;
use crate::http::middleware::Tenant;

type Shared = State<Arc<AppState>>;

#[derive(Debug, Deserialize)]
struct YearQuery {
    year: Option<i16>,
}

fn client_rate_key(headers: &HeaderMap, fallback: &str) -> String {
    headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(',').next())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback)
        .to_owned()
}

async fn generate_survey_links(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(run_id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let links = s.surveys.generate_survey_links(&ctx, run_id).await?;
    Ok(Json(json!({ "data": links })))
}

async fn kpi_summary(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Query(q): Query<YearQuery>,
) -> Result<Json<Value>, ApiError> {
    let summary = s.surveys.kpi_summary(&ctx, q.year).await?;
    Ok(Json(json!({ "data": summary })))
}

async fn list_objectives(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Query(q): Query<YearQuery>,
) -> Result<Json<Value>, ApiError> {
    let items = s.surveys.list_objectives(&ctx, q.year).await?;
    Ok(Json(json!({ "data": items })))
}

async fn update_objective(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
    Json(input): Json<UpdateQualityObjectiveInput>,
) -> Result<Json<Value>, ApiError> {
    let item = s.surveys.update_objective(&ctx, id, input).await?;
    Ok(Json(json!({ "data": item })))
}

async fn get_public_survey(
    State(s): Shared,
    Path(token): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let info = s.surveys.get_public_survey(&token).await?;
    Ok(Json(json!({ "data": info })))
}

async fn submit_public_survey(
    State(s): Shared,
    headers: HeaderMap,
    Path(token): Path<String>,
    Json(input): Json<SubmitSurveyInput>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let rate_key = client_rate_key(&headers, &token);
    let res = s
        .surveys
        .submit_public_survey(&token, &rate_key, input)
        .await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": res }))))
}

async fn get_public_complaint_org(
    State(s): Shared,
    Path(org_slug): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let org = s.surveys.get_public_complaint_org(&org_slug).await?;
    Ok(Json(json!({ "data": org })))
}

async fn submit_public_complaint(
    State(s): Shared,
    headers: HeaderMap,
    Path(org_slug): Path<String>,
    Json(input): Json<SubmitComplaintInput>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let rate_key = client_rate_key(&headers, &org_slug);
    let ticket = s
        .surveys
        .submit_public_complaint(&org_slug, &rate_key, input)
        .await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": ticket }))))
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route(
            "/api/v1/course-runs/{id}/survey-links",
            post(generate_survey_links),
        )
        .route("/api/v1/kpis/summary", get(kpi_summary))
        .route("/api/v1/quality-objectives", get(list_objectives))
        .route("/api/v1/quality-objectives/{id}", put(update_objective))
        .route(
            "/api/public/surveys/{token}",
            get(get_public_survey).post(submit_public_survey),
        )
        .route(
            "/api/public/complaints/{org_slug}",
            get(get_public_complaint_org).post(submit_public_complaint),
        )
}
