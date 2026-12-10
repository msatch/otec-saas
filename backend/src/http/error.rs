use axum::extract::Request;
use axum::http::{header, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;

use crate::ports::PortError;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("bad request")]
    BadRequest(String),
    #[error("unauthorized")]
    Unauthorized,
    #[error("forbidden")]
    Forbidden,
    #[error("not found")]
    NotFound,
    #[error("conflict")]
    Conflict(String),
    #[error("validation")]
    Validation(String),
    #[error("not implemented")]
    NotImplemented,
    #[error("unavailable")]
    Unavailable,
    #[error("internal")]
    Internal,
}

/// Attached to error responses so the middleware can add the request id.
#[derive(Debug, Clone)]
struct ErrorInfo {
    code: &'static str,
    message: String,
}

impl ApiError {
    fn parts(&self) -> (StatusCode, &'static str, String) {
        match self {
            Self::BadRequest(m) => (StatusCode::BAD_REQUEST, "bad_request", m.clone()),
            Self::Unauthorized => (
                StatusCode::UNAUTHORIZED,
                "unauthorized",
                "Autenticación requerida".to_owned(),
            ),
            Self::Forbidden => (
                StatusCode::FORBIDDEN,
                "forbidden",
                "No tienes permisos para esta acción".to_owned(),
            ),
            Self::NotFound => (
                StatusCode::NOT_FOUND,
                "not_found",
                "Recurso no encontrado".to_owned(),
            ),
            Self::Conflict(m) => (StatusCode::CONFLICT, "conflict", m.clone()),
            Self::Validation(m) => (
                StatusCode::UNPROCESSABLE_ENTITY,
                "validation_error",
                format!("Dato inválido: {m}"),
            ),
            Self::NotImplemented => (
                StatusCode::NOT_IMPLEMENTED,
                "not_implemented",
                "Funcionalidad aún no disponible".to_owned(),
            ),
            Self::Unavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                "service_unavailable",
                "Servicio temporalmente no disponible".to_owned(),
            ),
            Self::Internal => (
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal_error",
                "Error interno".to_owned(),
            ),
        }
    }
}

impl From<PortError> for ApiError {
    fn from(e: PortError) -> Self {
        match e {
            PortError::NotFound => Self::NotFound,
            PortError::Forbidden => Self::Forbidden,
            PortError::Conflict(m) => Self::Conflict(m),
            PortError::Validation(m) => Self::Validation(m),
            PortError::Unavailable(detail) => {
                tracing::error!(%detail, "dependency unavailable");
                Self::Unavailable
            }
            PortError::Internal(detail) => {
                tracing::error!(%detail, "internal error");
                Self::Internal
            }
        }
    }
}

fn body(code: &str, message: &str, request_id: Option<&str>) -> serde_json::Value {
    json!({ "error": { "code": code, "message": message, "request_id": request_id } })
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, code, message) = self.parts();
        let mut res = (status, Json(body(code, &message, None))).into_response();
        res.extensions_mut().insert(ErrorInfo { code, message });
        res
    }
}

/// Fills `error.request_id` using the `x-request-id` set by the request-id layer.
pub async fn inject_request_id(req: Request, next: Next) -> Response {
    let request_id = req
        .headers()
        .get("x-request-id")
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let res = next.run(req).await;
    let Some(info) = res.extensions().get::<ErrorInfo>().cloned() else {
        return res;
    };
    let (mut parts, _) = res.into_parts();
    parts.headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    parts.headers.remove(header::CONTENT_LENGTH);
    let payload = body(info.code, &info.message, request_id.as_deref()).to_string();
    Response::from_parts(parts, axum::body::Body::from(payload))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_status_codes_without_leaking_internals() {
        let e: ApiError = PortError::Internal("relation \"courses\" does not exist".into()).into();
        let (status, _, msg) = e.parts();
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
        assert!(!msg.contains("relation"));
        let e: ApiError = PortError::Unavailable("aws secret".into()).into();
        assert_eq!(e.parts().0, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(
            ApiError::from(PortError::Forbidden).parts().0,
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            ApiError::from(PortError::NotFound).parts().0,
            StatusCode::NOT_FOUND
        );
    }
}
