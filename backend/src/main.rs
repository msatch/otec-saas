// Skeleton: some ports/entities are wired in later build phases.
#![allow(dead_code)]

mod adapters;
mod app;
mod application;
mod config;
mod domain;
mod http;
mod ports;

use tracing_subscriber::EnvFilter;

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
    let router = http::routes::router(state);

    let run_local = std::env::var("RUN_LOCAL").is_ok_and(|v| v == "1")
        || std::env::var("AWS_LAMBDA_RUNTIME_API").is_err();

    if run_local {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:8080").await?;
        tracing::info!("listening on http://127.0.0.1:8080");
        axum::serve(listener, router).await?;
    } else {
        lambda_http::run(router).await?;
    }
    Ok(())
}
