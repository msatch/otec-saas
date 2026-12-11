use std::collections::HashMap;

use aws_sdk_ssm::Client;

/// Loads all parameters under `prefix` (recursive, decrypted). Keys are returned
/// relative to the prefix, e.g. `db/host`.
pub async fn load_parameters(
    prefix: &str,
) -> Result<HashMap<String, String>, Box<aws_sdk_ssm::Error>> {
    let shared = aws_config::load_defaults(aws_config::BehaviorVersion::latest()).await;
    let client = Client::new(&shared);
    let normalized = format!("{}/", prefix.trim_end_matches('/'));
    let mut out = HashMap::new();
    let mut pages = client
        .get_parameters_by_path()
        .path(prefix)
        .recursive(true)
        .with_decryption(true)
        .into_paginator()
        .send();
    while let Some(page) = pages.next().await {
        let page = page.map_err(|e| Box::new(aws_sdk_ssm::Error::from(e)))?;
        for p in page.parameters() {
            if let (Some(name), Some(value)) = (p.name(), p.value()) {
                let key = name.strip_prefix(&normalized).unwrap_or(name);
                out.insert(key.to_owned(), value.to_owned());
            }
        }
    }
    Ok(out)
}
