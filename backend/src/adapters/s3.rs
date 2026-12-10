use std::time::Duration;

use async_trait::async_trait;
use aws_sdk_s3::presigning::PresigningConfig;
use aws_sdk_s3::Client;
use uuid::Uuid;

use crate::ports::{EvidenceStorage, PortError, PortResult};

/// Enforces `orgs/{organization_id}/...` and rejects traversal / odd segments.
pub fn validate_key(organization_id: Uuid, key: &str) -> PortResult<()> {
    let prefix = format!("orgs/{organization_id}/");
    let rest = key
        .strip_prefix(&prefix)
        .ok_or_else(|| PortError::Validation("invalid storage key".to_owned()))?;
    let bad = rest.is_empty()
        || key.contains('\\')
        || key.contains('\0')
        || rest
            .split('/')
            .any(|seg| seg.is_empty() || seg == "." || seg == "..");
    if bad {
        return Err(PortError::Validation("invalid storage key".to_owned()));
    }
    Ok(())
}

pub struct S3Evidence {
    client: Client,
    bucket: String,
}

impl S3Evidence {
    pub fn new(client: Client, bucket: String) -> Self {
        Self { client, bucket }
    }
}

fn presign_cfg(ttl: Duration) -> PortResult<PresigningConfig> {
    PresigningConfig::expires_in(ttl).map_err(|e| PortError::Internal(e.to_string()))
}

#[async_trait]
impl EvidenceStorage for S3Evidence {
    async fn presign_put(
        &self,
        organization_id: Uuid,
        key: &str,
        content_type: &str,
        ttl: Duration,
    ) -> PortResult<String> {
        validate_key(organization_id, key)?;
        let req = self
            .client
            .put_object()
            .bucket(&self.bucket)
            .key(key)
            .content_type(content_type)
            .presigned(presign_cfg(ttl)?)
            .await
            .map_err(|e| PortError::Unavailable(e.to_string()))?;
        Ok(req.uri().to_owned())
    }

    async fn presign_get(
        &self,
        organization_id: Uuid,
        key: &str,
        ttl: Duration,
    ) -> PortResult<String> {
        validate_key(organization_id, key)?;
        let req = self
            .client
            .get_object()
            .bucket(&self.bucket)
            .key(key)
            .presigned(presign_cfg(ttl)?)
            .await
            .map_err(|e| PortError::Unavailable(e.to_string()))?;
        Ok(req.uri().to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_scoped_keys() {
        let org = Uuid::nil();
        assert!(validate_key(org, &format!("orgs/{org}/evidence/a.pdf")).is_ok());
    }

    #[test]
    fn rejects_other_org_traversal_and_empty() {
        let org = Uuid::nil();
        let other = Uuid::from_u128(1);
        assert!(validate_key(org, &format!("orgs/{other}/a.pdf")).is_err());
        assert!(validate_key(org, &format!("orgs/{org}/../{other}/a.pdf")).is_err());
        assert!(validate_key(org, &format!("orgs/{org}/")).is_err());
        assert!(validate_key(org, &format!("orgs/{org}//a")).is_err());
        assert!(validate_key(org, &format!("orgs/{org}/a\\b")).is_err());
        assert!(validate_key(org, "a.pdf").is_err());
    }
}
