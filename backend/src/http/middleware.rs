//! Tenant auth extractor.
//!
//! Production path: `Authorization: Bearer <JWT>` verified cryptographically via HS256 against
//! `auth/jwt-secret`, `auth/jwt-issuer`, and `auth/jwt-audience` (fail closed if unset/invalid),
//! followed by authoritative membership verification in PostgreSQL (`memberships`).
//! Dev path: `DEV_AUTH=1` (never in prod) accepts `X-Organization-Id` (preferred, validated
//! against `memberships`) or legacy `x-dev-org-id` fallback alongside `x-dev-user-id` / `x-dev-role`.

use std::sync::Arc;

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use chrono::Utc;
use uuid::Uuid;

use super::error::ApiError;
use crate::app::AppState;
use crate::domain::jwt::verify_hs256_jwt;
use crate::domain::tenant::{Role, TenantContext};

pub struct Tenant(pub TenantContext);

fn header<'a>(parts: &'a Parts, name: &str) -> Option<&'a str> {
    parts.headers.get(name).and_then(|v| v.to_str().ok())
}

fn parse_requested_org_id(parts: &Parts) -> Result<Option<Uuid>, ApiError> {
    match header(parts, "x-organization-id")
        .map(str::trim)
        .filter(|v| !v.is_empty())
    {
        Some(raw) => Uuid::parse_str(raw)
            .map(Some)
            .map_err(|_| ApiError::BadRequest("Header X-Organization-Id inválido".to_owned())),
        None => Ok(None),
    }
}

async fn resolve_switched_tenant(
    state: &AppState,
    user_id: Uuid,
    requested_org_id: Uuid,
) -> Result<TenantContext, ApiError> {
    let role = state
        .organizations
        .resolve_membership(user_id, requested_org_id)
        .await?
        .ok_or(ApiError::Forbidden)?;
    Ok(TenantContext {
        organization_id: requested_org_id,
        user_id,
        role,
    })
}

async fn verify_jwt_and_resolve(
    state: &AppState,
    parts: &Parts,
    token: &str,
) -> Result<TenantContext, ApiError> {
    let claims = verify_hs256_jwt(
        token,
        &state.config.jwt_secret,
        &state.config.jwt_issuer,
        &state.config.jwt_audience,
        Utc::now().timestamp(),
    )
    .map_err(|_| ApiError::Unauthorized)?;

    let target_org_id = parse_requested_org_id(parts)?
        .or(claims.organization_id)
        .ok_or(ApiError::Unauthorized)?;

    // Always verify explicit membership in PostgreSQL to enforce strict multi-tenant isolation.
    resolve_switched_tenant(state, claims.user_id, target_org_id).await
}

async fn dev_context(parts: &Parts, state: &AppState) -> Result<TenantContext, ApiError> {
    let user_id = header(parts, "x-dev-user-id")
        .and_then(|v| Uuid::parse_str(v.trim()).ok())
        .ok_or(ApiError::Unauthorized)?;

    // Prefer `X-Organization-Id` (validated strictly against `memberships` to prevent cross-tenant leaks).
    if let Some(requested_org_id) = parse_requested_org_id(parts)? {
        return resolve_switched_tenant(state, user_id, requested_org_id).await;
    }

    let organization_id = header(parts, "x-dev-org-id")
        .and_then(|v| Uuid::parse_str(v.trim()).ok())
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
            return verify_jwt_and_resolve(state, parts, token)
                .await
                .map(Tenant);
        }
        if state.config.dev_auth {
            return dev_context(parts, state).await.map(Tenant);
        }
        Err(ApiError::Unauthorized)
    }
}
