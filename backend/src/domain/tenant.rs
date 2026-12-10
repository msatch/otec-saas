use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    Owner,
    QualityCoordinator,
    Admin,
    Consultant,
}

impl Role {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "owner" => Some(Self::Owner),
            "quality_coordinator" => Some(Self::QualityCoordinator),
            "admin" => Some(Self::Admin),
            "consultant" => Some(Self::Consultant),
            _ => None,
        }
    }
}

/// Authenticated request scope. Every repository call takes one.
#[derive(Debug, Clone)]
pub struct TenantContext {
    pub organization_id: Uuid,
    pub user_id: Uuid,
    pub role: Role,
}

impl TenantContext {
    /// Can create/modify operational records (courses, relators, surveys...).
    pub fn can_write(&self) -> bool {
        !matches!(self.role, Role::Consultant)
    }

    /// Can manage memberships, billing and audit-room links.
    pub fn can_manage_organization(&self) -> bool {
        matches!(self.role, Role::Owner | Role::Admin)
    }

    /// Can approve SGC documents and verify CAPA efficacy.
    pub fn can_approve_quality(&self) -> bool {
        matches!(self.role, Role::Owner | Role::QualityCoordinator)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx(role: Role) -> TenantContext {
        TenantContext {
            organization_id: Uuid::nil(),
            user_id: Uuid::nil(),
            role,
        }
    }

    #[test]
    fn rbac_matrix() {
        assert!(ctx(Role::Owner).can_write());
        assert!(!ctx(Role::Consultant).can_write());
        assert!(ctx(Role::Admin).can_manage_organization());
        assert!(!ctx(Role::QualityCoordinator).can_manage_organization());
        assert!(ctx(Role::QualityCoordinator).can_approve_quality());
        assert!(!ctx(Role::Admin).can_approve_quality());
    }

    #[test]
    fn role_parse() {
        assert_eq!(Role::parse("consultant"), Some(Role::Consultant));
        assert_eq!(Role::parse("root"), None);
    }
}
