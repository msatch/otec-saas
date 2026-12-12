//! Pure-Rust RFC 7519 / RFC 7515 JWT signing & verification:
//! - First-party HS256 JWT minting + constant-time verification (`sign_hs256_jwt`, `verify_hs256_jwt`)
//! - Google OIDC RS256 ID token verification against Google's JWK public keys (`verify_google_rs256_id_token`)
//! - RFC 4648 Base64 & Base64URL helpers.
//!
//! Fail-closed on empty secret/client_id, unsupported algorithm, unknown `kid`, bad signature, or invalid claims.

use rsa::pkcs1v15::{Signature as RsaSignature, VerifyingKey};
use rsa::signature::Verifier;
use rsa::{BigUint, RsaPublicKey};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::Sha256;
use uuid::Uuid;

use super::billing::{constant_time_eq, hmac_sha256};
use super::tenant::Role;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum JwtError {
    #[error("jwt secret not configured")]
    SecretNotConfigured,
    #[error("google client id not configured")]
    ClientIdNotConfigured,
    #[error("malformed jwt")]
    Malformed,
    #[error("unsupported jwt algorithm")]
    UnsupportedAlgorithm,
    #[error("unknown jwk key id")]
    UnknownKeyId,
    #[error("invalid jwk key")]
    InvalidKey,
    #[error("invalid jwt signature")]
    InvalidSignature,
    #[error("jwt expired")]
    Expired,
    #[error("jwt not yet valid")]
    NotYetValid,
    #[error("invalid jwt issuer")]
    InvalidIssuer,
    #[error("invalid jwt audience")]
    InvalidAudience,
    #[error("invalid jwt subject")]
    InvalidSubject,
    #[error("invalid or missing oidc nonce")]
    InvalidNonce,
    #[error("google email not verified or non-authoritative")]
    UnverifiedEmail,
    #[error("unauthorized google workspace hosted domain")]
    UnauthorizedHostedDomain,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JwtClaims {
    pub user_id: Uuid,
    pub organization_id: Option<Uuid>,
    pub role: Option<Role>,
    pub jti: Option<String>,
}

pub struct IssueJwtParams<'a> {
    pub user_id: Uuid,
    pub organization_id: Option<Uuid>,
    pub role: Option<Role>,
    pub issuer: &'a str,
    pub audience: &'a str,
    pub jti: &'a str,
    pub issued_at: i64,
    pub expires_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GoogleJwk {
    pub kty: String,
    pub kid: String,
    #[serde(default)]
    pub alg: Option<String>,
    #[serde(rename = "use", default)]
    pub key_use: Option<String>,
    pub n: String,
    pub e: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct GoogleJwks {
    pub keys: Vec<GoogleJwk>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GoogleIdClaims {
    pub sub: String,
    pub email: String,
    pub email_verified: bool,
    pub full_name: Option<String>,
    pub picture: Option<String>,
    pub hosted_domain: Option<String>,
}

#[derive(Debug, Deserialize)]
struct JwtHeader {
    alg: String,
    #[serde(default)]
    kid: Option<String>,
}

#[derive(Debug, Deserialize)]
struct JwtPayload {
    sub: String,
    iss: Option<String>,
    aud: Option<serde_json::Value>,
    exp: Option<i64>,
    nbf: Option<i64>,
    jti: Option<String>,
    #[serde(rename = "custom:organization_id")]
    custom_organization_id: Option<String>,
    organization_id: Option<String>,
    #[serde(rename = "custom:role")]
    custom_role: Option<String>,
    role: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GoogleIdPayload {
    iss: Option<String>,
    aud: Option<serde_json::Value>,
    sub: Option<String>,
    email: Option<String>,
    email_verified: Option<bool>,
    name: Option<String>,
    picture: Option<String>,
    hd: Option<String>,
    nonce: Option<String>,
    exp: Option<i64>,
    iat: Option<i64>,
}

const B64_STD: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const MIN_RSA_MODULUS_BYTES: usize = 256; // >= 2048-bit RSA required
const MAX_CLOCK_SKEW_SECS: i64 = 60;

fn encode_base64_with(input: &[u8], alphabet: &[u8; 64], pad: bool) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = if chunk.len() > 1 {
            u32::from(chunk[1])
        } else {
            0
        };
        let b2 = if chunk.len() > 2 {
            u32::from(chunk[2])
        } else {
            0
        };
        let triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(alphabet[((triple >> 18) & 0x3F) as usize] as char);
        out.push(alphabet[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(alphabet[((triple >> 6) & 0x3F) as usize] as char);
        } else if pad {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(alphabet[(triple & 0x3F) as usize] as char);
        } else if pad {
            out.push('=');
        }
    }
    out
}

/// Standard RFC 4648 Base64 encoding with `=` padding (used for binary API Gateway responses).
pub fn base64_encode(input: &[u8]) -> String {
    encode_base64_with(input, B64_STD, true)
}

/// RFC 4648 URL-safe Base64 encoding without padding (JWT segments).
pub fn base64url_encode(input: &[u8]) -> String {
    encode_base64_with(input, B64_URL, false)
}

fn decode_url_val(b: u8) -> Option<u8> {
    match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'-' => Some(62),
        b'_' => Some(63),
        _ => None,
    }
}

/// Decodes an unpadded (or padded) RFC 4648 Base64URL string.
pub fn base64url_decode(input: &str) -> Result<Vec<u8>, JwtError> {
    let trimmed = input.trim_end_matches('=').as_bytes();
    if trimmed.len() % 4 == 1 {
        return Err(JwtError::Malformed);
    }
    let mut out = Vec::with_capacity((trimmed.len() * 3) / 4);
    for chunk in trimmed.chunks(4) {
        let mut vals = [0u8; 4];
        for (slot, &byte) in vals.iter_mut().zip(chunk.iter()) {
            *slot = decode_url_val(byte).ok_or(JwtError::Malformed)?;
        }
        let n = (u32::from(vals[0]) << 18)
            | (u32::from(vals[1]) << 12)
            | (u32::from(vals[2]) << 6)
            | u32::from(vals[3]);
        out.push(((n >> 16) & 0xFF) as u8);
        if chunk.len() > 2 {
            out.push(((n >> 8) & 0xFF) as u8);
        }
        if chunk.len() > 3 {
            out.push((n & 0xFF) as u8);
        }
    }
    Ok(out)
}

fn audience_matches(aud: Option<&serde_json::Value>, expected: &str) -> bool {
    match aud {
        Some(serde_json::Value::String(s)) => s == expected,
        Some(serde_json::Value::Array(arr)) => arr.iter().any(|v| v.as_str() == Some(expected)),
        _ => false,
    }
}

fn role_as_str(role: Role) -> &'static str {
    match role {
        Role::Owner => "owner",
        Role::QualityCoordinator => "quality_coordinator",
        Role::Admin => "admin",
        Role::Consultant => "consultant",
    }
}

fn split_jws(token: &str) -> Result<(&str, &str, &str), JwtError> {
    let mut parts = token.trim().split('.');
    let header_b64 = parts.next().ok_or(JwtError::Malformed)?;
    let payload_b64 = parts.next().ok_or(JwtError::Malformed)?;
    let sig_b64 = parts.next().ok_or(JwtError::Malformed)?;
    if parts.next().is_some()
        || header_b64.is_empty()
        || payload_b64.is_empty()
        || sig_b64.is_empty()
    {
        return Err(JwtError::Malformed);
    }
    Ok((header_b64, payload_b64, sig_b64))
}

/// Mints a signed first-party HS256 JWT (`typ: "JWT"`, `alg: "HS256"`).
pub fn sign_hs256_jwt(secret: &str, params: &IssueJwtParams<'_>) -> Result<String, JwtError> {
    if secret.trim().is_empty() {
        return Err(JwtError::SecretNotConfigured);
    }
    let header = json!({
        "alg": "HS256",
        "typ": "JWT",
    });
    let mut payload = json!({
        "sub": params.user_id.to_string(),
        "iss": params.issuer,
        "aud": params.audience,
        "iat": params.issued_at,
        "nbf": params.issued_at,
        "exp": params.expires_at,
        "jti": params.jti,
    });
    if let Some(org_id) = params.organization_id {
        payload["organization_id"] = json!(org_id.to_string());
    }
    if let Some(role) = params.role {
        payload["role"] = json!(role_as_str(role));
    }

    let header_b64 = base64url_encode(header.to_string().as_bytes());
    let payload_b64 = base64url_encode(payload.to_string().as_bytes());
    let signing_input = format!("{header_b64}.{payload_b64}");
    let sig = hmac_sha256(secret.as_bytes(), signing_input.as_bytes());
    let sig_b64 = base64url_encode(&sig);
    Ok(format!("{signing_input}.{sig_b64}"))
}

/// Verifies an HS256 JWT in constant time and validates `iss`, `aud`, `exp`, `nbf`, and `sub`.
pub fn verify_hs256_jwt(
    token: &str,
    secret: &str,
    expected_issuer: &str,
    expected_audience: &str,
    now_ts: i64,
) -> Result<JwtClaims, JwtError> {
    if secret.trim().is_empty() {
        return Err(JwtError::SecretNotConfigured);
    }

    let (header_b64, payload_b64, sig_b64) = split_jws(token)?;

    let header_bytes = base64url_decode(header_b64)?;
    let header: JwtHeader =
        serde_json::from_slice(&header_bytes).map_err(|_| JwtError::Malformed)?;
    if header.alg != "HS256" {
        return Err(JwtError::UnsupportedAlgorithm);
    }

    let provided_sig = base64url_decode(sig_b64)?;
    let signing_input = format!("{header_b64}.{payload_b64}");
    let expected_sig = hmac_sha256(secret.as_bytes(), signing_input.as_bytes());
    if !constant_time_eq(&expected_sig, &provided_sig) {
        return Err(JwtError::InvalidSignature);
    }

    let payload_bytes = base64url_decode(payload_b64)?;
    let payload: JwtPayload =
        serde_json::from_slice(&payload_bytes).map_err(|_| JwtError::Malformed)?;

    let exp = payload.exp.ok_or(JwtError::Expired)?;
    if now_ts >= exp {
        return Err(JwtError::Expired);
    }
    if let Some(nbf) = payload.nbf {
        if now_ts < nbf {
            return Err(JwtError::NotYetValid);
        }
    }
    if payload.iss.as_deref() != Some(expected_issuer) {
        return Err(JwtError::InvalidIssuer);
    }
    if !audience_matches(payload.aud.as_ref(), expected_audience) {
        return Err(JwtError::InvalidAudience);
    }

    let user_id = Uuid::parse_str(payload.sub.trim()).map_err(|_| JwtError::InvalidSubject)?;
    let organization_id = payload
        .custom_organization_id
        .as_deref()
        .or(payload.organization_id.as_deref())
        .and_then(|s| Uuid::parse_str(s.trim()).ok());
    let role = payload
        .custom_role
        .as_deref()
        .or(payload.role.as_deref())
        .and_then(Role::parse);
    let jti = payload
        .jti
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());

    Ok(JwtClaims {
        user_id,
        organization_id,
        role,
        jti,
    })
}

/// Verifies a Google Identity Services RS256 OIDC ID token against Google's JWK set.
///
/// Enforces:
/// 1. `alg == "RS256"` and matching RSA JWK by `kid` (`kty == "RSA"`, >= 2048-bit modulus).
/// 2. Cryptographic RSASSA-PKCS1-v1_5 SHA-256 signature verification.
/// 3. `iss` in `{"https://accounts.google.com", "accounts.google.com"}`.
/// 4. `aud` matches `expected_client_id`.
/// 5. `exp` not passed and `iat` not in the future (beyond 60s clock skew).
/// 6. Constant-time `nonce` verification against server-issued session nonce.
/// 7. `email_verified == true` AND Google authoritativeness (`@gmail.com` or `hd` present).
/// 8. Optional Google Workspace `hd` domain lock (`allowed_hosted_domain`).
pub fn verify_google_rs256_id_token(
    token: &str,
    jwks: &GoogleJwks,
    expected_client_id: &str,
    expected_nonce: Option<&str>,
    allowed_hosted_domain: Option<&str>,
    now_ts: i64,
) -> Result<GoogleIdClaims, JwtError> {
    let client_id = expected_client_id.trim();
    if client_id.is_empty() {
        return Err(JwtError::ClientIdNotConfigured);
    }

    let (header_b64, payload_b64, sig_b64) = split_jws(token)?;

    let header_bytes = base64url_decode(header_b64)?;
    let header: JwtHeader =
        serde_json::from_slice(&header_bytes).map_err(|_| JwtError::Malformed)?;
    if header.alg != "RS256" {
        return Err(JwtError::UnsupportedAlgorithm);
    }
    let kid = header
        .kid
        .as_deref()
        .map(str::trim)
        .filter(|k| !k.is_empty())
        .ok_or(JwtError::Malformed)?;

    let jwk = jwks
        .keys
        .iter()
        .find(|k| {
            k.kid == kid
                && k.kty == "RSA"
                && k.alg.as_deref().is_none_or(|a| a == "RS256")
                && k.key_use.as_deref().is_none_or(|u| u == "sig")
        })
        .ok_or(JwtError::UnknownKeyId)?;

    let n_bytes = base64url_decode(&jwk.n)?;
    let e_bytes = base64url_decode(&jwk.e)?;
    if n_bytes.len() < MIN_RSA_MODULUS_BYTES || e_bytes.is_empty() {
        return Err(JwtError::InvalidKey);
    }
    let pub_key = RsaPublicKey::new(
        BigUint::from_bytes_be(&n_bytes),
        BigUint::from_bytes_be(&e_bytes),
    )
    .map_err(|_| JwtError::InvalidKey)?;

    let verifying_key = VerifyingKey::<Sha256>::new(pub_key);
    let sig_bytes = base64url_decode(sig_b64)?;
    let signature =
        RsaSignature::try_from(sig_bytes.as_slice()).map_err(|_| JwtError::InvalidSignature)?;
    let signing_input = format!("{header_b64}.{payload_b64}");
    verifying_key
        .verify(signing_input.as_bytes(), &signature)
        .map_err(|_| JwtError::InvalidSignature)?;

    let payload_bytes = base64url_decode(payload_b64)?;
    let payload: GoogleIdPayload =
        serde_json::from_slice(&payload_bytes).map_err(|_| JwtError::Malformed)?;

    match payload.iss.as_deref() {
        Some("https://accounts.google.com" | "accounts.google.com") => {}
        _ => return Err(JwtError::InvalidIssuer),
    }
    if !audience_matches(payload.aud.as_ref(), client_id) {
        return Err(JwtError::InvalidAudience);
    }

    let exp = payload.exp.ok_or(JwtError::Expired)?;
    if now_ts >= exp {
        return Err(JwtError::Expired);
    }
    if let Some(iat) = payload.iat {
        if iat > now_ts + MAX_CLOCK_SKEW_SECS {
            return Err(JwtError::NotYetValid);
        }
    }

    if let Some(expected) = expected_nonce.map(str::trim).filter(|n| !n.is_empty()) {
        let actual = payload.nonce.as_deref().ok_or(JwtError::InvalidNonce)?;
        if !constant_time_eq(expected.as_bytes(), actual.as_bytes()) {
            return Err(JwtError::InvalidNonce);
        }
    }

    let sub = payload
        .sub
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty() && s.len() <= 255)
        .ok_or(JwtError::InvalidSubject)?;

    let email = payload
        .email
        .map(|e| e.trim().to_lowercase())
        .filter(|e| e.contains('@') && e.len() <= 320)
        .ok_or(JwtError::UnverifiedEmail)?;

    let email_verified = payload.email_verified.unwrap_or(false);
    let hd = payload
        .hd
        .map(|d| d.trim().to_lowercase())
        .filter(|d| !d.is_empty());

    // Per Google's official ID token verification guide:
    // Google is authoritative only when `email_verified` is true and either `@gmail.com` or `hd` is set.
    let is_authoritative = email_verified
        && (email.ends_with("@gmail.com") || email.ends_with("@googlemail.com") || hd.is_some());
    if !is_authoritative {
        return Err(JwtError::UnverifiedEmail);
    }

    if let Some(allowed_hd) = allowed_hosted_domain
        .map(|d| d.trim().to_lowercase())
        .filter(|d| !d.is_empty())
    {
        if hd.as_deref() != Some(allowed_hd.as_str()) {
            return Err(JwtError::UnauthorizedHostedDomain);
        }
    }

    Ok(GoogleIdClaims {
        sub,
        email,
        email_verified,
        full_name: payload
            .name
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty()),
        picture: payload
            .picture
            .map(|s| s.trim().to_owned())
            .filter(|s| s.starts_with("https://")),
        hosted_domain: hd,
    })
}

#[cfg(test)]
mod tests {
    use rsa::pkcs1v15::SigningKey;
    use rsa::signature::{SignatureEncoding, Signer};
    use rsa::traits::PublicKeyParts;
    use rsa::RsaPrivateKey;
    use serde_json::json;

    use super::*;

    fn mint_hs256(header: &serde_json::Value, payload: &serde_json::Value, secret: &str) -> String {
        let h = base64url_encode(header.to_string().as_bytes());
        let p = base64url_encode(payload.to_string().as_bytes());
        let sig = hmac_sha256(secret.as_bytes(), format!("{h}.{p}").as_bytes());
        let s = base64url_encode(&sig);
        format!("{h}.{p}.{s}")
    }

    fn mint_rs256(
        private_key: &RsaPrivateKey,
        kid: &str,
        payload: &serde_json::Value,
    ) -> (String, GoogleJwks) {
        let header = json!({ "alg": "RS256", "kid": kid, "typ": "JWT" });
        let h = base64url_encode(header.to_string().as_bytes());
        let p = base64url_encode(payload.to_string().as_bytes());
        let signing_input = format!("{h}.{p}");
        let signing_key = SigningKey::<Sha256>::new(private_key.clone());
        let sig = signing_key.sign(signing_input.as_bytes());
        let s = base64url_encode(&sig.to_bytes());

        let pub_key = private_key.to_public_key();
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
    fn base64_and_base64url_roundtrip() {
        assert_eq!(base64_encode(b"foobar"), "Zm9vYmFy");
        assert_eq!(base64_encode(b"fooba"), "Zm9vYmE=");
        assert_eq!(base64_encode(b"foob"), "Zm9vYg==");
        let raw = b"hello NCh 2728:2015 \xff\xfe\xfd";
        let enc = base64url_encode(raw);
        assert_eq!(base64url_decode(&enc).unwrap(), raw);
    }

    #[test]
    fn signs_and_verifies_first_party_hs256_jwt() {
        let secret = "super-secret-jwt-key-for-tests";
        let user_id = Uuid::new_v4();
        let org_id = Uuid::new_v4();
        let token = sign_hs256_jwt(
            secret,
            &IssueJwtParams {
                user_id,
                organization_id: Some(org_id),
                role: Some(Role::Owner),
                issuer: "otec-aldia-prod",
                audience: "otec-aldia-prod-web",
                jti: "01JFAUTHJTI00001",
                issued_at: 1_800_000_000,
                expires_at: 1_800_000_900,
            },
        )
        .unwrap();

        let claims = verify_hs256_jwt(
            &token,
            secret,
            "otec-aldia-prod",
            "otec-aldia-prod-web",
            1_800_000_300,
        )
        .unwrap();
        assert_eq!(claims.user_id, user_id);
        assert_eq!(claims.organization_id, Some(org_id));
        assert_eq!(claims.role, Some(Role::Owner));
        assert_eq!(claims.jti.as_deref(), Some("01JFAUTHJTI00001"));
    }

    #[test]
    fn verifies_valid_hs256_jwt_and_extracts_claims() {
        let secret = "super-secret-jwt-key-for-tests";
        let user_id = Uuid::new_v4();
        let org_id = Uuid::new_v4();
        let token = mint_hs256(
            &json!({ "alg": "HS256", "typ": "JWT" }),
            &json!({
                "sub": user_id.to_string(),
                "iss": "https://auth.otecaldia.cl",
                "aud": ["otec-api", "other"],
                "exp": 2_000_000_000,
                "nbf": 1_700_000_000,
                "custom:organization_id": org_id.to_string(),
                "custom:role": "quality_coordinator"
            }),
            secret,
        );

        let claims = verify_hs256_jwt(
            &token,
            secret,
            "https://auth.otecaldia.cl",
            "otec-api",
            1_800_000_000,
        )
        .unwrap();
        assert_eq!(claims.user_id, user_id);
        assert_eq!(claims.organization_id, Some(org_id));
        assert_eq!(claims.role, Some(Role::QualityCoordinator));
    }

    #[test]
    fn fails_closed_on_bad_secret_alg_signature_expiry_nbf_iss_aud() {
        let secret = "super-secret-jwt-key-for-tests";
        let uid = Uuid::new_v4().to_string();
        let valid_payload = json!({
            "sub": uid,
            "iss": "https://auth.otecaldia.cl",
            "aud": "otec-api",
            "exp": 1_800_000_100,
            "nbf": 1_800_000_000
        });
        let tok = mint_hs256(&json!({ "alg": "HS256" }), &valid_payload, secret);

        assert_eq!(
            verify_hs256_jwt(
                &tok,
                "",
                "https://auth.otecaldia.cl",
                "otec-api",
                1_800_000_050
            ),
            Err(JwtError::SecretNotConfigured)
        );
        assert_eq!(
            verify_hs256_jwt(
                &tok,
                "wrong-secret",
                "https://auth.otecaldia.cl",
                "otec-api",
                1_800_000_050
            ),
            Err(JwtError::InvalidSignature)
        );
        assert_eq!(
            verify_hs256_jwt(
                &tok,
                secret,
                "https://auth.otecaldia.cl",
                "otec-api",
                1_800_000_100
            ),
            Err(JwtError::Expired)
        );
        assert_eq!(
            verify_hs256_jwt(
                &tok,
                secret,
                "https://auth.otecaldia.cl",
                "otec-api",
                1_799_999_999
            ),
            Err(JwtError::NotYetValid)
        );
        assert_eq!(
            verify_hs256_jwt(&tok, secret, "https://evil.test", "otec-api", 1_800_000_050),
            Err(JwtError::InvalidIssuer)
        );
        assert_eq!(
            verify_hs256_jwt(
                &tok,
                secret,
                "https://auth.otecaldia.cl",
                "other-aud",
                1_800_000_050
            ),
            Err(JwtError::InvalidAudience)
        );
        let none_tok = mint_hs256(&json!({ "alg": "none" }), &valid_payload, secret);
        assert_eq!(
            verify_hs256_jwt(
                &none_tok,
                secret,
                "https://auth.otecaldia.cl",
                "otec-api",
                1_800_000_050
            ),
            Err(JwtError::UnsupportedAlgorithm)
        );
    }

    #[test]
    fn verifies_google_rs256_id_token_and_enforces_nonce_authoritativeness_and_hd() {
        let mut rng = rand::thread_rng();
        let priv_key = RsaPrivateKey::new(&mut rng, 2048).unwrap();
        let client_id = "692365065424-test.apps.googleusercontent.com";
        let nonce = "expected-sha256-nonce";

        let payload = json!({
            "iss": "https://accounts.google.com",
            "aud": client_id,
            "sub": "109876543210123456789",
            "email": "Directora@MiOtec.cl",
            "email_verified": true,
            "hd": "miotec.cl",
            "name": "María Pérez González",
            "picture": "https://lh3.googleusercontent.com/a/avatar",
            "nonce": nonce,
            "iat": 1_800_000_000,
            "exp": 1_800_003_600,
        });
        let (token, jwks) = mint_rs256(&priv_key, "google-key-1", &payload);

        let claims = verify_google_rs256_id_token(
            &token,
            &jwks,
            client_id,
            Some(nonce),
            Some("miotec.cl"),
            1_800_000_100,
        )
        .unwrap();
        assert_eq!(claims.sub, "109876543210123456789");
        assert_eq!(claims.email, "directora@miotec.cl");
        assert!(claims.email_verified);
        assert_eq!(claims.hosted_domain.as_deref(), Some("miotec.cl"));
        assert_eq!(claims.full_name.as_deref(), Some("María Pérez González"));

        // Nonce mismatch -> InvalidNonce
        assert_eq!(
            verify_google_rs256_id_token(
                &token,
                &jwks,
                client_id,
                Some("wrong-nonce"),
                None,
                1_800_000_100,
            ),
            Err(JwtError::InvalidNonce)
        );

        // Hosted domain mismatch -> UnauthorizedHostedDomain
        assert_eq!(
            verify_google_rs256_id_token(
                &token,
                &jwks,
                client_id,
                Some(nonce),
                Some("otraempresa.cl"),
                1_800_000_100,
            ),
            Err(JwtError::UnauthorizedHostedDomain)
        );

        // Unknown kid -> UnknownKeyId (triggers JWKS cache refresh once)
        let other_jwks = GoogleJwks {
            keys: vec![GoogleJwk {
                kid: "rotated-key-2".to_owned(),
                ..jwks.keys[0].clone()
            }],
        };
        assert_eq!(
            verify_google_rs256_id_token(
                &token,
                &other_jwks,
                client_id,
                Some(nonce),
                None,
                1_800_000_100,
            ),
            Err(JwtError::UnknownKeyId)
        );

        // Non-authoritative custom domain without `hd` claim -> UnverifiedEmail
        let non_auth_payload = json!({
            "iss": "accounts.google.com",
            "aud": client_id,
            "sub": "109876543210123456789",
            "email": "user@unmanaged-custom-domain.cl",
            "email_verified": true,
            "nonce": nonce,
            "iat": 1_800_000_000,
            "exp": 1_800_003_600,
        });
        let (non_auth_tok, _) = mint_rs256(&priv_key, "google-key-1", &non_auth_payload);
        assert_eq!(
            verify_google_rs256_id_token(
                &non_auth_tok,
                &jwks,
                client_id,
                Some(nonce),
                None,
                1_800_000_100,
            ),
            Err(JwtError::UnverifiedEmail)
        );
    }
}
