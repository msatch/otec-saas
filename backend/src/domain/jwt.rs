//! Pure-Rust RFC 7519 / RFC 7515 HS256 JWT verification + RFC 4648 Base64/Base64URL helpers.
//! Zero external crates; fail-closed on empty secret, unsupported algorithm, bad signature, or invalid claims.

use serde::Deserialize;
use uuid::Uuid;

use super::billing::{constant_time_eq, hmac_sha256};
use super::tenant::Role;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum JwtError {
    #[error("jwt secret not configured")]
    SecretNotConfigured,
    #[error("malformed jwt")]
    Malformed,
    #[error("unsupported jwt algorithm")]
    UnsupportedAlgorithm,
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
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JwtClaims {
    pub user_id: Uuid,
    pub organization_id: Option<Uuid>,
    pub role: Option<Role>,
}

#[derive(Debug, Deserialize)]
struct JwtHeader {
    alg: String,
}

#[derive(Debug, Deserialize)]
struct JwtPayload {
    sub: String,
    iss: Option<String>,
    aud: Option<serde_json::Value>,
    exp: Option<i64>,
    nbf: Option<i64>,
    #[serde(rename = "custom:organization_id")]
    custom_organization_id: Option<String>,
    organization_id: Option<String>,
    #[serde(rename = "custom:role")]
    custom_role: Option<String>,
    role: Option<String>,
}

const B64_STD: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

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

    Ok(JwtClaims {
        user_id,
        organization_id,
        role,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn mint_hs256(header: &serde_json::Value, payload: &serde_json::Value, secret: &str) -> String {
        let h = base64url_encode(header.to_string().as_bytes());
        let p = base64url_encode(payload.to_string().as_bytes());
        let sig = hmac_sha256(secret.as_bytes(), format!("{h}.{p}").as_bytes());
        let s = base64url_encode(&sig);
        format!("{h}.{p}.{s}")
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

        // Empty secret -> SecretNotConfigured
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
        // Wrong secret -> InvalidSignature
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
        // Expired -> Expired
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
        // Not yet valid -> NotYetValid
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
        // Wrong issuer / audience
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
        // alg: "none" rejected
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
}
