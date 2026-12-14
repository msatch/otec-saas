use std::collections::HashMap;
use std::fmt;

use crate::adapters::ssm::load_parameters;

#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    #[error("missing configuration key `{0}`")]
    Missing(&'static str),
    #[error("invalid configuration value for `{0}`")]
    Invalid(&'static str),
    #[error("could not load configuration: {0}")]
    Load(&'static str),
}

#[derive(Clone)]
pub struct AppConfig {
    pub environment: String,
    pub cors_allowed_origins: Vec<String>,
    pub db_host: String,
    pub db_port: u16,
    pub db_name: String,
    pub db_username: String,
    pub db_password: String,
    pub bsale: String,
    pub platform_password: String,
    pub dynamodb_table_name: String,
    pub evidence_bucket: String,
    pub jwt_issuer: String,
    pub jwt_audience: String,
    pub jwt_secret: String,
    pub google_client_id: String,
    pub google_allowed_hd: String,
    /// Header-based dev auth. Refused when `environment` is production.
    pub dev_auth: bool,
    pub flow_api_key: String,
    pub flow_secret_key: String,
    pub mercado_pago_access_token: String,
    pub mercado_pago_webhook_secret: String,
    pub billing_uf_clp_rate: i32,
    pub public_base_url: String,
}

impl fmt::Debug for AppConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AppConfig")
            .field("environment", &self.environment)
            .field("db_host", &self.db_host)
            .field("db_name", &self.db_name)
            .field("db_password", &"<redacted>")
            .field("dynamodb_table_name", &self.dynamodb_table_name)
            .field("evidence_bucket", &self.evidence_bucket)
            .field("jwt_secret", &"<redacted>")
            .field("google_client_id", &self.google_client_id)
            .field("google_allowed_hd", &self.google_allowed_hd)
            .field("flow_api_key", &"<redacted>")
            .field("flow_secret_key", &"<redacted>")
            .field("mercado_pago_access_token", &"<redacted>")
            .field("mercado_pago_webhook_secret", &"<redacted>")
            .field("billing_uf_clp_rate", &self.billing_uf_clp_rate)
            .field("public_base_url", &self.public_base_url)
            .finish_non_exhaustive()
    }
}

const ENV_KEYS: [(&str, &str); 11] = [
    ("app/environment", "APP_ENVIRONMENT"),
    ("app/cors-allowed-origins", "APP_CORS_ALLOWED_ORIGINS"),
    ("db/host", "DB_HOST"),
    ("db/port", "DB_PORT"),
    ("db/name", "DB_NAME"),
    ("db/username", "DB_USERNAME"),
    ("db/password", "DB_PASSWORD"),
    ("dynamodb/table-name", "DYNAMODB_TABLE_NAME"),
    ("s3/evidence-bucket", "S3_EVIDENCE_BUCKET"),
    ("auth/jwt-issuer", "AUTH_JWT_ISSUER"),
    ("auth/jwt-audience", "AUTH_JWT_AUDIENCE"),
];

const OPTIONAL_ENV_KEYS: [(&str, &str); 11] = [
    ("billing/bsale-json", "BSALE_JSON"),
    ("db/platform-password", "PLATFORM_PASSWORD"),
    ("auth/jwt-secret", "AUTH_JWT_SECRET"),
    ("auth/google-client-id", "GOOGLE_CLIENT_ID"),
    ("auth/google-allowed-hd", "GOOGLE_ALLOWED_HD"),
    ("billing/flow-api-key", "FLOW_API_KEY"),
    ("billing/flow-secret-key", "FLOW_SECRET_KEY"),
    (
        "billing/mercado-pago-access-token",
        "MERCADO_PAGO_ACCESS_TOKEN",
    ),
    (
        "billing/mercado-pago-webhook-secret",
        "MERCADO_PAGO_WEBHOOK_SECRET",
    ),
    ("billing/uf-clp-rate", "BILLING_UF_CLP_RATE"),
    ("app/public-base-url", "APP_PUBLIC_BASE_URL"),
];

pub(crate) fn runtime_keys() -> Vec<&'static str> {
    ENV_KEYS
        .iter()
        .chain(&OPTIONAL_ENV_KEYS)
        .map(|(key, _)| *key)
        .collect()
}

impl AppConfig {
    /// `CONFIG_SOURCE=env` reads environment variables; otherwise SSM under `SSM_PREFIX`.
    pub async fn load() -> Result<Self, ConfigError> {
        let dev_auth = std::env::var("DEV_AUTH").is_ok_and(|v| v == "1");
        let source = std::env::var("CONFIG_SOURCE").unwrap_or_default();
        let params = if source == "env" {
            ENV_KEYS
                .iter()
                .chain(OPTIONAL_ENV_KEYS.iter())
                .filter_map(|(k, e)| std::env::var(e).ok().map(|v| ((*k).to_owned(), v)))
                .collect()
        } else {
            let stage = std::env::var("STAGE").unwrap_or_else(|_| "dev".to_owned());
            let prefix =
                std::env::var("SSM_PREFIX").unwrap_or_else(|_| format!("/otec-aldia/{stage}"));
            load_parameters(&prefix, &runtime_keys())
                .await
                .map_err(ConfigError::Load)?
        };
        Self::from_parameters(&params, dev_auth)
    }

    /// Pure parser over keys such as `db/host`.
    pub fn from_parameters(
        p: &HashMap<String, String>,
        dev_auth: bool,
    ) -> Result<Self, ConfigError> {
        fn req(p: &HashMap<String, String>, k: &'static str) -> Result<String, ConfigError> {
            p.get(k)
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
                .ok_or(ConfigError::Missing(k))
        }
        fn opt(p: &HashMap<String, String>, k: &'static str, default: &str) -> String {
            p.get(k)
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| default.to_owned())
        }
        let environment = req(p, "app/environment")?;
        if dev_auth && environment == "prod" {
            return Err(ConfigError::Invalid("DEV_AUTH must not be enabled in prod"));
        }
        let billing_uf_clp_rate: i32 = match p
            .get("billing/uf-clp-rate")
            .map(|v| v.trim())
            .filter(|v| !v.is_empty())
        {
            Some(raw) => raw
                .parse::<i32>()
                .ok()
                .filter(|&r| r > 0)
                .ok_or(ConfigError::Invalid("billing/uf-clp-rate"))?,
            None => 38_500,
        };
        Ok(Self {
            cors_allowed_origins: req(p, "app/cors-allowed-origins")?
                .split(',')
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
                .collect(),
            environment,
            db_host: req(p, "db/host")?,
            db_port: req(p, "db/port")?
                .parse()
                .map_err(|_| ConfigError::Invalid("db/port"))?,
            db_name: req(p, "db/name")?,
            db_username: req(p, "db/username")?,
            db_password: req(p, "db/password")?,
            bsale: opt(p, "billing/bsale-json", ""),
            platform_password: opt(p, "db/platform-password", ""),
            dynamodb_table_name: req(p, "dynamodb/table-name")?,
            evidence_bucket: req(p, "s3/evidence-bucket")?,
            jwt_issuer: req(p, "auth/jwt-issuer")?,
            jwt_audience: req(p, "auth/jwt-audience")?,
            jwt_secret: opt(p, "auth/jwt-secret", ""),
            google_client_id: opt(p, "auth/google-client-id", ""),
            google_allowed_hd: opt(p, "auth/google-allowed-hd", ""),
            dev_auth,
            flow_api_key: opt(p, "billing/flow-api-key", ""),
            flow_secret_key: opt(p, "billing/flow-secret-key", ""),
            mercado_pago_access_token: opt(p, "billing/mercado-pago-access-token", ""),
            mercado_pago_webhook_secret: opt(p, "billing/mercado-pago-webhook-secret", ""),
            billing_uf_clp_rate,
            public_base_url: opt(p, "app/public-base-url", "http://localhost:5173"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn params() -> HashMap<String, String> {
        ENV_KEYS
            .iter()
            .map(|(k, _)| {
                let v = match *k {
                    "db/port" => "5432",
                    "app/cors-allowed-origins" => "https://a.cl, https://b.cl",
                    "app/environment" => "dev",
                    _ => "x",
                };
                ((*k).to_owned(), v.to_owned())
            })
            .collect()
    }

    #[test]
    fn runtime_names_match_the_cdk_policy_manifest() {
        #[derive(serde::Deserialize)]
        struct Parameters {
            plain: Vec<String>,
            secure: Vec<String>,
        }
        let manifest: Parameters = serde_json::from_str(include_str!(
            "../../infra/lib/config/runtime-parameters.json"
        ))
        .unwrap();
        let mut names = manifest.plain;
        names.extend(manifest.secure);
        names.sort();
        let mut keys = runtime_keys();
        keys.sort_unstable();
        assert_eq!(names, keys);
    }

    #[test]
    fn parses_full_set() {
        let c = AppConfig::from_parameters(&params(), false).unwrap();
        assert_eq!(c.db_port, 5432);
        assert_eq!(c.cors_allowed_origins, vec!["https://a.cl", "https://b.cl"]);
        assert_eq!(c.billing_uf_clp_rate, 38_500);
        assert_eq!(c.public_base_url, "http://localhost:5173");
        assert!(!format!("{c:?}").contains("db_password: \"x\""));
    }

    #[test]
    fn parses_optional_billing_keys_and_redacts_secrets() {
        let mut p = params();
        p.insert("billing/flow-secret-key".into(), "super-flow-secret".into());
        p.insert(
            "billing/mercado-pago-webhook-secret".into(),
            "super-mp-secret".into(),
        );
        p.insert("billing/uf-clp-rate".into(), "39000".into());
        p.insert("app/public-base-url".into(), "https://docotec.cl".into());
        let c = AppConfig::from_parameters(&p, false).unwrap();
        assert_eq!(c.billing_uf_clp_rate, 39_000);
        assert_eq!(c.public_base_url, "https://docotec.cl");
        let dbg = format!("{c:?}");
        assert!(!dbg.contains("super-flow-secret"));
        assert!(!dbg.contains("super-mp-secret"));
    }

    #[tokio::test]
    async fn runtime_config_keeps_the_platform_pool_optional_and_separate() {
        let mut p = params();
        p.insert("db/username".into(), "otec_app".into());
        let config = AppConfig::from_parameters(&p, false).unwrap();
        let (app, control) = crate::app::database_pools(&config);
        assert_eq!(app.connect_options().get_username(), "otec_app");
        assert!(control.is_none());

        p.insert("db/platform-password".into(), "synthetic-platform".into());
        let config = AppConfig::from_parameters(&p, false).unwrap();
        let (app, control) = crate::app::database_pools(&config);
        assert_eq!(app.connect_options().get_username(), "otec_app");
        assert_eq!(
            control.unwrap().connect_options().get_username(),
            "otec_platform"
        );
    }

    #[test]
    fn reports_missing_key() {
        let mut p = params();
        p.remove("db/host");
        assert!(matches!(
            AppConfig::from_parameters(&p, false),
            Err(ConfigError::Missing("db/host"))
        ));
    }

    #[test]
    fn rejects_dev_auth_in_prod() {
        let mut p = params();
        p.insert("app/environment".into(), "prod".into());
        assert!(AppConfig::from_parameters(&p, true).is_err());
    }
}
