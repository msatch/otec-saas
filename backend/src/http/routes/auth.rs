//! HTTP routes for Google OAuth 2.0 / OIDC login, BFF `HttpOnly` JWT session cookies,
//! single-use nonce issuance, token rotation, logout revocation, and trial OTEC creation.

use std::sync::Arc;

use axum::extract::State;
use axum::http::request::Parts;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use chrono::Utc;
use serde_json::{json, Value};

use crate::app::AppState;
use crate::application::auth::{
    IssuedSession, ACCESS_TOKEN_TTL_SECS, OAUTH_NONCE_TTL_SECS, REFRESH_TOKEN_TTL_SECS,
};
use crate::domain::entities::{
    BootstrapOrganizationInput, GoogleLoginInput, UpdateUserProfileInput,
};
use crate::domain::jwt::verify_hs256_jwt;
use crate::http::error::ApiError;
use crate::http::middleware::{
    enforce_cookie_csrf, extract_cookie, parse_requested_org_id, AuthenticatedUser,
    ACCESS_COOKIE_NAME, NONCE_COOKIE_NAME, REFRESH_COOKIE_NAME,
};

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

fn build_cookie(
    name: &str,
    value: &str,
    path: &str,
    max_age_secs: i64,
    secure: bool,
) -> Option<HeaderValue> {
    let secure_attr = if secure { "; Secure" } else { "" };
    let formatted = format!(
        "{name}={value}; Path={path}; Max-Age={max_age_secs}; HttpOnly; SameSite=Lax{secure_attr}"
    );
    HeaderValue::from_str(&formatted).ok()
}

fn append_cookie(headers: &mut HeaderMap, cookie: Option<HeaderValue>) {
    if let Some(val) = cookie {
        headers.append(header::SET_COOKIE, val);
    }
}

fn session_into_response(
    status: StatusCode,
    issued: IssuedSession,
    secure_cookies: bool,
    clear_nonce: bool,
) -> Response {
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store, max-age=0"),
    );
    append_cookie(
        &mut headers,
        build_cookie(
            ACCESS_COOKIE_NAME,
            &issued.access_token,
            "/",
            ACCESS_TOKEN_TTL_SECS,
            secure_cookies,
        ),
    );
    append_cookie(
        &mut headers,
        build_cookie(
            REFRESH_COOKIE_NAME,
            &issued.refresh_token,
            "/api/v1/auth",
            REFRESH_TOKEN_TTL_SECS,
            secure_cookies,
        ),
    );
    if clear_nonce {
        append_cookie(
            &mut headers,
            build_cookie(NONCE_COOKIE_NAME, "", "/api/v1/auth", 0, secure_cookies),
        );
    }
    (status, headers, Json(json!({ "data": issued.response }))).into_response()
}

/// `POST /api/v1/auth/nonce` — issues a server-bound cryptographic nonce for Google Identity Services.
async fn issue_nonce(State(s): Shared, parts: Parts) -> Result<Response, ApiError> {
    enforce_cookie_csrf(&parts, &s.config)?;
    let client_ip = extract_client_ip(&parts.headers);
    let (raw_nonce, body) = s.auth.issue_nonce(&client_ip).await?;
    let secure = s.config.environment != "local";

    let mut headers = HeaderMap::new();
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store, max-age=0"),
    );
    append_cookie(
        &mut headers,
        build_cookie(
            NONCE_COOKIE_NAME,
            &raw_nonce,
            "/api/v1/auth",
            OAUTH_NONCE_TTL_SECS,
            secure,
        ),
    );
    Ok((StatusCode::OK, headers, Json(json!({ "data": body }))).into_response())
}

/// `POST /api/v1/auth/google` — verifies a Google RS256 ID token + nonce and sets `HttpOnly` JWT cookies.
async fn google_login(
    State(s): Shared,
    parts: Parts,
    Json(input): Json<GoogleLoginInput>,
) -> Result<Response, ApiError> {
    enforce_cookie_csrf(&parts, &s.config)?;
    let client_ip = extract_client_ip(&parts.headers);
    let raw_nonce = extract_cookie(&parts.headers, NONCE_COOKIE_NAME);
    let g_csrf = extract_cookie(&parts.headers, "g_csrf_token");
    let requested_org = parse_requested_org_id(&parts)?;

    let issued = s
        .auth
        .authenticate_with_google(
            input,
            raw_nonce.as_deref(),
            g_csrf.as_deref(),
            requested_org,
            &client_ip,
        )
        .await?;

    let secure = s.config.environment != "local";
    Ok(session_into_response(StatusCode::OK, issued, secure, true))
}

/// `POST /api/v1/auth/refresh` — rotates the single-use `otec_refresh_token` cookie and renews `otec_access_token`.
async fn refresh_session(State(s): Shared, parts: Parts) -> Result<Response, ApiError> {
    enforce_cookie_csrf(&parts, &s.config)?;
    let client_ip = extract_client_ip(&parts.headers);
    let raw_refresh = extract_cookie(&parts.headers, REFRESH_COOKIE_NAME);
    let requested_org = parse_requested_org_id(&parts)?;

    let issued = s
        .auth
        .refresh_session(raw_refresh.as_deref(), requested_org, &client_ip)
        .await?;

    let secure = s.config.environment != "local";
    Ok(session_into_response(StatusCode::OK, issued, secure, false))
}

/// `POST /api/v1/auth/logout` — revokes refresh & access tokens in DynamoDB and clears auth cookies.
async fn logout(State(s): Shared, parts: Parts) -> Result<Response, ApiError> {
    enforce_cookie_csrf(&parts, &s.config)?;
    let raw_refresh = extract_cookie(&parts.headers, REFRESH_COOKIE_NAME);

    // Best-effort extraction of active access token JTI (from Bearer header or cookie) for immediate revocation.
    let raw_access = parts
        .headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(str::to_owned)
        .or_else(|| extract_cookie(&parts.headers, ACCESS_COOKIE_NAME));

    let access_jti = raw_access.as_deref().and_then(|tok| {
        verify_hs256_jwt(
            tok,
            &s.config.jwt_secret,
            &s.config.jwt_issuer,
            &s.config.jwt_audience,
            Utc::now().timestamp(),
        )
        .ok()
        .and_then(|c| c.jti)
    });

    s.auth
        .logout(raw_refresh.as_deref(), access_jti.as_deref())
        .await?;

    let secure = s.config.environment != "local";
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store, max-age=0"),
    );
    append_cookie(
        &mut headers,
        build_cookie(ACCESS_COOKIE_NAME, "", "/", 0, secure),
    );
    append_cookie(
        &mut headers,
        build_cookie(REFRESH_COOKIE_NAME, "", "/api/v1/auth", 0, secure),
    );
    append_cookie(
        &mut headers,
        build_cookie(NONCE_COOKIE_NAME, "", "/api/v1/auth", 0, secure),
    );

    Ok((
        StatusCode::OK,
        headers,
        Json(json!({ "data": { "ok": true } })),
    )
        .into_response())
}

/// `GET /api/v1/auth/me` (and `/api/v1/me`) — returns authenticated user profile + linked OTECs.
async fn me(State(s): Shared, user: AuthenticatedUser) -> Result<Json<Value>, ApiError> {
    let preferred_org = user.requested_org_id.or(user.claims_org_id);
    let session = s.auth.get_session(user.user_id, preferred_org).await?;
    Ok(Json(json!({ "data": session })))
}

/// `PATCH /api/v1/profile` — updates the signed-in user's personal profile & onboarding intent.
async fn update_profile(
    State(s): Shared,
    user: AuthenticatedUser,
    Json(input): Json<UpdateUserProfileInput>,
) -> Result<Json<Value>, ApiError> {
    let _updated = s.auth.update_profile(user.user_id, input).await?;
    let preferred_org = user.requested_org_id.or(user.claims_org_id);
    let session = s.auth.get_session(user.user_id, preferred_org).await?;
    Ok(Json(json!({ "data": session })))
}

/// `POST /api/v1/auth/bootstrap-organization` — provisions a new OTEC for a signed-in user.
async fn bootstrap_organization(
    State(s): Shared,
    user: AuthenticatedUser,
    Json(input): Json<BootstrapOrganizationInput>,
) -> Result<Response, ApiError> {
    let issued = s.auth.bootstrap_organization(user.user_id, input).await?;
    let secure = s.config.environment != "local";
    Ok(session_into_response(
        StatusCode::CREATED,
        issued,
        secure,
        false,
    ))
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/auth/nonce", post(issue_nonce))
        .route("/api/v1/auth/google", post(google_login))
        .route("/api/v1/auth/refresh", post(refresh_session))
        .route("/api/v1/auth/logout", post(logout))
        .route("/api/v1/auth/me", get(me))
        .route("/api/v1/me", get(me))
        .route("/api/v1/profile", get(me).patch(update_profile))
        .route(
            "/api/v1/auth/bootstrap-organization",
            post(bootstrap_organization),
        )
}
