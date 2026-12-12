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
