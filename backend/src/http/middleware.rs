//! Tenant & user auth extractors.
//!
//! Production paths:
//! 1. `Authorization: Bearer <JWT>` (API clients / automated tests) OR
//! 2. `otec_access_token` `HttpOnly; Secure; SameSite=Lax` cookie (BFF browser sessions, with
//!    Origin + custom-header CSRF enforcement on state-changing HTTP methods).
//!
//! Every JWT is verified cryptographically via constant-time HS256 against `auth/jwt-secret`,
//! `auth/jwt-issuer`, and `auth/jwt-audience`, checked against logout `jti` revocation in
//! DynamoDB, and (for `Tenant`) verified against PostgreSQL `memberships`.
//!
//! Dev path: `DEV_AUTH=1` (refused in prod) accepts `X-Organization-Id` / `x-dev-org-id` + `x-dev-user-id`.

use std::sync::Arc;

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use axum::http::{HeaderMap, Method};
use chrono::Utc;
use uuid::Uuid;

use super::error::ApiError;
use crate::app::AppState;
use crate::config::AppConfig;
use crate::domain::jwt::{verify_hs256_jwt, JwtClaims};
use crate::domain::tenant::{Role, TenantContext};

pub const ACCESS_COOKIE_NAME: &str = "otec_access_token";
pub const REFRESH_COOKIE_NAME: &str = "otec_refresh_token";
pub const NONCE_COOKIE_NAME: &str = "otec_oauth_nonce";

pub struct Tenant(pub TenantContext);

/// User-level authentication extractor (does not require an active organization yet, e.g. `/auth/me`
/// or `/auth/bootstrap-organization` for first-time Google logins).
#[derive(Debug, Clone)]
pub struct AuthenticatedUser {
    pub user_id: Uuid,
    pub requested_org_id: Option<Uuid>,
    pub claims_org_id: Option<Uuid>,
    pub jti: Option<String>,
}

fn header<'a>(parts: &'a Parts, name: &str) -> Option<&'a str> {
    parts.headers.get(name).and_then(|v| v.to_str().ok())
}

/// Extracts a named cookie value from all `Cookie` headers on the request.
pub fn extract_cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    for raw_header in headers.get_all(axum::http::header::COOKIE) {
        let Ok(raw_str) = raw_header.to_str() else {
            continue;
        };
        for pair in raw_str.split(';') {
            let mut kv = pair.trim().splitn(2, '=');
            let k = kv.next().map(str::trim).unwrap_or_default();
            let v = kv.next().map(str::trim).unwrap_or_default();
            if k == name && !v.is_empty() {
                return Some(v.to_owned());
            }
        }
    }
    None
}

pub fn parse_requested_org_id(parts: &Parts) -> Result<Option<Uuid>, ApiError> {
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

/// Enforces CSRF defenses whenever a state-changing request (`POST`, `PUT`, `PATCH`, `DELETE`)
/// relies on an `HttpOnly` browser cookie rather than an explicit `Authorization: Bearer` header.
pub fn enforce_cookie_csrf(parts: &Parts, config: &AppConfig) -> Result<(), ApiError> {
    let is_safe = matches!(
        parts.method,
        Method::GET | Method::HEAD | Method::OPTIONS | Method::TRACE
    );
    if is_safe {
        return Ok(());
    }

    // 1. Validate `Origin` against allowed origins / public_base_url when provided by the browser.
    if let Some(origin) = header(parts, "origin")
        .map(str::trim)
        .filter(|o| !o.is_empty())
    {
        let origin_trimmed = origin.trim_end_matches('/');
        let public_trimmed = config.public_base_url.trim().trim_end_matches('/');
        let allowed = origin_trimmed.eq_ignore_ascii_case(public_trimmed)
            || config.cors_allowed_origins.iter().any(|o| {
                o.trim()
                    .trim_end_matches('/')
                    .eq_ignore_ascii_case(origin_trimmed)
            });
        if !allowed {
            return Err(ApiError::Forbidden);
        }
    }

    // 2. Require a non-simple header (`X-Requested-With` or `Content-Type: application/json`)
    //    which HTML `<form>` CSRF submissions cannot forge across origins.
    let has_xrw = header(parts, "x-requested-with")
        .map(str::trim)
        .is_some_and(|v| !v.is_empty());
    let has_json_ct = header(parts, "content-type")
        .map(|v| v.to_ascii_lowercase())
        .is_some_and(|ct| ct.starts_with("application/json"));

    if !has_xrw && !has_json_ct {
        return Err(ApiError::Forbidden);
    }
    Ok(())
}

async fn resolve_verified_claims(
    state: &AppState,
    parts: &Parts,
) -> Result<Option<JwtClaims>, ApiError> {
    if let Some(token) = header(parts, "authorization").and_then(|v| v.strip_prefix("Bearer ")) {
        let claims = verify_hs256_jwt(
            token,
            &state.config.jwt_secret,
            &state.config.jwt_issuer,
            &state.config.jwt_audience,
            Utc::now().timestamp(),
        )
        .map_err(|_| ApiError::Unauthorized)?;
        if let Some(jti) = claims.jti.as_deref() {
            if state.auth.is_jti_revoked(jti).await? {
                return Err(ApiError::Unauthorized);
            }
        }
        if !sqlx::query_scalar::<_, bool>("select platform.valid_session($1,$2)")
            .bind(claims.user_id)
            .bind(&claims.jti)
            .fetch_one(&state.pool)
            .await
            .map_err(|_| ApiError::Unavailable)?
        {
            return Err(ApiError::Unauthorized);
        }
        return Ok(Some(claims));
    }

    if let Some(cookie_tok) = extract_cookie(&parts.headers, ACCESS_COOKIE_NAME) {
        enforce_cookie_csrf(parts, &state.config)?;
        let claims = verify_hs256_jwt(
            &cookie_tok,
            &state.config.jwt_secret,
            &state.config.jwt_issuer,
            &state.config.jwt_audience,
            Utc::now().timestamp(),
        )
        .map_err(|_| ApiError::Unauthorized)?;
        if let Some(jti) = claims.jti.as_deref() {
            if state.auth.is_jti_revoked(jti).await? {
                return Err(ApiError::Unauthorized);
            }
        }
        if !sqlx::query_scalar::<_, bool>("select platform.valid_session($1,$2)")
            .bind(claims.user_id)
            .bind(&claims.jti)
            .fetch_one(&state.pool)
            .await
            .map_err(|_| ApiError::Unavailable)?
        {
            return Err(ApiError::Unauthorized);
        }
        return Ok(Some(claims));
    }

    Ok(None)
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

impl FromRequestParts<Arc<AppState>> for AuthenticatedUser {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        let requested_org_id = parse_requested_org_id(parts)?;
        if let Some(claims) = resolve_verified_claims(state, parts).await? {
            return Ok(Self {
                user_id: claims.user_id,
                requested_org_id,
                claims_org_id: claims.organization_id,
                jti: claims.jti,
            });
        }
        if state.config.dev_auth {
            let user_id = header(parts, "x-dev-user-id")
                .and_then(|v| Uuid::parse_str(v.trim()).ok())
                .ok_or(ApiError::Unauthorized)?;
            let dev_org_id =
                header(parts, "x-dev-org-id").and_then(|v| Uuid::parse_str(v.trim()).ok());
            return Ok(Self {
                user_id,
                requested_org_id,
                claims_org_id: dev_org_id,
                jti: None,
            });
        }
        Err(ApiError::Unauthorized)
    }
}

impl FromRequestParts<Arc<AppState>> for Tenant {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        if let Some(claims) = resolve_verified_claims(state, parts).await? {
            let org = parse_requested_org_id(parts)?.ok_or(ApiError::Forbidden)?;
            let ctx = resolve_switched_tenant(state, claims.user_id, org).await?;
            let (allowed, status) = sqlx::query_as::<_, (bool, String)>(
                "select platform.available($1),platform.access($1)",
            )
            .bind(org)
            .fetch_one(&state.pool)
            .await
            .map_err(|_| ApiError::Unavailable)?;
            if !allowed {
                return Err(ApiError::Forbidden);
            }
            let path = parts.uri.path();
            if parts.method != axum::http::Method::GET
                && !path.starts_with("/api/v1/billing/")
                && matches!(status.as_str(), "expired" | "pending_payment")
            {
                return Err(ApiError::TrialExpired("Suscripción inactiva".into()));
            }
            return Ok(Tenant(ctx));
        }
        if state.config.dev_auth {
            return dev_context(parts, state).await.map(Tenant);
        }
        Err(ApiError::Unauthorized)
    }
}

#[cfg(test)]
mod tests {
    use axum::http::Request;

    use super::*;

    fn test_config() -> AppConfig {
        AppConfig {
            environment: "prod".to_owned(),
            cors_allowed_origins: vec!["https://app.otecaldia.cl".to_owned()],
            db_host: "localhost".to_owned(),
            db_port: 5432,
            db_name: "otec_aldia".to_owned(),
            db_username: "otec_app".to_owned(),
            db_password: "pw".to_owned(),
            bsale: String::new(),
            platform_password: String::new(),
            dynamodb_table_name: "tbl".to_owned(),
            evidence_bucket: "bkt".to_owned(),
            jwt_issuer: "iss".to_owned(),
            jwt_audience: "aud".to_owned(),
            jwt_secret: "sec".to_owned(),
            google_client_id: "cid".to_owned(),
            google_allowed_hd: String::new(),
            dev_auth: false,
            flow_api_key: String::new(),
            flow_secret_key: String::new(),
            mercado_pago_access_token: String::new(),
            mercado_pago_webhook_secret: String::new(),
            billing_uf_clp_rate: 38_500,
            public_base_url: "https://app.otecaldia.cl".to_owned(),
        }
    }

    #[test]
    fn parses_multiple_cookies_cleanly() {
        let mut h = HeaderMap::new();
        h.insert(
            axum::http::header::COOKIE,
            "foo=1; otec_access_token=jwt.abc.123; otec_refresh_token=ref456"
                .parse()
                .unwrap(),
        );
        assert_eq!(
            extract_cookie(&h, ACCESS_COOKIE_NAME).as_deref(),
            Some("jwt.abc.123")
        );
        assert_eq!(
            extract_cookie(&h, REFRESH_COOKIE_NAME).as_deref(),
            Some("ref456")
        );
        assert_eq!(extract_cookie(&h, "missing"), None);
    }

    #[test]
    fn enforces_csrf_origin_and_custom_header_on_cookie_mutations() {
        let cfg = test_config();

        // Legitimate same-origin POST with X-Requested-With -> Ok
        let (parts_ok, _) = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/courses")
            .header("origin", "https://app.otecaldia.cl")
            .header("x-requested-with", "XMLHttpRequest")
            .body(())
            .unwrap()
            .into_parts();
        assert!(enforce_cookie_csrf(&parts_ok, &cfg).is_ok());

        // Foreign Origin -> Forbidden
        let (parts_evil_origin, _) = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/courses")
            .header("origin", "https://evil.example.com")
            .header("x-requested-with", "XMLHttpRequest")
            .body(())
            .unwrap()
            .into_parts();
        assert!(matches!(
            enforce_cookie_csrf(&parts_evil_origin, &cfg),
            Err(ApiError::Forbidden)
        ));

        // Form-urlencoded POST without custom header -> Forbidden
        let (parts_form, _) = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/courses")
            .header("content-type", "application/x-www-form-urlencoded")
            .body(())
            .unwrap()
            .into_parts();
        assert!(matches!(
            enforce_cookie_csrf(&parts_form, &cfg),
            Err(ApiError::Forbidden)
        ));
    }
}
