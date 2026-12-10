use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Immutable, chronologically ordered evidence event mapped to an NCh 2728 clause.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AuditEvent {
    pub organization_id: Uuid,
    pub event_id: String,
    pub occurred_at: DateTime<Utc>,
    pub clause_ref: u8,
    pub action: String,
    pub actor_user_id: Option<Uuid>,
    pub entity_type: String,
    pub entity_id: String,
    pub details: serde_json::Value,
}

impl AuditEvent {
    pub fn new(
        organization_id: Uuid,
        clause_ref: u8,
        action: &str,
        actor_user_id: Option<Uuid>,
        entity_type: &str,
        entity_id: &str,
        details: serde_json::Value,
    ) -> Self {
        Self {
            organization_id,
            event_id: ulid::Ulid::new().to_string(),
            occurred_at: Utc::now(),
            clause_ref,
            action: action.to_owned(),
            actor_user_id,
            entity_type: entity_type.to_owned(),
            entity_id: entity_id.to_owned(),
            details,
        }
    }

    /// `TS#<iso8601>#<ulid>`, lexicographically sortable.
    pub fn sort_key(&self) -> String {
        format!(
            "TS#{}#{}",
            self.occurred_at
                .to_rfc3339_opts(SecondsFormat::Millis, true),
            self.event_id
        )
    }

    pub fn partition_key(&self) -> String {
        format!("ORG#{}#AUDIT", self.organization_id)
    }

    pub fn clause_partition_key(&self) -> String {
        format!("ORG#{}#CLAUSE#{}", self.organization_id, self.clause_ref)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_scoped_and_sortable() {
        let org = Uuid::nil();
        let a = AuditEvent::new(
            org,
            8,
            "course.closed",
            None,
            "course_run",
            "1",
            serde_json::json!({}),
        );
        assert_eq!(a.partition_key(), format!("ORG#{org}#AUDIT"));
        assert_eq!(a.clause_partition_key(), format!("ORG#{org}#CLAUSE#8"));
        assert!(a.sort_key().starts_with("TS#"));
        assert!(a.sort_key().ends_with(&a.event_id));
    }
}
