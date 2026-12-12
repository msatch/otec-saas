use axum::extract::Request;
use axum::http::{header, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::ports::PortError;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("bad request")]
    BadRequest(String),
    #[error("unauthorized")]
    Unauthorized,
    #[error("forbidden")]
    Forbidden,
    #[error("invalid pin")]
    InvalidPin,
    #[error("not found")]
    NotFound,
    #[error("conflict")]
    Conflict(String),
    #[error("token expired")]
    TokenExpired,
    #[error("validation")]
    Validation(String),
    #[error("validation with details")]
    ValidationDetails { message: String, details: Value },
    #[error("rate limited")]
    RateLimited,
    #[error("plan limit exceeded")]
    PlanLimitExceeded { message: String, details: Value },
    #[error("trial expired")]
    TrialExpired(String),
    #[error("invalid webhook signature")]
    InvalidWebhookSignature,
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
    details: Option<Value>,
}

impl ApiError {
    fn parts(&self) -> (StatusCode, &'static str, String, Option<Value>) {
        match self {
            Self::BadRequest(m) => (StatusCode::BAD_REQUEST, "VALIDATION_ERROR", m.clone(), None),
            Self::Unauthorized => (
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Autenticación requerida".to_owned(),
                None,
            ),
            Self::Forbidden => (
                StatusCode::FORBIDDEN,
                "FORBIDDEN",
                "No tienes permisos para esta acción".to_owned(),
                None,
            ),
            Self::InvalidPin => (
                StatusCode::FORBIDDEN,
                "INVALID_PIN",
                "PIN incorrecto para la Sala de Auditoría".to_owned(),
                None,
            ),
            Self::NotFound => (
                StatusCode::NOT_FOUND,
                "NOT_FOUND",
                "Recurso no encontrado".to_owned(),
                None,
            ),
            Self::Conflict(m) => (StatusCode::CONFLICT, "CONFLICT", m.clone(), None),
            Self::TokenExpired => (
                StatusCode::GONE,
                "TOKEN_EXPIRED",
                "El enlace ha expirado o fue revocado".to_owned(),
                None,
            ),
            Self::Validation(m) => (
                StatusCode::UNPROCESSABLE_ENTITY,
                "VALIDATION_ERROR",
                format!("Dato inválido: {m}"),
                None,
            ),
            Self::ValidationDetails { message, details } => (
                StatusCode::UNPROCESSABLE_ENTITY,
                "VALIDATION_ERROR",
                message.clone(),
                Some(details.clone()),
            ),
            Self::RateLimited => (
                StatusCode::TOO_MANY_REQUESTS,
                "RATE_LIMITED",
                "Demasiados intentos. Intenta nuevamente en unos minutos.".to_owned(),
                None,
            ),
            Self::PlanLimitExceeded { message, details } => (
                StatusCode::PAYMENT_REQUIRED,
                "PLAN_LIMIT_EXCEEDED",
                message.clone(),
                Some(details.clone()),
            ),
            Self::TrialExpired(m) => (
                StatusCode::PAYMENT_REQUIRED,
                "TRIAL_EXPIRED",
                m.clone(),
                Some(json!({ "upgrade_url": "/suscripcion" })),
            ),
            Self::InvalidWebhookSignature => (
                StatusCode::UNAUTHORIZED,
                "INVALID_WEBHOOK_SIGNATURE",
                "Firma de webhook inválida o ausente".to_owned(),
                None,
            ),
            Self::NotImplemented => (
                StatusCode::NOT_IMPLEMENTED,
                "NOT_IMPLEMENTED",
                "Funcionalidad aún no disponible".to_owned(),
                None,
            ),
            Self::Unavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "Servicio temporalmente no disponible".to_owned(),
                None,
            ),
            Self::Internal => (
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                "Error interno".to_owned(),
                None,
            ),
        }
    }
}

impl From<PortError> for ApiError {
    fn from(e: PortError) -> Self {
        match e {
            PortError::NotFound => Self::NotFound,
            PortError::Unauthorized => Self::Unauthorized,
            PortError::Forbidden => Self::Forbidden,
            PortError::InvalidPin => Self::InvalidPin,
            PortError::TokenExpired => Self::TokenExpired,
            PortError::RateLimited => Self::RateLimited,
            PortError::PlanLimitExceeded { message, details } => {
                Self::PlanLimitExceeded { message, details }
            }
            PortError::TrialExpired(m) => Self::TrialExpired(m),
            PortError::InvalidWebhookSignature => Self::InvalidWebhookSignature,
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

fn body(code: &str, message: &str, request_id: Option<&str>, details: Option<&Value>) -> Value {
    let mut err = json!({
        "code": code,
        "message": message,
        "request_id": request_id,
    });
    if let Some(d) = details {
        err["details"] = d.clone();
    }
    json!({ "error": err })
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, code, message, details) = self.parts();
        let mut res = (status, Json(body(code, &message, None, details.as_ref()))).into_response();
        res.extensions_mut().insert(ErrorInfo {
            code,
            message,
            details,
        });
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
    let payload = body(
        info.code,
        &info.message,
        request_id.as_deref(),
        info.details.as_ref(),
    )
    .to_string();
    Response::from_parts(parts, axum::body::Body::from(payload))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_status_codes_without_leaking_internals() {
        let e: ApiError = PortError::Internal("relation \"courses\" does not exist".into()).into();
        let (status, code, msg, _) = e.parts();
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(code, "INTERNAL_ERROR");
        assert!(!msg.contains("relation"));
        assert_eq!(
            ApiError::from(PortError::RateLimited).parts().0,
            StatusCode::TOO_MANY_REQUESTS
        );
        assert_eq!(
            ApiError::from(PortError::TokenExpired).parts().0,
            StatusCode::GONE
        );
        assert_eq!(
            ApiError::from(PortError::InvalidPin).parts().0,
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            ApiError::from(PortError::PlanLimitExceeded {
                message: "Límite alcanzado".into(),
                details: json!({ "plan": "trial", "limit_kind": "course_runs" }),
            })
            .parts()
            .0,
            StatusCode::PAYMENT_REQUIRED
        );
        assert_eq!(
            ApiError::from(PortError::TrialExpired("Expirado".into()))
                .parts()
                .0,
            StatusCode::PAYMENT_REQUIRED
        );
        assert_eq!(
            ApiError::from(PortError::InvalidWebhookSignature).parts().0,
            StatusCode::UNAUTHORIZED
        );
    }
}
