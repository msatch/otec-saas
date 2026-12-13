//! Application service for per-OTEC team memberships, email invites, seat caps, and ownership transfer.

use std::sync::Arc;

use serde_json::json;
use uuid::Uuid;

use crate::application::AuditTrailService;
use crate::domain::audit::AuditEvent;
use crate::domain::billing::PlanTier;
use crate::domain::entities::{
    InviteTeamMemberInput, TeamMember, TeamOverview, TransferOwnershipInput,
    UpdateTeamMemberRoleInput,
};
use crate::domain::tenant::{Role, TenantContext};
use crate::ports::{BillingRepository, PortError, PortResult, TeamRepository};

pub struct TeamService {
    repo: Arc<dyn TeamRepository>,
    billing: Arc<dyn BillingRepository>,
    audit: Arc<AuditTrailService>,
}

impl TeamService {
    pub fn new(
        repo: Arc<dyn TeamRepository>,
        billing: Arc<dyn BillingRepository>,
        audit: Arc<AuditTrailService>,
    ) -> Self {
        Self {
            repo,
            billing,
            audit,
        }
    }

    pub async fn list_team(&self, ctx: &TenantContext) -> PortResult<TeamOverview> {
        let members = self.repo.list_members(ctx).await?;
        let sub = self.billing.get_subscription_record(ctx).await?;
        let tier = PlanTier::parse(&sub.plan).unwrap_or(PlanTier::Trial);

        let internal_seats_used = members.iter().filter(|m| m.role != "consultant").count() as i64;
        let consultant_count = members.iter().filter(|m| m.role == "consultant").count() as i64;

        Ok(TeamOverview {
            members,
            internal_seats_used,
            internal_seats_limit: tier.max_users(),
            consultant_count,
            plan: tier.as_str().to_owned(),
        })
    }

    pub async fn invite_member(
        &self,
        ctx: &TenantContext,
        input: InviteTeamMemberInput,
    ) -> PortResult<TeamMember> {
        if !ctx.can_manage_organization() {
            return Err(PortError::Forbidden);
        }

        let email = input.email.trim().to_lowercase();
        if email.len() < 5 || !email.contains('@') || email.starts_with('@') || email.ends_with('@')
        {
            return Err(PortError::Validation(
                "Ingresa un correo electrónico válido para invitar al miembro.".to_owned(),
            ));
        }

        let role = input.role.trim();
        if !matches!(role, "quality_coordinator" | "admin" | "consultant") {
            return Err(PortError::Validation(
                "El rol debe ser 'quality_coordinator', 'admin' o 'consultant'.".to_owned(),
            ));
        }

        // Enforce internal seat cap per OTEC; `consultant` is always free & exempt.
        if role != "consultant" {
            let sub = self.billing.get_subscription_record(ctx).await?;
            let tier = PlanTier::parse(&sub.plan).unwrap_or(PlanTier::Trial);
            let current_internal = self.billing.count_users(ctx).await?;
            let max_users = tier.max_users();
            if current_internal >= max_users {
                return Err(PortError::PlanLimitExceeded {
                    message: format!(
                        "Alcanzaste el límite de {max_users} usuarios internos de {}. \
                         Los consultores NCh 2728 son ilimitados, o actualiza a Plan OTEC Pro en /suscripcion.",
                        tier.display_name()
                    ),
                    details: json!({
                        "limit_kind": "users",
                        "plan": tier.as_str(),
                        "current": current_internal,
                        "max": max_users,
                    }),
                });
            }
        }

        let member = self.repo.invite_member(ctx, &email, role).await?;

        let _ = self
            .audit
            .record(AuditEvent::new(
                ctx.organization_id,
                5,
                "team.member_invited",
                Some(ctx.user_id),
                "membership",
                &member.id.to_string(),
                json!({
                    "email": member.email,
                    "role": member.role,
                    "is_pending": member.is_pending,
                }),
            ))
            .await;

        Ok(member)
    }

    pub async fn update_member_role(
        &self,
        ctx: &TenantContext,
        membership_id: Uuid,
        input: UpdateTeamMemberRoleInput,
    ) -> PortResult<TeamMember> {
        if !ctx.can_manage_organization() {
            return Err(PortError::Forbidden);
        }

        let next_role = input.role.trim();
        if !matches!(next_role, "quality_coordinator" | "admin" | "consultant") {
            return Err(PortError::Validation(
                "El rol debe ser 'quality_coordinator', 'admin' o 'consultant'. \
                 Para cambiar al dueño usa Transferir propiedad."
                    .to_owned(),
            ));
        }

        let members = self.repo.list_members(ctx).await?;
        let target = members
            .iter()
            .find(|m| m.id == membership_id)
            .ok_or(PortError::NotFound)?;

        if target.role == "owner" {
            return Err(PortError::Validation(
                "No puedes cambiar el rol del Dueño directamente. Usa Transferir propiedad."
                    .to_owned(),
            ));
        }

        // Promoting a consultant to an internal seat must respect the internal seat cap.
        if target.role == "consultant" && next_role != "consultant" {
            let sub = self.billing.get_subscription_record(ctx).await?;
            let tier = PlanTier::parse(&sub.plan).unwrap_or(PlanTier::Trial);
            let current_internal = self.billing.count_users(ctx).await?;
            let max_users = tier.max_users();
            if current_internal >= max_users {
                return Err(PortError::PlanLimitExceeded {
                    message: format!(
                        "Alcanzaste el límite de {max_users} usuarios internos de {}. \
                         Actualiza a Plan OTEC Pro en /suscripcion para promover este rol.",
                        tier.display_name()
                    ),
                    details: json!({
                        "limit_kind": "users",
                        "plan": tier.as_str(),
                        "current": current_internal,
                        "max": max_users,
                    }),
                });
            }
        }

        let updated = self
            .repo
            .update_member_role(ctx, membership_id, next_role)
            .await?;

        let _ = self
            .audit
            .record(AuditEvent::new(
                ctx.organization_id,
                5,
                "team.member_role_updated",
                Some(ctx.user_id),
                "membership",
                &updated.id.to_string(),
                json!({
                    "email": updated.email,
                    "previous_role": target.role,
                    "new_role": updated.role,
                }),
            ))
            .await;

        Ok(updated)
    }

    pub async fn remove_member(&self, ctx: &TenantContext, membership_id: Uuid) -> PortResult<()> {
        if !ctx.can_manage_organization() {
            return Err(PortError::Forbidden);
        }

        let members = self.repo.list_members(ctx).await?;
        let target = members
            .iter()
            .find(|m| m.id == membership_id)
            .ok_or(PortError::NotFound)?;

        if target.role == "owner" {
            return Err(PortError::Validation(
                "No puedes eliminar al Dueño del OTEC. Transfiere primero la propiedad a otro miembro."
                    .to_owned(),
            ));
        }

        if target.user_id == ctx.user_id {
            return Err(PortError::Validation(
                "No puedes eliminarte a ti mismo desde esta vista.".to_owned(),
            ));
        }

        self.repo.remove_member(ctx, membership_id).await?;

        let _ = self
            .audit
            .record(AuditEvent::new(
                ctx.organization_id,
                5,
                "team.member_removed",
                Some(ctx.user_id),
                "membership",
                &membership_id.to_string(),
                json!({
                    "email": target.email,
                    "role": target.role,
                }),
            ))
            .await;

        Ok(())
    }

    pub async fn transfer_ownership(
        &self,
        ctx: &TenantContext,
        input: TransferOwnershipInput,
    ) -> PortResult<()> {
        if ctx.role != Role::Owner {
            return Err(PortError::Forbidden);
        }

        let members = self.repo.list_members(ctx).await?;
        let target = members
            .iter()
            .find(|m| m.id == input.target_membership_id)
            .ok_or(PortError::NotFound)?;

        if target.user_id == ctx.user_id {
            return Err(PortError::Validation(
                "Ya eres el Dueño de este OTEC.".to_owned(),
            ));
        }

        if target.is_pending {
            return Err(PortError::Validation(
                "El usuario destino debe iniciar sesión al menos una vez antes de recibir la propiedad."
                    .to_owned(),
            ));
        }

        self.repo
            .transfer_ownership(ctx, input.target_membership_id)
            .await?;

        let _ = self
            .audit
            .record(AuditEvent::new(
                ctx.organization_id,
                5,
                "team.ownership_transferred",
                Some(ctx.user_id),
                "membership",
                &target.id.to_string(),
                json!({
                    "from_user_id": ctx.user_id,
                    "to_user_id": target.user_id,
                    "to_email": target.email,
                }),
            ))
            .await;

        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use async_trait::async_trait;
    use chrono::Utc;
    use uuid::Uuid;

    use super::*;
    use crate::domain::entities::{
        BillingEventRecord, BillingInvoiceDetails, RecordBillingMutation, SubscriptionRecord,
        UpdateBillingInvoiceInput,
    };
    use crate::ports::{AuditEventStore, BillingRepository, TeamRepository};

    struct FakeTeamRepo {
        members: Mutex<Vec<TeamMember>>,
    }

    #[async_trait]
    impl TeamRepository for FakeTeamRepo {
        async fn list_members(&self, _ctx: &TenantContext) -> PortResult<Vec<TeamMember>> {
            Ok(self.members.lock().unwrap().clone())
        }

        async fn invite_member(
            &self,
            ctx: &TenantContext,
            email: &str,
            role: &str,
        ) -> PortResult<TeamMember> {
            let member = TeamMember {
                id: Uuid::new_v4(),
                organization_id: ctx.organization_id,
                user_id: Uuid::new_v4(),
                email: email.to_owned(),
                full_name: None,
                avatar_url: None,
                role: role.to_owned(),
                is_pending: true,
                created_at: Utc::now(),
            };
            self.members.lock().unwrap().push(member.clone());
            Ok(member)
        }

        async fn update_member_role(
            &self,
            _ctx: &TenantContext,
            membership_id: Uuid,
            role: &str,
        ) -> PortResult<TeamMember> {
            let mut guard = self.members.lock().unwrap();
            let target = guard
                .iter_mut()
                .find(|m| m.id == membership_id)
                .ok_or(PortError::NotFound)?;
            target.role = role.to_owned();
            Ok(target.clone())
        }

        async fn remove_member(&self, _ctx: &TenantContext, membership_id: Uuid) -> PortResult<()> {
            let mut guard = self.members.lock().unwrap();
            let before = guard.len();
            guard.retain(|m| m.id != membership_id);
            if guard.len() == before {
                return Err(PortError::NotFound);
            }
            Ok(())
        }

        async fn transfer_ownership(
            &self,
            ctx: &TenantContext,
            target_membership_id: Uuid,
        ) -> PortResult<()> {
            let mut guard = self.members.lock().unwrap();
            for m in guard.iter_mut() {
                if m.user_id == ctx.user_id && m.role == "owner" {
                    m.role = "admin".to_owned();
                } else if m.id == target_membership_id {
                    m.role = "owner".to_owned();
                }
            }
            Ok(())
        }
    }

    struct FakeBillingRepo {
        plan: String,
        team_repo: Arc<FakeTeamRepo>,
    }

    #[async_trait]
    impl BillingRepository for FakeBillingRepo {
        async fn get_subscription_record(
            &self,
            ctx: &TenantContext,
        ) -> PortResult<SubscriptionRecord> {
            let now = Utc::now();
            Ok(SubscriptionRecord {
                organization_id: ctx.organization_id,
                plan: self.plan.clone(),
                plan_status: "active".to_owned(),
                billing_provider: None,
                billing_rut: None,
                billing_legal_name: None,
                billing_giro: None,
                billing_address: None,
                billing_municipality: None,
                billing_city: None,
                billing_email: None,
                trial_starts_at: now,
                trial_ends_at: now,
                current_period_start: None,
                current_period_end: None,
            })
        }

        async fn count_course_runs_for_plan(
            &self,
            _ctx: &TenantContext,
            _plan: &str,
            _year: i16,
        ) -> PortResult<i64> {
            Ok(0)
        }

        async fn count_users(&self, _ctx: &TenantContext) -> PortResult<i64> {
            Ok(self
                .team_repo
                .members
                .lock()
                .unwrap()
                .iter()
                .filter(|m| m.role != "consultant")
                .count() as i64)
        }

        async fn list_recent_events(
            &self,
            _ctx: &TenantContext,
            _limit: i64,
        ) -> PortResult<Vec<BillingEventRecord>> {
            Ok(vec![])
        }

        async fn apply_webhook_event(&self, _mutation: &RecordBillingMutation) -> PortResult<bool> {
            Ok(true)
        }

        async fn update_billing_invoice_details(
            &self,
            _ctx: &TenantContext,
            input: &UpdateBillingInvoiceInput,
        ) -> PortResult<BillingInvoiceDetails> {
            Ok(BillingInvoiceDetails {
                billing_rut: Some(input.billing_rut.clone()),
                billing_legal_name: Some(input.billing_legal_name.clone()),
                billing_giro: input.billing_giro.clone(),
                billing_address: Some(input.billing_address.clone()),
                billing_municipality: Some(input.billing_municipality.clone()),
                billing_city: Some(input.billing_city.clone()),
                billing_email: Some(input.billing_email.clone()),
            })
        }
    }

    struct NoopAudit;

    #[async_trait]
    impl AuditEventStore for NoopAudit {
        async fn append(&self, _event: &AuditEvent) -> PortResult<()> {
            Ok(())
        }
        async fn list_recent(&self, _org: Uuid, _limit: i32) -> PortResult<Vec<AuditEvent>> {
            Ok(vec![])
        }
        async fn list_by_clause(
            &self,
            _org: Uuid,
            _clause: u8,
            _limit: i32,
        ) -> PortResult<Vec<AuditEvent>> {
            Ok(vec![])
        }
    }

    #[tokio::test]
    async fn base_plan_enforces_internal_seat_cap_but_allows_free_consultants() {
        let org_id = Uuid::new_v4();
        let owner_id = Uuid::new_v4();
        let coord_id = Uuid::new_v4();
        let owner_ctx = TenantContext {
            organization_id: org_id,
            user_id: owner_id,
            role: Role::Owner,
        };
        let team_repo = Arc::new(FakeTeamRepo {
            members: Mutex::new(vec![
                TeamMember {
                    id: Uuid::new_v4(),
                    organization_id: org_id,
                    user_id: owner_id,
                    email: "dueno@otec.cl".to_owned(),
                    full_name: Some("Dueño OTEC".to_owned()),
                    avatar_url: None,
                    role: "owner".to_owned(),
                    is_pending: false,
                    created_at: Utc::now(),
                },
                TeamMember {
                    id: Uuid::new_v4(),
                    organization_id: org_id,
                    user_id: coord_id,
                    email: "calidad@otec.cl".to_owned(),
                    full_name: Some("Encargada Calidad".to_owned()),
                    avatar_url: None,
                    role: "quality_coordinator".to_owned(),
                    is_pending: false,
                    created_at: Utc::now(),
                },
            ]),
        });
        let billing_repo = Arc::new(FakeBillingRepo {
            plan: "base".to_owned(),
            team_repo: team_repo.clone(),
        });
        let svc = TeamService::new(
            team_repo,
            billing_repo,
            Arc::new(AuditTrailService::new(Arc::new(NoopAudit))),
        );

        // 3rd internal user on Base plan (max 2) must fail with PlanLimitExceeded
        let internal_err = svc
            .invite_member(
                &owner_ctx,
                InviteTeamMemberInput {
                    email: "extra@otec.cl".to_owned(),
                    role: "admin".to_owned(),
                },
            )
            .await
            .unwrap_err();
        assert!(matches!(internal_err, PortError::PlanLimitExceeded { .. }));

        // Inviting a consultant on Base plan must succeed even when internal seats are full
        let consultant = svc
            .invite_member(
                &owner_ctx,
                InviteTeamMemberInput {
                    email: "consultor@nch2728.cl".to_owned(),
                    role: "consultant".to_owned(),
                },
            )
            .await
            .expect("consultant seat should be free and exempt");
        assert_eq!(consultant.role, "consultant");

        let overview = svc.list_team(&owner_ctx).await.unwrap();
        assert_eq!(overview.internal_seats_used, 2);
        assert_eq!(overview.internal_seats_limit, 2);
        assert_eq!(overview.consultant_count, 1);
    }

    #[tokio::test]
    async fn ownership_transfer_requires_owner_and_active_target() {
        let org_id = Uuid::new_v4();
        let owner_id = Uuid::new_v4();
        let admin_user_id = Uuid::new_v4();
        let active_admin_membership_id = Uuid::new_v4();
        let pending_membership_id = Uuid::new_v4();

        let team_repo = Arc::new(FakeTeamRepo {
            members: Mutex::new(vec![
                TeamMember {
                    id: Uuid::new_v4(),
                    organization_id: org_id,
                    user_id: owner_id,
                    email: "dueno@otec.cl".to_owned(),
                    full_name: Some("Dueño".to_owned()),
                    avatar_url: None,
                    role: "owner".to_owned(),
                    is_pending: false,
                    created_at: Utc::now(),
                },
                TeamMember {
                    id: active_admin_membership_id,
                    organization_id: org_id,
                    user_id: admin_user_id,
                    email: "admin@otec.cl".to_owned(),
                    full_name: Some("Admin".to_owned()),
                    avatar_url: None,
                    role: "admin".to_owned(),
                    is_pending: false,
                    created_at: Utc::now(),
                },
                TeamMember {
                    id: pending_membership_id,
                    organization_id: org_id,
                    user_id: Uuid::new_v4(),
                    email: "pendiente@otec.cl".to_owned(),
                    full_name: None,
                    avatar_url: None,
                    role: "admin".to_owned(),
                    is_pending: true,
                    created_at: Utc::now(),
                },
            ]),
        });
        let billing_repo = Arc::new(FakeBillingRepo {
            plan: "pro".to_owned(),
            team_repo: team_repo.clone(),
        });
        let svc = TeamService::new(
            team_repo,
            billing_repo,
            Arc::new(AuditTrailService::new(Arc::new(NoopAudit))),
        );

        let admin_ctx = TenantContext {
            organization_id: org_id,
            user_id: admin_user_id,
            role: Role::Admin,
        };
        let forbidden = svc
            .transfer_ownership(
                &admin_ctx,
                TransferOwnershipInput {
                    target_membership_id: active_admin_membership_id,
                },
            )
            .await
            .unwrap_err();
        assert!(matches!(forbidden, PortError::Forbidden));

        let owner_ctx = TenantContext {
            organization_id: org_id,
            user_id: owner_id,
            role: Role::Owner,
        };
        let pending_err = svc
            .transfer_ownership(
                &owner_ctx,
                TransferOwnershipInput {
                    target_membership_id: pending_membership_id,
                },
            )
            .await
            .unwrap_err();
        assert!(matches!(pending_err, PortError::Validation(_)));

        svc.transfer_ownership(
            &owner_ctx,
            TransferOwnershipInput {
                target_membership_id: active_admin_membership_id,
            },
        )
        .await
        .expect("transfer to active member should succeed");

        let overview = svc.list_team(&owner_ctx).await.unwrap();
        let new_owner = overview
            .members
            .iter()
            .find(|m| m.id == active_admin_membership_id)
            .unwrap();
        assert_eq!(new_owner.role, "owner");
    }
}
