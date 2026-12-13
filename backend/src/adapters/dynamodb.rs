//! Single-table adapter for `otec-aldia-${stage}-core`.
//!
//! - audit events: `PK=ORG#<org>#AUDIT`, `SK=TS#<iso>#<ulid>`, `GSI1PK=ORG#<org>#CLAUSE#<n>`
//! - tokens: `PK=TOKEN#<sha256>`, `SK=META`, optional TTL attribute `expires_at` (epoch seconds)
//! - readiness cache: `PK=ORG#<org>#READINESS`, `SK=CYCLE#<year>#v2` (invalidated via stale marker)
//! - rate limits: `PK=RATELIMIT#<scope>#<key>`, `SK=WIN#<epoch_minute>`, TTL `expires_at`
//! - idempotency: `PK=IDEM#<scope>#<key>`, `SK=META`, TTL `expires_at`

use async_trait::async_trait;
use aws_sdk_dynamodb::types::{AttributeValue, ReturnValue};
use aws_sdk_dynamodb::Client;
use chrono::Utc;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::domain::audit::AuditEvent;
use crate::domain::entities::{ReadinessReport, TokenRecord};
use crate::domain::nch2728::is_valid_clause_ref;
use crate::ports::{
    AuditEventStore, IdempotencyClaim, IdempotencyStore, PortError, PortResult, RateLimiter,
    ReadinessCache, TokenStore,
};

pub const GSI1: &str = "GSI1";

/// SHA-256 hex of a raw token; only the hash is ever persisted.
pub fn hash_token(raw: &str) -> String {
    hex::encode(Sha256::digest(raw.as_bytes()))
}

#[derive(Clone)]
pub struct DynamoStore {
    client: Client,
    table: String,
}

impl DynamoStore {
    pub fn new(client: Client, table: String) -> Self {
        Self { client, table }
    }

    async fn query_events(
        &self,
        index: Option<&str>,
        pk_attr: &str,
        pk: String,
        limit: i32,
    ) -> PortResult<Vec<AuditEvent>> {
        let mut q = self
            .client
            .query()
            .table_name(&self.table)
            .key_condition_expression("#pk = :pk")
            .expression_attribute_names("#pk", pk_attr)
            .expression_attribute_values(":pk", AttributeValue::S(pk))
            .scan_index_forward(false)
            .limit(limit.clamp(1, 500));
        if let Some(i) = index {
            q = q.index_name(i);
        }
        let out = q.send().await.map_err(unavailable)?;
        out.items()
            .iter()
            .map(parse_payload::<AuditEvent>)
            .collect()
    }
}

fn unavailable<E: std::fmt::Display>(e: E) -> PortError {
    PortError::Unavailable(e.to_string())
}

fn s(v: impl Into<String>) -> AttributeValue {
    AttributeValue::S(v.into())
}

fn parse_payload<T: serde::de::DeserializeOwned>(
    item: &std::collections::HashMap<String, AttributeValue>,
) -> PortResult<T> {
    let raw = item
        .get("payload")
        .and_then(|v| v.as_s().ok())
        .ok_or_else(|| PortError::Internal("item without payload".to_owned()))?;
    serde_json::from_str(raw).map_err(|e| PortError::Internal(e.to_string()))
}

#[async_trait]
impl AuditEventStore for DynamoStore {
    async fn append(&self, event: &AuditEvent) -> PortResult<()> {
        if !is_valid_clause_ref(event.clause_ref) {
            return Err(PortError::Validation("invalid NCh 2728 clause".to_owned()));
        }
        let payload =
            serde_json::to_string(event).map_err(|e| PortError::Internal(e.to_string()))?;
        let sk = event.sort_key();
        self.client
            .put_item()
            .table_name(&self.table)
            .item("PK", s(event.partition_key()))
            .item("SK", s(sk.clone()))
            .item("GSI1PK", s(event.clause_partition_key()))
            .item("GSI1SK", s(sk))
            .item("entity", s("audit_event"))
            .item("payload", s(payload))
            .condition_expression("attribute_not_exists(PK)")
            .send()
            .await
            .map_err(|e| {
                if e.as_service_error()
                    .is_some_and(|se| se.is_conditional_check_failed_exception())
                {
                    PortError::Conflict("audit event already exists".to_owned())
                } else {
                    unavailable(e)
                }
            })?;
        Ok(())
    }

    async fn list_recent(&self, organization_id: Uuid, limit: i32) -> PortResult<Vec<AuditEvent>> {
        self.query_events(None, "PK", format!("ORG#{organization_id}#AUDIT"), limit)
            .await
    }

    async fn list_by_clause(
        &self,
        organization_id: Uuid,
        clause_ref: u8,
        limit: i32,
    ) -> PortResult<Vec<AuditEvent>> {
        self.query_events(
            Some(GSI1),
            "GSI1PK",
            format!("ORG#{organization_id}#CLAUSE#{clause_ref}"),
            limit,
        )
        .await
    }
}

#[async_trait]
impl TokenStore for DynamoStore {
    async fn put(&self, token_hash: &str, record: &TokenRecord) -> PortResult<()> {
        let payload =
            serde_json::to_string(record).map_err(|e| PortError::Internal(e.to_string()))?;
        let mut req = self
            .client
            .put_item()
            .table_name(&self.table)
            .item("PK", s(format!("TOKEN#{token_hash}")))
            .item("SK", s("META"))
            .item("entity", s(record.kind.as_str()))
            .item("payload", s(payload))
            .condition_expression("attribute_not_exists(PK)");
        if let Some(exp) = record.expires_at {
            req = req.item("expires_at", AttributeValue::N(exp.timestamp().to_string()));
        }
        req.send().await.map_err(|e| {
            if e.as_service_error()
                .is_some_and(|se| se.is_conditional_check_failed_exception())
            {
                PortError::Conflict("token already exists".to_owned())
            } else {
                unavailable(e)
            }
        })?;
        Ok(())
    }

    async fn get(&self, token_hash: &str) -> PortResult<Option<TokenRecord>> {
        let out = self
            .client
            .get_item()
            .table_name(&self.table)
            .key("PK", s(format!("TOKEN#{token_hash}")))
            .key("SK", s("META"))
            .send()
            .await
            .map_err(unavailable)?;
        let Some(item) = out.item() else {
            return Ok(None);
        };
        let record: TokenRecord = parse_payload(item)?;
        // DynamoDB TTL deletion is lazy; enforce expiry on read when set.
        if let Some(exp) = record.expires_at {
            if exp <= Utc::now() {
                return Ok(None);
            }
        }
        Ok(Some(record))
    }
}

#[async_trait]
impl RateLimiter for DynamoStore {
    async fn check_and_increment(
        &self,
        scope: &str,
        key: &str,
        max_requests: u32,
        window_minutes: i64,
    ) -> PortResult<()> {
        let now_secs = Utc::now().timestamp();
        let window_secs = window_minutes.max(1) * 60;
        let bucket = now_secs / window_secs;
        let ttl = (bucket + 1) * window_secs + 60;

        let out = self
            .client
            .update_item()
            .table_name(&self.table)
            .key("PK", s(format!("RATELIMIT#{scope}#{key}")))
            .key("SK", s(format!("WIN#{bucket}")))
            .update_expression("ADD #c :one SET #exp = if_not_exists(#exp, :ttl)")
            .expression_attribute_names("#c", "count")
            .expression_attribute_names("#exp", "expires_at")
            .expression_attribute_values(":one", AttributeValue::N("1".to_owned()))
            .expression_attribute_values(":ttl", AttributeValue::N(ttl.to_string()))
            .return_values(ReturnValue::UpdatedNew)
            .send()
            .await
            .map_err(unavailable)?;

        let count: u32 = out
            .attributes()
            .and_then(|m| m.get("count"))
            .and_then(|v| v.as_n().ok())
            .and_then(|n| n.parse().ok())
            .unwrap_or(1);

        if count > max_requests {
            return Err(PortError::RateLimited);
        }
        Ok(())
    }
}

#[async_trait]
impl ReadinessCache for DynamoStore {
    async fn get(&self, organization_id: Uuid, year: i32) -> PortResult<Option<ReadinessReport>> {
        let out = self
            .client
            .get_item()
            .table_name(&self.table)
            .key("PK", s(format!("ORG#{organization_id}#READINESS")))
            .key("SK", s(format!("CYCLE#{year}#v2")))
            .consistent_read(true)
            .send()
            .await
            .map_err(unavailable)?;
        let Some(item) = out.item() else {
            return Ok(None);
        };
        if item
            .get("invalidated")
            .and_then(|v| v.as_bool().ok())
            .copied()
            .unwrap_or(false)
        {
            return Ok(None);
        }
        if let Some(exp) = item
            .get("expires_at")
            .and_then(|v| v.as_n().ok())
            .and_then(|n| n.parse::<i64>().ok())
        {
            if exp <= Utc::now().timestamp() {
                return Ok(None);
            }
        }
        parse_payload(item).map(Some)
    }

    async fn put(
        &self,
        organization_id: Uuid,
        year: i32,
        report: &ReadinessReport,
    ) -> PortResult<()> {
        let payload =
            serde_json::to_string(report).map_err(|e| PortError::Internal(e.to_string()))?;
        let ttl = Utc::now().timestamp() + 300;
        self.client
            .put_item()
            .table_name(&self.table)
            .item("PK", s(format!("ORG#{organization_id}#READINESS")))
            .item("SK", s(format!("CYCLE#{year}#v2")))
            .item("entity", s("readiness_cache"))
            .item("invalidated", AttributeValue::Bool(false))
            .item("expires_at", AttributeValue::N(ttl.to_string()))
            .item("payload", s(payload))
            .send()
            .await
            .map_err(unavailable)?;
        Ok(())
    }

    async fn invalidate(&self, organization_id: Uuid, year: i32) -> PortResult<()> {
        // Never use DeleteItem (Lambda IAM is intentionally append/write-only).
        self.client
            .put_item()
            .table_name(&self.table)
            .item("PK", s(format!("ORG#{organization_id}#READINESS")))
            .item("SK", s(format!("CYCLE#{year}#v2")))
            .item("entity", s("readiness_cache"))
            .item("invalidated", AttributeValue::Bool(true))
            .item("expires_at", AttributeValue::N("0".to_owned()))
            .send()
            .await
            .map_err(unavailable)?;
        Ok(())
    }
}

#[async_trait]
impl IdempotencyStore for DynamoStore {
    async fn try_claim(
        &self,
        scope: &str,
        key: &str,
        payload: &serde_json::Value,
        ttl_seconds: i64,
    ) -> PortResult<IdempotencyClaim> {
        let pk = format!("IDEM#{scope}#{key}");
        let raw_payload =
            serde_json::to_string(payload).map_err(|e| PortError::Internal(e.to_string()))?;
        let ttl = Utc::now().timestamp() + ttl_seconds.max(60);

        let put_res = self
            .client
            .put_item()
            .table_name(&self.table)
            .item("PK", s(pk.clone()))
            .item("SK", s("META"))
            .item("entity", s("idempotency"))
            .item("payload", s(raw_payload))
            .item("expires_at", AttributeValue::N(ttl.to_string()))
            .condition_expression("attribute_not_exists(PK)")
            .send()
            .await;

        match put_res {
            Ok(_) => Ok(IdempotencyClaim::Claimed),
            Err(e)
                if e.as_service_error()
                    .is_some_and(|se| se.is_conditional_check_failed_exception()) =>
            {
                let existing = self
                    .client
                    .get_item()
                    .table_name(&self.table)
                    .key("PK", s(pk))
                    .key("SK", s("META"))
                    .send()
                    .await
                    .map_err(unavailable)?;
                let parsed = existing
                    .item()
                    .and_then(|item| parse_payload::<serde_json::Value>(item).ok());
                Ok(IdempotencyClaim::AlreadyExists(parsed))
            }
            Err(e) => Err(unavailable(e)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_hash_is_stable_sha256_hex() {
        assert_eq!(
            hash_token("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
