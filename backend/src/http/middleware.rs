//! Tenant auth extractor.
//!
//! Production path: `Authorization: Bearer <JWT>` verified against `auth/jwt-issuer` /
//! `auth/jwt-audience` (Cognito JWKS). `verify_jwt` is the single hook to implement;
//! until then production requests are rejected (fail closed).
//! Dev path: `DEV_AUTH=1` (never in prod) accepts `x-dev-org-id`, `x-dev-user-id`, `x-dev-role`.

use std::sync::Arc;

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use uuid::Uuid;

use super::error::ApiError;
use crate::app::AppState;
use crate::domain::tenant::{Role, TenantContext};

pub struct Tenant(pub TenantContext);

/// Hook: validate signature/issuer/audience/expiry and map claims
/// (`custom:organization_id`, `sub`, `custom:role`) to a `TenantContext`.
fn verify_jwt(_state: &AppState, _token: &str) -> Result<TenantContext, ApiError> {
    Err(ApiError::Unauthorized)
}

fn header<'a>(parts: &'a Parts, name: &str) -> Option<&'a str> {
    parts.headers.get(name).and_then(|v| v.to_str().ok())
}

fn dev_context(parts: &Parts) -> Result<TenantContext, ApiError> {
    let organization_id = header(parts, "x-dev-org-id")
        .and_then(|v| Uuid::parse_str(v).ok())
        .ok_or(ApiError::Unauthorized)?;
    let user_id = header(parts, "x-dev-user-id")
        .and_then(|v| Uuid::parse_str(v).ok())
        .ok_or(ApiError::Unauthorized)?;
    let role = header(parts, "x-dev-role")
        .and_then(Role::parse)
        .unwrap_or(Role::Owner);
    Ok(TenantContext {
        organization_id,
        user_id,
        role,
    })
}

impl FromRequestParts<Arc<AppState>> for Tenant {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        if let Some(token) = header(parts, "authorization").and_then(|v| v.strip_prefix("Bearer "))
        {
            return verify_jwt(state, token).map(Tenant);
        }
        if state.config.dev_auth {
            return dev_context(parts).map(Tenant);
        }
        Err(ApiError::Unauthorized)
    }
}
