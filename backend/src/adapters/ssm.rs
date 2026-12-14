use std::collections::HashMap;

use aws_sdk_ssm::Client;

// SSM GetParameters accepts at most ten names per request.
const BATCH_SIZE: usize = 10;

pub async fn load_parameters(
    prefix: &str,
    keys: &[&str],
) -> Result<HashMap<String, String>, &'static str> {
    let shared = aws_config::load_defaults(aws_config::BehaviorVersion::latest()).await;
    load_with_client(&Client::new(&shared), prefix, keys).await
}

async fn load_with_client(
    client: &Client,
    prefix: &str,
    keys: &[&str],
) -> Result<HashMap<String, String>, &'static str> {
    let prefix = format!("{}/", prefix.trim_end_matches('/'));
    let mut values = HashMap::new();
    for batch in keys.chunks(BATCH_SIZE) {
        let names = batch.iter().map(|key| format!("{prefix}{key}")).collect();
        let response = client
            .get_parameters()
            .set_names(Some(names))
            .with_decryption(true)
            .send()
            .await
            .map_err(|_| "SSM GetParameters failed")?;

        // SSM sorts results by name and lists missing keys separately.
        // AppConfig decides which omissions are permitted.
        let requested_key = |name: &str| {
            name.strip_prefix(&prefix)
                .filter(|key| batch.contains(key))
                .map(str::to_owned)
                .ok_or("SSM returned an unexpected parameter")
        };
        for name in response.invalid_parameters() {
            requested_key(name)?;
        }
        for parameter in response.parameters() {
            let key = requested_key(parameter.name().unwrap_or_default())?;
            let value = parameter
                .value()
                .ok_or("SSM returned a parameter without a value")?;
            values.insert(key, value.to_owned());
        }
    }
    Ok(values)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{runtime_keys, AppConfig};
    use aws_sdk_ssm::config::{Credentials, Region};
    use axum::{http::HeaderMap, routing::post, Json, Router};
    use serde_json::{json, Value};
    use std::sync::{Arc, Mutex};

    // Exercise the real SDK request serializer without using host credentials or AWS.
    async fn fake_ssm<R: axum::response::IntoResponse + Send + 'static>(
        respond: impl Fn(Value) -> R + Clone + Send + Sync + 'static,
    ) -> (Client, Arc<Mutex<Vec<(String, Value)>>>) {
        let requests = Arc::new(Mutex::new(Vec::new()));
        let seen = requests.clone();
        let app = Router::new().route(
            "/",
            post(move |headers: HeaderMap, raw: axum::body::Bytes| {
                let body: Value = serde_json::from_slice(&raw).unwrap();
                let target = headers["x-amz-target"].to_str().unwrap().to_owned();
                seen.lock().unwrap().push((target, body.clone()));
                let response = respond(body);
                async move { response }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let config = aws_sdk_ssm::Config::builder()
            .behavior_version_latest()
            .region(Region::new("us-west-2"))
            .credentials_provider(Credentials::new(
                "test",
                uuid::Uuid::new_v4().to_string(),
                None,
                None,
                "test",
            ))
            .endpoint_url(endpoint)
            .build();
        (Client::from_conf(config), requests)
    }

    #[tokio::test]
    async fn returns_relative_names_and_decrypts_values() {
        let (client, requests) = fake_ssm(|_| {
            Json(json!({
                "Parameters": [{"Name": "/stage/db/host", "Value": "db.test"}]
            }))
        })
        .await;
        let values = load_with_client(&client, "/stage/", &["db/host"])
            .await
            .unwrap();
        assert_eq!(values["db/host"], "db.test");
        assert_eq!(requests.lock().unwrap()[0].1["WithDecryption"], true);
    }

    fn shuffled(body: Value) -> Json<Value> {
        let mut params = Vec::new();
        for name in body["Names"].as_array().into_iter().flatten().rev() {
            let key = name.as_str().unwrap().strip_prefix("/stage/").unwrap();
            let value = match key {
                "db/port" => "5432",
                "billing/uf-clp-rate" => "39000",
                "db/username" => "otec_app",
                _ => key,
            };
            params.push(json!({"Name": name, "Value": value}));
        }
        Json(json!({"Parameters": params}))
    }

    #[tokio::test]
    async fn requests_only_runtime_names_in_decrypted_batches() {
        let (client, requests) = fake_ssm(shuffled).await;
        let values = load_with_client(&client, "/stage///", &runtime_keys())
            .await
            .unwrap();
        let calls = requests.lock().unwrap();
        let mut names = Vec::new();
        for (target, body) in calls.iter() {
            assert_eq!(target, "AmazonSSM.GetParameters");
            assert_eq!(body["WithDecryption"], true);
            let batch = body["Names"].as_array().unwrap();
            assert!((1..=10).contains(&batch.len()));
            names.extend(batch.iter().map(|name| name.as_str().unwrap()));
        }
        assert_eq!(calls.len(), 3);
        let expected: Vec<_> = runtime_keys()
            .iter()
            .map(|k| format!("/stage/{k}"))
            .collect();
        assert_eq!(names, expected);
        assert!(names.iter().all(|name| !name.contains("admin")));
        let config = AppConfig::from_parameters(&values, false).unwrap();
        assert_eq!(config.db_username, "otec_app");
        assert_eq!(config.db_password, "db/password");
        assert_eq!(config.platform_password, "db/platform-password");
        assert_eq!(config.bsale, "billing/bsale-json");
        assert_eq!(config.billing_uf_clp_rate, 39000);
        assert!(!format!("{config:?}").contains("db/platform-password"));
        assert!(!format!("{config:?}").contains("billing/bsale-json"));
    }

    #[tokio::test]
    async fn splits_eleven_names_and_permits_absent_optional_settings() {
        let (client, requests) = fake_ssm(shuffled).await;
        let values = load_with_client(&client, "/stage", &runtime_keys()[..11])
            .await
            .unwrap();
        let calls = requests.lock().unwrap();
        let sizes: Vec<_> = calls
            .iter()
            .map(|(_, body)| body["Names"].as_array().unwrap().len())
            .collect();
        assert_eq!(sizes, [10, 1]);
        let config = AppConfig::from_parameters(&values, false).unwrap();
        assert!(config.platform_password.is_empty());
        assert!(config.bsale.is_empty());
        assert_eq!(config.billing_uf_clp_rate, 38_500);
    }

    #[tokio::test]
    async fn missing_required_setting_reports_only_the_key() {
        let (client, _) = fake_ssm(|body| {
            let mut response = shuffled(body).0;
            let name = "/stage/db/password";
            let params = response["Parameters"].as_array_mut().unwrap();
            if params.iter().any(|p| p["Name"] == name) {
                params.retain(|p| p["Name"] != name);
                response["InvalidParameters"] = json!([name]);
            }
            Json(response)
        })
        .await;
        let values = load_with_client(&client, "/stage", &runtime_keys())
            .await
            .unwrap();
        let err = AppConfig::from_parameters(&values, false).unwrap_err();
        assert_eq!(err.to_string(), "missing configuration key `db/password`");
    }

    #[tokio::test]
    async fn rejects_unrequested_parameters_without_exposing_values() {
        let (client, _) = fake_ssm(|_| {
            Json(json!({
                "Parameters": [{"Name": "/stage/db/admin-password", "Value": "synthetic-private-value"}]
            }))
        }).await;
        let result = load_with_client(&client, "/stage", &["db/host"]).await;
        assert_eq!(result.unwrap_err(), "SSM returned an unexpected parameter");
    }

    #[tokio::test]
    async fn fails_closed_on_service_error() {
        let (client, _) = fake_ssm(|_| {
            (
                axum::http::StatusCode::BAD_REQUEST,
                Json(
                    json!({"__type":"AccessDeniedException", "message":"synthetic-private-value"}),
                ),
            )
        })
        .await;
        let err = load_with_client(&client, "/stage", &["db/host"])
            .await
            .unwrap_err();
        assert_eq!(err, "SSM GetParameters failed");
    }
}
