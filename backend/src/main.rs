#![allow(dead_code)]

mod adapters;
mod app;
mod application;
mod config;
mod domain;
mod http;
mod ports;

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::{json, Value};
use tower::ServiceExt;
use tracing_subscriber::EnvFilter;

use crate::app::AppState;
use crate::domain::jwt::base64_encode;

const MAX_RESPONSE_BODY_BYTES: usize = 10 * 1024 * 1024;

fn is_binary_content_type(ct: Option<&str>) -> bool {
    let Some(ct) = ct else {
        return false;
    };
    let lower = ct.to_ascii_lowercase();
    lower.starts_with("application/pdf")
        || lower.starts_with("application/zip")
        || lower.starts_with("application/octet-stream")
        || lower.starts_with("image/")
}

/// Dispatches either a scheduled EventBridge task (`{"task":"daily_reminders"}`)
/// or an API Gateway HTTP event routed through the Axum `Router`.
async fn dispatch_lambda_event(
    payload: Value,
    router: axum::Router,
    state: Arc<AppState>,
) -> Result<Value, lambda_http::Error> {
    if payload["task"] == "mail" {
        application::lifecycle::drain(&state).await?;
        return Ok(json!({"ok":true}));
    }
    if let Some(records) = payload["Records"].as_array() {
        application::lifecycle::feedback(&state, records).await?;
        return Ok(json!({"ok":true}));
    }
    if payload["task"] == "billing_reconcile" {
        http::routes::mp::run(&state).await?;
        return Ok(json!({"ok":true}));
    }
    if payload.get("task").and_then(Value::as_str) == Some("daily_reminders") {
        let report = state.reminders.run_daily_reminders().await?;
        return Ok(serde_json::to_value(report)?);
    }

    let raw = serde_json::to_string(&payload)?;
    let lambda_req = lambda_http::request::from_str(&raw)?;
    let (parts, body) = lambda_req.into_parts();
    let axum_body = match body {
        lambda_http::Body::Empty => axum::body::Body::empty(),
        lambda_http::Body::Text(s) => axum::body::Body::from(s),
        lambda_http::Body::Binary(b) => axum::body::Body::from(b),
    };
    let axum_req = axum::http::Request::from_parts(parts, axum_body);
    let axum_res = router.oneshot(axum_req).await?;

    let status_code = axum_res.status().as_u16();
    let mut headers_map: HashMap<String, String> = HashMap::new();
    let mut set_cookies: Vec<String> = Vec::new();
    for (name, value) in axum_res.headers() {
        if let Ok(v) = value.to_str() {
            if *name == axum::http::header::SET_COOKIE {
                set_cookies.push(v.to_owned());
            } else {
                headers_map.insert(name.as_str().to_owned(), v.to_owned());
            }
        }
    }
    let content_type = headers_map.get("content-type").map(String::as_str);
    let binary = is_binary_content_type(content_type);
    let bytes = axum::body::to_bytes(axum_res.into_body(), MAX_RESPONSE_BODY_BYTES).await?;
    let (body_str, is_base64) = if binary {
        (base64_encode(&bytes), true)
    } else {
        match String::from_utf8(bytes.to_vec()) {
            Ok(text) => (text, false),
            Err(err) => (base64_encode(err.as_bytes()), true),
        }
    };

    let mut resp = json!({
        "statusCode": status_code,
        "headers": headers_map,
        "body": body_str,
        "isBase64Encoded": is_base64,
    });
    if !set_cookies.is_empty() {
        resp["cookies"] = json!(set_cookies);
    }
    Ok(resp)
}

#[tokio::main]
async fn main() -> Result<(), lambda_http::Error> {
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .with_current_span(false)
        .without_time()
        .init();

    let config = config::AppConfig::load().await?;
    let state = app::build_state(config).await;
    let router = http::routes::router(state.clone());

    let run_local = std::env::var("RUN_LOCAL").is_ok_and(|v| v == "1")
        || std::env::var("AWS_LAMBDA_RUNTIME_API").is_err();

    if run_local {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:8080").await?;
        tracing::info!("listening on http://127.0.0.1:8080");
        axum::serve(listener, router).await?;
    } else {
        lambda_http::lambda_runtime::run(lambda_http::lambda_runtime::service_fn(
            |event: lambda_http::lambda_runtime::LambdaEvent<Value>| {
                let router = router.clone();
                let state = state.clone();
                async move { dispatch_lambda_event(event.payload, router, state).await }
            },
        ))
        .await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_binary_content_types() {
        assert!(is_binary_content_type(Some("application/pdf")));
        assert!(is_binary_content_type(Some("application/zip")));
        assert!(is_binary_content_type(Some("image/png")));
        assert!(!is_binary_content_type(Some("application/json")));
        assert!(!is_binary_content_type(None));
    }

    #[test]
    fn preserves_multiple_set_cookie_headers_separately() {
        let mut h = axum::http::HeaderMap::new();
        h.append(
            axum::http::header::SET_COOKIE,
            "otec_access_token=a; Path=/; HttpOnly".parse().unwrap(),
        );
        h.append(
            axum::http::header::SET_COOKIE,
            "otec_refresh_token=b; Path=/api/v1/auth; HttpOnly"
                .parse()
                .unwrap(),
        );
        let cookies: Vec<String> = h
            .get_all(axum::http::header::SET_COOKIE)
            .iter()
            .filter_map(|v| v.to_str().ok().map(str::to_owned))
            .collect();
        assert_eq!(cookies.len(), 2);
    }
}
