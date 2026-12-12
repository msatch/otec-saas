//! Application service for Google OAuth 2.0 / OIDC login, BFF HS256 JWT sessions,
//! single-use nonce & rotating refresh tokens, server-side revocation, and trial OTEC bootstrap.

use std::sync::Arc;

use chrono::{Duration, Utc};
use rand::rngs::OsRng;
use rand::RngCore;
use serde_json::json;
use uuid::Uuid;

use crate::adapters::dynamodb::hash_token;
use crate::application::AuditTrailService;
use crate::config::AppConfig;
use crate::domain::audit::AuditEvent;
use crate::domain::billing::constant_time_eq;
use crate::domain::entities::{
    AuthNonceResponse, AuthSessionResponse, AuthenticatedUserProfile, BootstrapOrganizationInput,
    GoogleLoginInput, Organization, TokenKind, TokenRecord, UpdateUserProfileInput,
};
use crate::domain::jwt::{sign_hs256_jwt, verify_google_rs256_id_token, IssueJwtParams, JwtError};
use crate::domain::rut::Rut;
use crate::domain::tenant::Role;
use crate::ports::{
    AuthRepository, GoogleJwksProvider, IdempotencyClaim, IdempotencyStore, PortError, PortResult,
    RateLimiter, TokenStore,
};

pub const ACCESS_TOKEN_TTL_SECS: i64 = 15 * 60; // 15 minutes
pub const REFRESH_TOKEN_TTL_SECS: i64 = 7 * 24 * 60 * 60; // 7 days
pub const OAUTH_NONCE_TTL_SECS: i64 = 10 * 60; // 10 minutes
const MAX_BOOTSTRAP_ORGS_PER_USER: usize = 10;

#[derive(Clone)]
pub struct AuthConfig {
    pub jwt_issuer: String,
    pub jwt_audience: String,
    pub jwt_secret: String,
    pub google_client_id: String,
    pub google_allowed_hd: Option<String>,
    pub dev_auth: bool,
}

impl From<&AppConfig> for AuthConfig {
    fn from(cfg: &AppConfig) -> Self {
        let hd = cfg.google_allowed_hd.trim();
        Self {
            jwt_issuer: cfg.jwt_issuer.clone(),
            jwt_audience: cfg.jwt_audience.clone(),
            jwt_secret: cfg.jwt_secret.clone(),
            google_client_id: cfg.google_client_id.clone(),
            google_allowed_hd: if hd.is_empty() {
                None
            } else {
                Some(hd.to_lowercase())
            },
            dev_auth: cfg.dev_auth,
        }
    }
}

pub struct IssuedSession {
    pub response: AuthSessionResponse,
    pub access_token: String,
    pub refresh_token: String,
}

fn generate_csprng_hex_256() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

fn revoked_jti_key(jti: &str) -> String {
    hash_token(&format!("revoked_jti:{jti}"))
}

/// Generates a URL-safe slug (`^[a-z0-9-]{2,63}$`) from an OTEC legal/brand name.
pub fn slugify_otec_name(name: &str, suffix: Option<&str>) -> String {
    let mut out = String::with_capacity(48);
    let mut prev_dash = false;
    for ch in name.chars() {
        let mapped = match ch {
            'á' | 'à' | 'ä' | 'â' | 'Á' | 'À' | 'Ä' | 'Â' => Some('a'),
            'é' | 'è' | 'ë' | 'ê' | 'É' | 'È' | 'Ë' | 'Ê' => Some('e'),
            'í' | 'ì' | 'ï' | 'î' | 'Í' | 'Ì' | 'Ï' | 'Î' => Some('i'),
            'ó' | 'ò' | 'ö' | 'ô' | 'Ó' | 'Ò' | 'Ö' | 'Ô' => Some('o'),
            'ú' | 'ù' | 'ü' | 'û' | 'Ú' | 'Ù' | 'Ü' | 'Û' => Some('u'),
            'ñ' | 'Ñ' => Some('n'),
            c if c.is_ascii_alphanumeric() => Some(c.to_ascii_lowercase()),
            _ => None,
        };
        if let Some(c) = mapped {
            out.push(c);
            prev_dash = false;
        } else if !out.is_empty() && !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }
    let mut base = out.trim_matches('-').to_owned();
    if base.len() < 2 {
        base = "otec".to_owned();
    }
    if let Some(sfx) = suffix.filter(|s| !s.is_empty()) {
        let max_base = 63usize.saturating_sub(sfx.len() + 1).max(2);
        let truncated: String = base.chars().take(max_base).collect();
        format!("{}-{sfx}", truncated.trim_end_matches('-'))
    } else {
        let truncated: String = base.chars().take(63).collect();
        truncated.trim_end_matches('-').to_owned()
    }
}

pub struct AuthService {
    repo: Arc<dyn AuthRepository>,
    jwks: Arc<dyn GoogleJwksProvider>,
    tokens: Arc<dyn TokenStore>,
    idempotency: Arc<dyn IdempotencyStore>,
    rate_limiter: Arc<dyn RateLimiter>,
    audit: Arc<AuditTrailService>,
    cfg: AuthConfig,
}

impl AuthService {
    pub fn new(
        repo: Arc<dyn AuthRepository>,
        jwks: Arc<dyn GoogleJwksProvider>,
        tokens: Arc<dyn TokenStore>,
        idempotency: Arc<dyn IdempotencyStore>,
        rate_limiter: Arc<dyn RateLimiter>,
        audit: Arc<AuditTrailService>,
        cfg: AuthConfig,
    ) -> Self {
        Self {
            repo,
            jwks,
            tokens,
            idempotency,
            rate_limiter,
            audit,
            cfg,
        }
    }

    /// Issues a cryptographic 256-bit `raw_nonce` (for an `HttpOnly` cookie) and returns its
    /// SHA-256 hex digest (`nonce`) to embed in the Google Identity Services request.
    pub async fn issue_nonce(&self, client_ip: &str) -> PortResult<(String, AuthNonceResponse)> {
        self.rate_limiter
            .check_and_increment("auth_nonce", client_ip, 30, 5)
            .await?;
        let raw_nonce = generate_csprng_hex_256();
        let nonce_hash = hash_token(&raw_nonce);
        Ok((
            raw_nonce,
            AuthNonceResponse {
                nonce: nonce_hash,
                google_client_id: self.cfg.google_client_id.clone(),
                dev_auth_enabled: self.cfg.dev_auth,
            },
        ))
    }

    /// Verifies a Google Identity Services credential, prevents replay via server-cookie nonce +
    /// DynamoDB single-use claim, upserts the user, auto-links pending invites, and issues session tokens.
    pub async fn authenticate_with_google(
        &self,
        input: GoogleLoginInput,
        raw_nonce_cookie: Option<&str>,
        g_csrf_cookie: Option<&str>,
        requested_org_id: Option<Uuid>,
        client_ip: &str,
    ) -> PortResult<IssuedSession> {
        self.rate_limiter
            .check_and_increment("auth_google", client_ip, 20, 5)
            .await?;

        if self.cfg.google_client_id.trim().is_empty() {
            return Err(PortError::Unavailable(
                "GOOGLE_CLIENT_ID not configured".to_owned(),
            ));
        }

        // Optional GIS redirect-mode double-submit CSRF cookie check.
        if let Some(csrf_body) = input
            .g_csrf_token
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let csrf_cookie = g_csrf_cookie
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or(PortError::Unauthorized)?;
            if !constant_time_eq(csrf_body.as_bytes(), csrf_cookie.as_bytes()) {
                return Err(PortError::Unauthorized);
            }
        }

        let raw_nonce = raw_nonce_cookie
            .map(str::trim)
            .filter(|s| s.len() >= 32)
            .ok_or(PortError::Unauthorized)?;
        let expected_nonce = hash_token(raw_nonce);

        let now_ts = Utc::now().timestamp();
        let jwks = self.jwks.fetch_jwks(false).await?;
        let google_claims = match verify_google_rs256_id_token(
            &input.credential,
            &jwks,
            &self.cfg.google_client_id,
            Some(&expected_nonce),
            self.cfg.google_allowed_hd.as_deref(),
            now_ts,
        ) {
            Ok(c) => c,
            Err(JwtError::UnknownKeyId) => {
                // Google rotated signing keys: force one JWKS refresh and re-verify.
                let refreshed = self.jwks.fetch_jwks(true).await?;
                verify_google_rs256_id_token(
                    &input.credential,
                    &refreshed,
                    &self.cfg.google_client_id,
                    Some(&expected_nonce),
                    self.cfg.google_allowed_hd.as_deref(),
                    now_ts,
                )
                .map_err(map_jwt_err)?
            }
            Err(e) => return Err(map_jwt_err(e)),
        };

        // Single-use nonce enforcement: reject any replay of the same ID token / nonce.
        let nonce_claim = self
            .idempotency
            .try_claim(
                "google_oauth_nonce",
                &expected_nonce,
                &json!({ "sub": google_claims.sub }),
                OAUTH_NONCE_TTL_SECS,
            )
            .await?;
        if matches!(nonce_claim, IdempotencyClaim::AlreadyExists(_)) {
            return Err(PortError::Unauthorized);
        }

        let user = self.repo.authenticate_google_user(&google_claims).await?;
        let organizations = self.repo.list_user_organizations(user.id).await?;
        let session = self
            .mint_session(user, organizations, requested_org_id)
            .await?;

        if let Some(org_id) = session.response.active_organization_id {
            let _ = self
                .audit
                .record(AuditEvent::new(
                    org_id,
                    5,
                    "auth.google_login",
                    Some(session.response.user.id),
                    "user",
                    &session.response.user.id.to_string(),
                    json!({ "provider": "google" }),
                ))
                .await;
        }

        Ok(session)
    }

    /// Rotates a valid single-use refresh token and mints a fresh 15-minute access JWT.
    pub async fn refresh_session(
        &self,
        raw_refresh_token: Option<&str>,
        requested_org_id: Option<Uuid>,
        client_ip: &str,
    ) -> PortResult<IssuedSession> {
        self.rate_limiter
            .check_and_increment("auth_refresh", client_ip, 30, 5)
            .await?;

        let raw = raw_refresh_token
            .map(str::trim)
            .filter(|t| t.len() >= 32)
            .ok_or(PortError::Unauthorized)?;
        let token_hash = hash_token(raw);

        let record = self
            .tokens
            .get(&token_hash)
            .await?
            .ok_or(PortError::Unauthorized)?;
        if record.kind != TokenKind::RefreshSession {
            return Err(PortError::Unauthorized);
        }

        // Single-use rotation: atomically mark this refresh token consumed.
        let rotation_claim = self
            .idempotency
            .try_claim(
                "revoked_refresh_token",
                &token_hash,
                &json!({ "revoked_at": Utc::now().to_rfc3339() }),
                REFRESH_TOKEN_TTL_SECS,
            )
            .await?;
        if matches!(rotation_claim, IdempotencyClaim::AlreadyExists(_)) {
            return Err(PortError::Unauthorized);
        }

        let user_id = Uuid::parse_str(&record.subject_id).map_err(|_| PortError::Unauthorized)?;
        let user = self
            .repo
            .get_user_by_id(user_id)
            .await?
            .ok_or(PortError::Unauthorized)?;
        let organizations = self.repo.list_user_organizations(user.id).await?;
        let preferred_org = requested_org_id.or({
            if record.organization_id.is_nil() {
                None
            } else {
                Some(record.organization_id)
            }
        });

        self.mint_session(user, organizations, preferred_org).await
    }

    /// Revokes both the opaque refresh token and the active access JWT `jti` on explicit logout.
    pub async fn logout(
        &self,
        raw_refresh_token: Option<&str>,
        access_jti: Option<&str>,
    ) -> PortResult<()> {
        if let Some(raw) = raw_refresh_token.map(str::trim).filter(|t| !t.is_empty()) {
            let token_hash = hash_token(raw);
            let _ = self
                .idempotency
                .try_claim(
                    "revoked_refresh_token",
                    &token_hash,
                    &json!({ "logout": true }),
                    REFRESH_TOKEN_TTL_SECS,
                )
                .await;
        }

        if let Some(jti) = access_jti.map(str::trim).filter(|j| !j.is_empty()) {
            let record = TokenRecord {
                kind: TokenKind::RevokedAccessJti,
                organization_id: Uuid::nil(),
                subject_id: jti.to_owned(),
                pin_hash: None,
                expires_at: Some(Utc::now() + Duration::seconds(ACCESS_TOKEN_TTL_SECS + 60)),
            };
            match self.tokens.put(&revoked_jti_key(jti), &record).await {
                Ok(()) | Err(PortError::Conflict(_)) => {}
                Err(e) => return Err(e),
            }
        }
        Ok(())
    }

    /// Read-only check returning `true` if `jti` was explicitly revoked via `logout`.
    pub async fn is_jti_revoked(&self, jti: &str) -> PortResult<bool> {
        let trimmed = jti.trim();
        if trimmed.is_empty() {
            return Ok(false);
        }
        let rec = self.tokens.get(&revoked_jti_key(trimmed)).await?;
        Ok(rec.is_some_and(|r| r.kind == TokenKind::RevokedAccessJti))
    }

    /// Returns the authenticated user's profile and linked OTECs (`GET /api/v1/auth/me`).
    pub async fn get_session(
        &self,
        user_id: Uuid,
        requested_org_id: Option<Uuid>,
    ) -> PortResult<AuthSessionResponse> {
        let user = match self.repo.get_user_by_id(user_id).await? {
            Some(u) => u,
            None if self.cfg.dev_auth => AuthenticatedUserProfile {
                id: user_id,
                email: "dev@otecaldia.local".to_owned(),
                full_name: Some("Usuario Desarrollo".to_owned()),
                avatar_url: None,
                hosted_domain: None,
                phone: None,
                onboarding_intent: Some("otec_owner".to_owned()),
                notification_prefs: json!({ "email_reminders": true }),
            },
            None => return Err(PortError::Unauthorized),
        };
        let organizations = self.repo.list_user_organizations(user_id).await?;
        let active_org = select_active_org(&organizations, requested_org_id);
        let is_consultant_intent = user.onboarding_intent.as_deref() == Some("consultant");
        Ok(AuthSessionResponse {
            user,
            needs_organization_setup: organizations.is_empty() && !is_consultant_intent,
            active_organization_id: active_org.map(|o| o.id),
            organizations,
            expires_in_seconds: ACCESS_TOKEN_TTL_SECS,
        })
    }

    /// Updates the authenticated user's personal profile (works even with 0 linked OTECs).
    pub async fn update_profile(
        &self,
        user_id: Uuid,
        input: UpdateUserProfileInput,
    ) -> PortResult<AuthenticatedUserProfile> {
        if let Some(ref name) = input.full_name {
            let trimmed = name.trim();
            if trimmed.len() < 2 || trimmed.len() > 120 {
                return Err(PortError::Validation(
                    "Tu nombre debe tener entre 2 y 120 caracteres.".to_owned(),
                ));
            }
        }
        if let Some(ref phone) = input.phone {
            if phone.trim().len() > 32 {
                return Err(PortError::Validation(
                    "El teléfono no puede superar 32 caracteres.".to_owned(),
                ));
            }
        }
        if let Some(ref intent) = input.onboarding_intent {
            if !matches!(intent.trim(), "otec_owner" | "consultant") {
                return Err(PortError::Validation(
                    "onboarding_intent debe ser 'otec_owner' o 'consultant'.".to_owned(),
                ));
            }
        }
        self.repo.update_user_profile(user_id, &input).await
    }

    /// Provisions a new 14-day trial OTEC for an authenticated user (`owner` role) and mints a
    /// tenant-scoped session.
    pub async fn bootstrap_organization(
        &self,
        user_id: Uuid,
        input: BootstrapOrganizationInput,
    ) -> PortResult<IssuedSession> {
        let user = self
            .repo
            .get_user_by_id(user_id)
            .await?
            .ok_or(PortError::Unauthorized)?;

        let existing_orgs = self.repo.list_user_organizations(user_id).await?;
        if existing_orgs.len() >= MAX_BOOTSTRAP_ORGS_PER_USER {
            return Err(PortError::Validation(
                "Has alcanzado el máximo de organizaciones permitidas por cuenta.".to_owned(),
            ));
        }

        let legal_name = input.legal_name.trim().to_owned();
        if legal_name.len() < 3 || legal_name.len() > 160 {
            return Err(PortError::Validation(
                "La razón social del OTEC debe tener entre 3 y 160 caracteres.".to_owned(),
            ));
        }

        let parsed_rut = Rut::parse(&input.rut).map_err(|_| {
            PortError::Validation("El RUT del OTEC no es válido (ej: 76.123.456-0).".to_owned())
        })?;
        let formatted_rut = parsed_rut.formatted();

        let brand_name = input
            .brand_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        if brand_name.as_ref().is_some_and(|b| b.len() > 120) {
            return Err(PortError::Validation(
                "El nombre de fantasía no puede superar 120 caracteres.".to_owned(),
            ));
        }

        let sence_code = input
            .sence_code
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        if sence_code.as_ref().is_some_and(|c| c.len() > 40) {
            return Err(PortError::Validation(
                "El código SENCE no puede superar 40 caracteres.".to_owned(),
            ));
        }

        let slug_source = brand_name.as_deref().unwrap_or(&legal_name);
        let primary_slug = slugify_otec_name(slug_source, None);

        let created = match self
            .repo
            .bootstrap_organization(
                user.id,
                &primary_slug,
                &legal_name,
                brand_name.as_deref(),
                &formatted_rut,
                sence_code.as_deref(),
            )
            .await
        {
            Ok(org) => org,
            Err(PortError::Conflict(_)) => {
                // Retry once with a random suffix in case the collision was on `slug` rather than `rut`.
                let suffix = &generate_csprng_hex_256()[..6];
                let fallback_slug = slugify_otec_name(slug_source, Some(suffix));
                self.repo
                    .bootstrap_organization(
                        user.id,
                        &fallback_slug,
                        &legal_name,
                        brand_name.as_deref(),
                        &formatted_rut,
                        sence_code.as_deref(),
                    )
                    .await
                    .map_err(|e| match e {
                        PortError::Conflict(_) => PortError::Conflict(
                            "Ya existe un OTEC registrado con este RUT.".to_owned(),
                        ),
                        other => other,
                    })?
            }
            Err(other) => return Err(other),
        };

        let _ = self
            .audit
            .record(AuditEvent::new(
                created.id,
                4,
                "organization.bootstrapped",
                Some(user.id),
                "organization",
                &created.id.to_string(),
                json!({
                    "legal_name": created.legal_name,
                    "rut": created.rut,
                    "plan": created.plan,
                }),
            ))
            .await;

        let organizations = self.repo.list_user_organizations(user.id).await?;
        self.mint_session(user, organizations, Some(created.id))
            .await
    }

    async fn mint_session(
        &self,
        user: AuthenticatedUserProfile,
        organizations: Vec<Organization>,
        preferred_org_id: Option<Uuid>,
    ) -> PortResult<IssuedSession> {
        let now = Utc::now();
        let now_ts = now.timestamp();
        let exp_ts = now_ts + ACCESS_TOKEN_TTL_SECS;
        let jti = ulid::Ulid::new().to_string();

        let active_org = select_active_org(&organizations, preferred_org_id);
        let active_org_id = active_org.map(|o| o.id);
        let active_role = active_org.and_then(|o| Role::parse(&o.role));

        let access_token = sign_hs256_jwt(
            &self.cfg.jwt_secret,
            &IssueJwtParams {
                user_id: user.id,
                organization_id: active_org_id,
                role: active_role,
                issuer: &self.cfg.jwt_issuer,
                audience: &self.cfg.jwt_audience,
                jti: &jti,
                issued_at: now_ts,
                expires_at: exp_ts,
            },
        )
        .map_err(|_| {
            PortError::Unavailable("AUTH_JWT_SECRET not configured for session signing".to_owned())
        })?;

        let raw_refresh = generate_csprng_hex_256();
        let refresh_hash = hash_token(&raw_refresh);
        let refresh_record = TokenRecord {
            kind: TokenKind::RefreshSession,
            organization_id: active_org_id.unwrap_or_else(Uuid::nil),
            subject_id: user.id.to_string(),
            pin_hash: None,
            expires_at: Some(now + Duration::seconds(REFRESH_TOKEN_TTL_SECS)),
        };
        self.tokens.put(&refresh_hash, &refresh_record).await?;

        let is_consultant_intent = user.onboarding_intent.as_deref() == Some("consultant");
        Ok(IssuedSession {
            response: AuthSessionResponse {
                user,
                needs_organization_setup: organizations.is_empty() && !is_consultant_intent,
                active_organization_id: active_org_id,
                organizations,
                expires_in_seconds: ACCESS_TOKEN_TTL_SECS,
            },
            access_token,
            refresh_token: raw_refresh,
        })
    }
}

fn select_active_org(
    organizations: &[Organization],
    preferred: Option<Uuid>,
) -> Option<&Organization> {
    if let Some(pref_id) = preferred {
        if let Some(found) = organizations.iter().find(|o| o.id == pref_id) {
            return Some(found);
        }
    }
    organizations.first()
}

fn map_jwt_err(err: JwtError) -> PortError {
    match err {
        JwtError::UnauthorizedHostedDomain => PortError::Forbidden,
        JwtError::ClientIdNotConfigured | JwtError::SecretNotConfigured => {
            PortError::Unavailable(err.to_string())
        }
        _ => PortError::Unauthorized,
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use async_trait::async_trait;
    use rsa::pkcs1v15::SigningKey;
    use rsa::signature::{SignatureEncoding, Signer};
    use rsa::traits::PublicKeyParts;
    use rsa::RsaPrivateKey;
    use sha2::Sha256;

    use super::*;
    use crate::domain::jwt::{
        base64url_encode, verify_hs256_jwt, GoogleIdClaims, GoogleJwk, GoogleJwks,
    };
    use crate::ports::AuditEventStore;

    struct FakeJwksProvider {
        initial: GoogleJwks,
        rotated: GoogleJwks,
        calls: Mutex<u32>,
    }

    #[async_trait]
    impl GoogleJwksProvider for FakeJwksProvider {
        async fn fetch_jwks(&self, force_refresh: bool) -> PortResult<GoogleJwks> {
            let mut c = self.calls.lock().unwrap();
            *c += 1;
            if force_refresh {
                Ok(self.rotated.clone())
            } else {
                Ok(self.initial.clone())
            }
        }
    }

    #[derive(Default)]
    struct FakeAuthRepo {
        users: Mutex<HashMap<Uuid, AuthenticatedUserProfile>>,
        by_sub: Mutex<HashMap<String, Uuid>>,
        orgs: Mutex<HashMap<Uuid, Vec<Organization>>>,
    }

    #[async_trait]
    impl AuthRepository for FakeAuthRepo {
        async fn authenticate_google_user(
            &self,
            claims: &GoogleIdClaims,
        ) -> PortResult<AuthenticatedUserProfile> {
            let mut by_sub = self.by_sub.lock().unwrap();
            let mut users = self.users.lock().unwrap();
            let id = *by_sub
                .entry(claims.sub.clone())
                .or_insert_with(Uuid::new_v4);
            let profile = AuthenticatedUserProfile {
                id,
                email: claims.email.clone(),
                full_name: claims.full_name.clone(),
                avatar_url: claims.picture.clone(),
                hosted_domain: claims.hosted_domain.clone(),
                phone: None,
                onboarding_intent: None,
                notification_prefs: json!({ "email_reminders": true }),
            };
            users.insert(id, profile.clone());
            Ok(profile)
        }

        async fn get_user_by_id(
            &self,
            user_id: Uuid,
        ) -> PortResult<Option<AuthenticatedUserProfile>> {
            Ok(self.users.lock().unwrap().get(&user_id).cloned())
        }

        async fn update_user_profile(
            &self,
            user_id: Uuid,
            input: &UpdateUserProfileInput,
        ) -> PortResult<AuthenticatedUserProfile> {
            let mut users = self.users.lock().unwrap();
            let user = users.get_mut(&user_id).ok_or(PortError::Unauthorized)?;
            if let Some(ref name) = input.full_name {
                user.full_name = Some(name.trim().to_owned());
            }
            if let Some(ref phone) = input.phone {
                let trimmed = phone.trim();
                user.phone = if trimmed.is_empty() {
                    None
                } else {
                    Some(trimmed.to_owned())
                };
            }
            if let Some(ref intent) = input.onboarding_intent {
                user.onboarding_intent = Some(intent.trim().to_owned());
            }
            if let Some(ref prefs) = input.notification_prefs {
                user.notification_prefs = prefs.clone();
            }
            Ok(user.clone())
        }

        async fn list_user_organizations(&self, user_id: Uuid) -> PortResult<Vec<Organization>> {
            Ok(self
                .orgs
                .lock()
                .unwrap()
                .get(&user_id)
                .cloned()
                .unwrap_or_default())
        }

        async fn bootstrap_organization(
            &self,
            user_id: Uuid,
            slug: &str,
            legal_name: &str,
            brand_name: Option<&str>,
            rut: &str,
            sence_code: Option<&str>,
        ) -> PortResult<Organization> {
            let org = Organization {
                id: Uuid::new_v4(),
                slug: slug.to_owned(),
                legal_name: legal_name.to_owned(),
                brand_name: brand_name.map(str::to_owned),
                rut: rut.to_owned(),
                sence_code: sence_code.map(str::to_owned),
                role: "owner".to_owned(),
                plan: "trial".to_owned(),
                plan_status: "trialing".to_owned(),
            };
            self.orgs
                .lock()
                .unwrap()
                .entry(user_id)
                .or_default()
                .push(org.clone());
            Ok(org)
        }
    }

    #[derive(Default)]
    struct FakeTokens(Mutex<HashMap<String, TokenRecord>>);

    #[async_trait]
    impl TokenStore for FakeTokens {
        async fn put(&self, token_hash: &str, record: &TokenRecord) -> PortResult<()> {
            let mut m = self.0.lock().unwrap();
            if m.contains_key(token_hash) {
                return Err(PortError::Conflict("exists".to_owned()));
            }
            m.insert(token_hash.to_owned(), record.clone());
            Ok(())
        }

        async fn get(&self, token_hash: &str) -> PortResult<Option<TokenRecord>> {
            Ok(self.0.lock().unwrap().get(token_hash).cloned())
        }
    }

    #[derive(Default)]
    struct FakeIdempotency(Mutex<HashMap<String, serde_json::Value>>);

    #[async_trait]
    impl IdempotencyStore for FakeIdempotency {
        async fn try_claim(
            &self,
            scope: &str,
            key: &str,
            payload: &serde_json::Value,
            _ttl_seconds: i64,
        ) -> PortResult<IdempotencyClaim> {
            let k = format!("{scope}#{key}");
            let mut m = self.0.lock().unwrap();
            if let Some(v) = m.get(&k) {
                return Ok(IdempotencyClaim::AlreadyExists(Some(v.clone())));
            }
            m.insert(k, payload.clone());
            Ok(IdempotencyClaim::Claimed)
        }
    }

    struct NoopRateLimiter;

    #[async_trait]
    impl RateLimiter for NoopRateLimiter {
        async fn check_and_increment(
            &self,
            _scope: &str,
            _key: &str,
            _max_requests: u32,
            _window_minutes: i64,
        ) -> PortResult<()> {
            Ok(())
        }
    }

    #[derive(Default)]
    struct FakeAudit(Mutex<Vec<AuditEvent>>);

    #[async_trait]
    impl AuditEventStore for FakeAudit {
        async fn append(&self, event: &AuditEvent) -> PortResult<()> {
            self.0.lock().unwrap().push(event.clone());
            Ok(())
        }

        async fn list_recent(&self, _org: Uuid, _limit: i32) -> PortResult<Vec<AuditEvent>> {
            Ok(self.0.lock().unwrap().clone())
        }

        async fn list_by_clause(
            &self,
            _org: Uuid,
            _clause_ref: u8,
            _limit: i32,
        ) -> PortResult<Vec<AuditEvent>> {
            Ok(vec![])
        }
    }

    fn sign_google_token(
        priv_key: &RsaPrivateKey,
        kid: &str,
        client_id: &str,
        nonce: &str,
    ) -> (String, GoogleJwks) {
        let now_ts = Utc::now().timestamp();
        let header = json!({ "alg": "RS256", "kid": kid, "typ": "JWT" });
        let payload = json!({
            "iss": "https://accounts.google.com",
            "aud": client_id,
            "sub": "google-user-999",
            "email": "coordinadora@gmail.com",
            "email_verified": true,
            "name": "Camila Soto",
            "picture": "https://lh3.googleusercontent.com/a/camila",
            "nonce": nonce,
            "iat": now_ts - 5,
            "exp": now_ts + 3600,
        });
        let h = base64url_encode(header.to_string().as_bytes());
        let p = base64url_encode(payload.to_string().as_bytes());
        let signing_input = format!("{h}.{p}");
        let signing_key = SigningKey::<Sha256>::new(priv_key.clone());
        let sig = signing_key.sign(signing_input.as_bytes());
        let s = base64url_encode(&sig.to_bytes());

        let pub_key = priv_key.to_public_key();
        let jwks = GoogleJwks {
            keys: vec![GoogleJwk {
                kty: "RSA".to_owned(),
                kid: kid.to_owned(),
                alg: Some("RS256".to_owned()),
                key_use: Some("sig".to_owned()),
                n: base64url_encode(&pub_key.n().to_bytes_be()),
                e: base64url_encode(&pub_key.e().to_bytes_be()),
            }],
        };
        (format!("{signing_input}.{s}"), jwks)
    }

    #[test]
    fn slugifies_chilean_otec_names_cleanly() {
        assert_eq!(
            slugify_otec_name("Capacitación & Gestión Ñuñoa SpA", None),
            "capacitacion-gestion-nunoa-spa"
        );
        assert_eq!(slugify_otec_name("A", Some("12ab34")), "otec-12ab34");
    }

    #[tokio::test]
    async fn full_google_bff_flow_nonce_replay_refresh_rotation_logout_and_bootstrap() {
        let mut rng = rand::thread_rng();
        let priv_key = RsaPrivateKey::new(&mut rng, 2048).unwrap();
        let client_id = "692365065424-otec.apps.googleusercontent.com";
        let jwt_secret = "unit-test-hs256-jwt-secret-32-bytes";

        let repo = Arc::new(FakeAuthRepo::default());
        let tokens = Arc::new(FakeTokens::default());
        let idem = Arc::new(FakeIdempotency::default());
        let audit = Arc::new(AuditTrailService::new(Arc::new(FakeAudit::default())));

        // Dummy initial key with old kid, rotated key with `kid-rotated` to test automatic key-rotation retry!
        let (dummy_tok, mut stale_jwks) = sign_google_token(&priv_key, "kid-old", client_id, "n");
        let _ = dummy_tok;
        stale_jwks.keys[0].kid = "kid-stale".to_owned();

        let jwks_provider = Arc::new(FakeJwksProvider {
            initial: stale_jwks.clone(),
            rotated: GoogleJwks {
                keys: vec![GoogleJwk {
                    kid: "kid-live".to_owned(),
                    ..stale_jwks.keys[0].clone()
                }],
            },
            calls: Mutex::new(0),
        });

        let svc = AuthService::new(
            repo,
            jwks_provider,
            tokens,
            idem,
            Arc::new(NoopRateLimiter),
            audit,
            AuthConfig {
                jwt_issuer: "otec-aldia-test".to_owned(),
                jwt_audience: "otec-aldia-test-web".to_owned(),
                jwt_secret: jwt_secret.to_owned(),
                google_client_id: client_id.to_owned(),
                google_allowed_hd: None,
                dev_auth: false,
            },
        );

        // 1. Issue server nonce
        let (raw_nonce, nonce_res) = svc.issue_nonce("127.0.0.1").await.unwrap();
        let (google_jwt, _) = sign_google_token(&priv_key, "kid-live", client_id, &nonce_res.nonce);

        // 2. Authenticate with Google (auto-refreshes stale JWKS on UnknownKeyId)
        let session = svc
            .authenticate_with_google(
                GoogleLoginInput {
                    credential: google_jwt.clone(),
                    g_csrf_token: None,
                },
                Some(&raw_nonce),
                None,
                None,
                "127.0.0.1",
            )
            .await
            .unwrap();
        assert_eq!(session.response.user.email, "coordinadora@gmail.com");
        assert!(session.response.needs_organization_setup);

        // 3. Replaying the exact same Google ID token & nonce MUST fail closed
        let replay = svc
            .authenticate_with_google(
                GoogleLoginInput {
                    credential: google_jwt,
                    g_csrf_token: None,
                },
                Some(&raw_nonce),
                None,
                None,
                "127.0.0.1",
            )
            .await;
        assert!(matches!(replay, Err(PortError::Unauthorized)));

        // 4. Bootstrap a new 14-day trial OTEC
        let bootstrapped = svc
            .bootstrap_organization(
                session.response.user.id,
                BootstrapOrganizationInput {
                    legal_name: "Capacita Sur OTEC SpA".to_owned(),
                    brand_name: Some("CapacitaSur".to_owned()),
                    rut: "76086428-5".to_owned(),
                    sence_code: Some("OTEC-9021".to_owned()),
                },
            )
            .await
            .unwrap();
        assert!(!bootstrapped.response.needs_organization_setup);
        assert_eq!(bootstrapped.response.organizations.len(), 1);
        assert_eq!(bootstrapped.response.organizations[0].rut, "76.086.428-5");

        // 5. Rotate refresh token once -> succeeds; re-using old refresh token -> rejected
        let rotated = svc
            .refresh_session(
                Some(&bootstrapped.refresh_token),
                bootstrapped.response.active_organization_id,
                "127.0.0.1",
            )
            .await
            .unwrap();
        let reuse_old = svc
            .refresh_session(Some(&bootstrapped.refresh_token), None, "127.0.0.1")
            .await;
        assert!(matches!(reuse_old, Err(PortError::Unauthorized)));

        // 6. Logout revokes active access token JTI and new refresh token
        let claims = verify_hs256_jwt(
            &rotated.access_token,
            jwt_secret,
            "otec-aldia-test",
            "otec-aldia-test-web",
            Utc::now().timestamp(),
        )
        .unwrap();
        let jti = claims.jti.unwrap();
        assert!(!svc.is_jti_revoked(&jti).await.unwrap());

        svc.logout(Some(&rotated.refresh_token), Some(&jti))
            .await
            .unwrap();
        assert!(svc.is_jti_revoked(&jti).await.unwrap());
        let after_logout = svc
            .refresh_session(Some(&rotated.refresh_token), None, "127.0.0.1")
            .await;
        assert!(matches!(after_logout, Err(PortError::Unauthorized)));
    }
}
