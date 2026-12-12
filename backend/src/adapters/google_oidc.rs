//! HTTPS Google OIDC JWKS adapter (`https://www.googleapis.com/oauth2/v3/certs`)
//! with `Cache-Control: max-age` caching and rotation anti-stampede protection.

use std::time::{Duration, Instant};

use async_trait::async_trait;
use reqwest::header::CACHE_CONTROL;
use tokio::sync::RwLock;

use crate::domain::jwt::GoogleJwks;
use crate::ports::{GoogleJwksProvider, PortError, PortResult};

pub const GOOGLE_JWKS_URL: &str = "https://www.googleapis.com/oauth2/v3/certs";
const DEFAULT_TTL_SECS: u64 = 3_600;
const MIN_TTL_SECS: u64 = 60;
const MAX_TTL_SECS: u64 = 86_400;
const MIN_FORCE_REFRESH_INTERVAL: Duration = Duration::from_secs(30);

struct CachedJwks {
    jwks: GoogleJwks,
    fetched_at: Instant,
    expires_at: Instant,
}

pub struct HttpGoogleJwksProvider {
    client: reqwest::Client,
    url: String,
    cache: RwLock<Option<CachedJwks>>,
}

impl HttpGoogleJwksProvider {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            client,
            url: GOOGLE_JWKS_URL.to_owned(),
            cache: RwLock::new(None),
        }
    }
}

/// Extracts `max-age=<seconds>` from an HTTP `Cache-Control` header, clamped safely.
pub fn parse_cache_control_max_age(header_val: Option<&str>) -> Duration {
    let secs = header_val
        .and_then(|raw| {
            raw.split(',').find_map(|directive| {
                let trimmed = directive.trim();
                let rest = trimmed
                    .strip_prefix("max-age=")
                    .or_else(|| trimmed.strip_prefix("MAX-AGE="))?;
                rest.trim().trim_matches('"').parse::<u64>().ok()
            })
        })
        .unwrap_or(DEFAULT_TTL_SECS)
        .clamp(MIN_TTL_SECS, MAX_TTL_SECS);
    Duration::from_secs(secs)
}

#[async_trait]
impl GoogleJwksProvider for HttpGoogleJwksProvider {
    async fn fetch_jwks(&self, force_refresh: bool) -> PortResult<GoogleJwks> {
        let now = Instant::now();
        {
            let guard = self.cache.read().await;
            if let Some(cached) = guard.as_ref() {
                let fresh = now < cached.expires_at;
                let recently_fetched =
                    now.saturating_duration_since(cached.fetched_at) < MIN_FORCE_REFRESH_INTERVAL;
                if (fresh && !force_refresh) || (force_refresh && recently_fetched) {
                    return Ok(cached.jwks.clone());
                }
            }
        }

        let mut write_guard = self.cache.write().await;
        let now = Instant::now();
        if let Some(cached) = write_guard.as_ref() {
            let fresh = now < cached.expires_at;
            let recently_fetched =
                now.saturating_duration_since(cached.fetched_at) < MIN_FORCE_REFRESH_INTERVAL;
            if (fresh && !force_refresh) || (force_refresh && recently_fetched) {
                return Ok(cached.jwks.clone());
            }
        }

        let res = self
            .client
            .get(&self.url)
            .send()
            .await
            .map_err(|e| PortError::Unavailable(format!("google jwks request failed: {e}")))?;

        if !res.status().is_success() {
            return Err(PortError::Unavailable(format!(
                "google jwks returned HTTP {}",
                res.status()
            )));
        }

        let ttl = parse_cache_control_max_age(
            res.headers()
                .get(CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
        );
        let jwks: GoogleJwks = res
            .json()
            .await
            .map_err(|e| PortError::Unavailable(format!("google jwks decode failed: {e}")))?;

        if jwks.keys.is_empty() {
            return Err(PortError::Unavailable(
                "google jwks returned empty key set".to_owned(),
            ));
        }

        let fetched_at = Instant::now();
        *write_guard = Some(CachedJwks {
            jwks: jwks.clone(),
            fetched_at,
            expires_at: fetched_at + ttl,
        });

        Ok(jwks)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_google_cache_control_max_age_with_clamping() {
        assert_eq!(
            parse_cache_control_max_age(Some(
                "public, max-age=21452, must-revalidate, no-transform"
            )),
            Duration::from_secs(21_452)
        );
        assert_eq!(
            parse_cache_control_max_age(Some("max-age=5")),
            Duration::from_secs(MIN_TTL_SECS)
        );
        assert_eq!(
            parse_cache_control_max_age(Some("max-age=999999")),
            Duration::from_secs(MAX_TTL_SECS)
        );
        assert_eq!(
            parse_cache_control_max_age(None),
            Duration::from_secs(DEFAULT_TTL_SECS)
        );
    }
}
