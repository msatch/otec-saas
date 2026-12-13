//! HTTP routes for Module 2: Courses, Carpeta del Curso, Participants & Diplomas.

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
    BulkParticipantRow, CreateCourseRunInput, ListMeta, ListQuery, NewCourse, UpdateCourseInput,
    UpdateCourseRunInput, UpdateParticipantInput,
};
use crate::http::error::ApiError;
use crate::http::middleware::Tenant;

type Shared = State<Arc<AppState>>;

#[derive(Debug, Deserialize)]
struct BulkParticipantsRequest {
    #[serde(alias = "rows")]
    participants: Vec<BulkParticipantRow>,
}

async fn list_courses(State(s): Shared, Tenant(ctx): Tenant) -> Result<Json<Value>, ApiError> {
    let items = s.courses.list_courses(&ctx).await?;
    let total = items.len() as i64;
    Ok(Json(json!({
        "data": items,
        "meta": ListMeta { total, limit: total.max(50), offset: 0 }
    })))
}

async fn create_course(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(new): Json<NewCourse>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let course = s.courses.create_course(&ctx, new).await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": course }))))
}

async fn update_course(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
    Json(input): Json<UpdateCourseInput>,
) -> Result<Json<Value>, ApiError> {
    let course = s.courses.update_course(&ctx, id, input).await?;
    Ok(Json(json!({ "data": course })))
}

async fn list_runs(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Query(q): Query<ListQuery>,
) -> Result<Json<Value>, ApiError> {
    let limit = q.normalized_limit();
    let offset = q.normalized_offset();
    let page = s.courses.list_runs(&ctx, &q).await?;
    Ok(Json(json!({
        "data": page.items,
        "meta": { "total": page.total, "limit": limit, "offset": offset, "cycle_total": page.cycle_total, "complete": page.complete }
    })))
}

async fn create_run(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<CreateCourseRunInput>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let created = s.courses.create_run(&ctx, input).await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": created }))))
}

async fn get_run(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let detail = s.courses.get_run_detail(&ctx, id).await?;
    Ok(Json(json!({ "data": detail })))
}

async fn update_run(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
    Json(input): Json<UpdateCourseRunInput>,
) -> Result<Json<Value>, ApiError> {
    let updated = s.courses.update_run(&ctx, id, input).await?;
    Ok(Json(json!({ "data": updated })))
}

async fn close_run(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let run = s.courses.close_run(&ctx, id).await?;
    Ok(Json(json!({ "data": run })))
}

async fn list_participants(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let items = s.courses.list_participants(&ctx, id).await?;
    let total = items.len() as i64;
    Ok(Json(json!({
        "data": items,
        "meta": ListMeta { total, limit: total.max(50), offset: 0 }
    })))
}

async fn bulk_import_participants(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
    Json(req): Json<BulkParticipantsRequest>,
) -> Result<Json<Value>, ApiError> {
    let result = s
        .courses
        .bulk_import_participants(&ctx, id, req.participants)
        .await?;
    Ok(Json(json!({ "data": result })))
}

async fn update_participant(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path((id, participant_id)): Path<(Uuid, Uuid)>,
    Json(input): Json<UpdateParticipantInput>,
) -> Result<Json<Value>, ApiError> {
    let participant = s
        .courses
        .update_participant(&ctx, id, participant_id, input)
        .await?;
    Ok(Json(json!({ "data": participant })))
}

async fn issue_diplomas(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let diplomas = s.courses.issue_diplomas(&ctx, id).await?;
    Ok(Json(json!({ "data": diplomas })))
}

async fn verify_diploma(
    State(s): Shared,
    Path(diploma_code): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let verification = s.courses.verify_diploma(&diploma_code).await?;
    Ok(Json(json!({ "data": verification })))
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/courses", get(list_courses).post(create_course))
        .route("/api/v1/courses/{id}", put(update_course))
        .route("/api/v1/course-runs", get(list_runs).post(create_run))
        .route("/api/v1/course-runs/{id}", get(get_run).put(update_run))
        .route("/api/v1/course-runs/{id}/close", post(close_run))
        .route(
            "/api/v1/course-runs/{id}/participants",
            get(list_participants),
        )
        .route(
            "/api/v1/course-runs/{id}/participants/bulk",
            post(bulk_import_participants),
        )
        .route(
            "/api/v1/course-runs/{id}/participants/{participant_id}",
            put(update_participant),
        )
        .route("/api/v1/course-runs/{id}/diplomas", post(issue_diplomas))
        .route("/api/public/verify/{diploma_code}", get(verify_diploma))
}
