//! HTTP routes for Phase 6 Public Lead Magnet ("Autodiagnóstico NCh 2728").

use std::sync::Arc;

use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};

use crate::app::AppState;
use crate::domain::entities::SubmitSelfAssessmentInput;
use crate::http::error::ApiError;

type Shared = State<Arc<AppState>>;

fn extract_client_ip(headers: &HeaderMap) -> String {
    if let Some(xff) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        if let Some(first) = xff
            .split(',')
            .next()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return first.to_owned();
        }
    }
    headers
        .get("x-real-ip")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("unknown")
        .to_owned()
}

async fn get_questions(State(s): Shared) -> Json<Value> {
    Json(json!({ "data": s.self_assessment.get_questions() }))
}

async fn submit_self_assessment(
    State(s): Shared,
    headers: HeaderMap,
    Json(input): Json<SubmitSelfAssessmentInput>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let client_ip = extract_client_ip(&headers);
    let idem_header = headers.get("idempotency-key").and_then(|v| v.to_str().ok());
    let (result, is_replay) = s
        .self_assessment
        .submit(input, &client_ip, idem_header)
        .await?;
    let status = if is_replay {
        StatusCode::OK
    } else {
        StatusCode::CREATED
    };
    Ok((status, Json(json!({ "data": result }))))
}

async fn download_report_pdf(
    State(s): Shared,
    Path(report_token): Path<String>,
) -> Result<Response, ApiError> {
    let (filename, pdf_bytes) = s.self_assessment.render_report_pdf(&report_token).await?;
    let disposition = format!("attachment; filename=\"{filename}\"");
    let mut res = (StatusCode::OK, pdf_bytes).into_response();
    res.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/pdf"),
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

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/public/self-assessment/questions", get(get_questions))
        .route("/api/public/self-assessment", post(submit_self_assessment))
        .route(
            "/api/public/self-assessment/{report_token}/report.pdf",
            get(download_report_pdf),
        )
}
