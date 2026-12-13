//! Application service for Phase 6 Billing, Webhooks (Flow.cl & Mercado Pago) & Plan Gating.

use std::sync::Arc;

use async_trait::async_trait;
use chrono::{Datelike, Duration, Utc};
use serde_json::json;

use crate::config::AppConfig;
use crate::domain::audit::AuditEvent;
use crate::domain::billing::{
    available_plans, enforce_plan_limit, is_subscription_blocked, map_flow_status,
    map_mercado_pago_status, trial_days_remaining, uf_to_clp, verify_flow_signature,
    verify_mercado_pago_signature, BillingProvider, PlanAction, PlanGateError, PlanTier,
    WebhookStatusOutcome,
};
use crate::domain::entities::{
    BillingInvoiceDetails, CheckoutSession, CreateCheckoutInput, FlowWebhookPayload,
    MercadoPagoWebhookPayload, RecordBillingMutation, SubscriptionCapabilities,
    SubscriptionOverview, SubscriptionUsage, UpdateBillingInvoiceInput, WebhookAck,
};
use crate::domain::rut::Rut;
use crate::domain::tenant::TenantContext;
use crate::ports::{
    AuditEventStore, BillingRepository, IdempotencyClaim, IdempotencyStore, PlanGate, PortError,
    PortResult,
};

const WEBHOOK_IDEM_TTL_SECS: i64 = 30 * 24 * 60 * 60;

#[derive(Debug, Clone)]
pub struct BillingConfig {
    pub flow_api_key: String,
    pub flow_secret_key: String,
    pub mercado_pago_access_token: String,
    pub mercado_pago_webhook_secret: String,
    pub uf_clp_rate: i32,
    pub public_base_url: String,
}

impl From<&AppConfig> for BillingConfig {
    fn from(cfg: &AppConfig) -> Self {
        Self {
            flow_api_key: cfg.flow_api_key.clone(),
            flow_secret_key: cfg.flow_secret_key.clone(),
            mercado_pago_access_token: cfg.mercado_pago_access_token.clone(),
            mercado_pago_webhook_secret: cfg.mercado_pago_webhook_secret.clone(),
            uf_clp_rate: cfg.billing_uf_clp_rate,
            public_base_url: cfg.public_base_url.clone(),
        }
    }
}

pub struct BillingService {
    repo: Arc<dyn BillingRepository>,
    idempotency: Arc<dyn IdempotencyStore>,
    audit: Arc<dyn AuditEventStore>,
    cfg: BillingConfig,
}

impl BillingService {
    pub fn new(
        repo: Arc<dyn BillingRepository>,
        idempotency: Arc<dyn IdempotencyStore>,
        audit: Arc<dyn AuditEventStore>,
        cfg: BillingConfig,
    ) -> Self {
        Self {
            repo,
            idempotency,
            audit,
            cfg,
        }
    }

    pub async fn get_subscription(&self, ctx: &TenantContext) -> PortResult<SubscriptionOverview> {
        let now = Utc::now();
        let year = now.year() as i16;
        let sub = self.repo.get_subscription_record(ctx).await?;
        let tier = PlanTier::parse(&sub.plan).unwrap_or(PlanTier::Trial);
        let course_runs_used = self
            .repo
            .count_course_runs_for_plan(ctx, tier.as_str(), year)
            .await?;
        let users_used = self.repo.count_users(ctx).await?;
        let recent_events = self.repo.list_recent_events(ctx, 20).await?;

        let price_uf = tier.price_uf();
        let estimated_clp = uf_to_clp(price_uf, self.cfg.uf_clp_rate);

        Ok(SubscriptionOverview {
            organization_id: sub.organization_id,
            plan: tier.as_str().to_owned(),
            plan_name: tier.display_name().to_owned(),
            plan_status: sub.plan_status.clone(),
            price_uf,
            uf_clp_rate: self.cfg.uf_clp_rate,
            estimated_clp,
            billing_provider: sub.billing_provider,
            invoice_details: BillingInvoiceDetails {
                billing_rut: sub.billing_rut,
                billing_legal_name: sub.billing_legal_name,
                billing_giro: sub.billing_giro,
                billing_address: sub.billing_address,
                billing_municipality: sub.billing_municipality,
                billing_city: sub.billing_city,
                billing_email: sub.billing_email,
            },
            trial_starts_at: sub.trial_starts_at,
            trial_ends_at: sub.trial_ends_at,
            trial_days_remaining: trial_days_remaining(tier.as_str(), sub.trial_ends_at, now),
            current_period_start: sub.current_period_start,
            current_period_end: sub.current_period_end,
            is_blocked: is_subscription_blocked(
                tier.as_str(),
                &sub.plan_status,
                sub.trial_ends_at,
                now,
            ),
            usage: SubscriptionUsage {
                course_runs_used,
                course_runs_limit: tier.max_course_runs(),
                users_used,
                users_limit: tier.max_users(),
            },
            capabilities: SubscriptionCapabilities {
                annual_zip_export: tier.annual_zip_export(),
                custom_diploma_template: tier.custom_diploma_template(),
            },
            available_plans: available_plans(self.cfg.uf_clp_rate),
            recent_events,
        })
    }

    pub async fn create_checkout(
        &self,
        ctx: &TenantContext,
        input: CreateCheckoutInput,
    ) -> PortResult<CheckoutSession> {
        if !ctx.can_manage_organization() {
            return Err(PortError::Forbidden);
        }
        let tier = match PlanTier::parse(&input.plan) {
            Some(t @ (PlanTier::Base | PlanTier::Pro)) => t,
            _ => {
                return Err(PortError::Validation(
                    "plan debe ser 'base' o 'pro'".to_owned(),
                ));
            }
        };
        let provider = BillingProvider::parse(&input.provider).ok_or_else(|| {
            PortError::Validation("provider debe ser 'flow' o 'mercado_pago'".to_owned())
        })?;

        let now = Utc::now();
        let checkout_id = format!("chk_{}", ulid::Ulid::new());
        let amount_uf = tier.price_uf();
        let amount_clp = uf_to_clp(amount_uf, self.cfg.uf_clp_rate);
        let expires_at = now + Duration::hours(1);

        let default_return = format!(
            "{}/suscripcion?checkout=success",
            self.cfg.public_base_url.trim_end_matches('/')
        );
        let return_url = input
            .return_url
            .as_deref()
            .map(str::trim)
            .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
            .unwrap_or(&default_return);

        let checkout_url = match provider {
            BillingProvider::Flow => {
                if self.cfg.flow_api_key.trim().is_empty() {
                    let sep = if return_url.contains('?') { '&' } else { '?' };
                    format!(
                        "{return_url}{sep}checkout_id={checkout_id}&provider=flow&plan={}",
                        tier.as_str()
                    )
                } else {
                    format!("https://www.flow.cl/app/web/pay.php?token={checkout_id}")
                }
            }
            BillingProvider::MercadoPago => {
                if self.cfg.mercado_pago_access_token.trim().is_empty() {
                    let sep = if return_url.contains('?') { '&' } else { '?' };
                    format!(
                        "{return_url}{sep}checkout_id={checkout_id}&provider=mercado_pago&plan={}",
                        tier.as_str()
                    )
                } else {
                    format!(
                        "https://www.mercadopago.cl/subscriptions/checkout?preapproval_plan_id={checkout_id}"
                    )
                }
            }
        };

        self.audit
            .append(&AuditEvent::new(
                ctx.organization_id,
                4,
                "billing_checkout_created",
                Some(ctx.user_id),
                "billing_checkout",
                &checkout_id,
                json!({
                    "provider": provider.as_str(),
                    "plan": tier.as_str(),
                    "amount_uf": amount_uf,
                    "amount_clp": amount_clp,
                }),
            ))
            .await?;

        Ok(CheckoutSession {
            checkout_id,
            provider: provider.as_str().to_owned(),
            plan: tier.as_str().to_owned(),
            amount_uf,
            amount_clp,
            checkout_url,
            expires_at,
        })
    }

    pub async fn process_flow_webhook(
        &self,
        raw_body: &[u8],
        header_sig: Option<&str>,
    ) -> PortResult<WebhookAck> {
        let payload: FlowWebhookPayload = serde_json::from_slice(raw_body)
            .map_err(|_| PortError::Validation("Payload JSON de Flow.cl inválido".to_owned()))?;

        let mut canonical_fields: Vec<(&str, String)> = vec![
            ("organization_id", payload.organization_id.to_string()),
            ("plan", payload.plan.clone()),
            ("status", payload.status.clone()),
        ];
        if let Some(ref eid) = payload.event_id {
            canonical_fields.push(("event_id", eid.clone()));
        }
        if let Some(ref tok) = payload.token {
            canonical_fields.push(("token", tok.clone()));
        }
        if let Some(amt) = payload.amount_clp {
            canonical_fields.push(("amount_clp", amt.to_string()));
        }
        if let Some(ref cid) = payload.customer_id {
            canonical_fields.push(("customer_id", cid.clone()));
        }
        if let Some(ref sid) = payload.subscription_id {
            canonical_fields.push(("subscription_id", sid.clone()));
        }

        if !verify_flow_signature(
            &self.cfg.flow_secret_key,
            raw_body,
            header_sig,
            &canonical_fields,
            payload.s.as_deref(),
        ) {
            return Err(PortError::InvalidWebhookSignature);
        }

        let external_event_id = payload
            .event_id
            .as_deref()
            .or(payload.token.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| PortError::Validation("event_id o token requerido".to_owned()))?
            .to_owned();

        let tier = match PlanTier::parse(&payload.plan) {
            Some(t @ (PlanTier::Base | PlanTier::Pro)) => Some(t),
            _ => None,
        };
        let outcome = map_flow_status(&payload.status);
        let raw_json: serde_json::Value =
            serde_json::from_slice(raw_body).unwrap_or_else(|_| json!({}));

        self.apply_verified_webhook(
            BillingProvider::Flow,
            payload.organization_id,
            &external_event_id,
            tier,
            outcome,
            payload.amount_clp,
            payload.customer_id,
            payload.subscription_id,
            raw_json,
        )
        .await
    }

    pub async fn process_mercado_pago_webhook(
        &self,
        raw_body: &[u8],
        x_signature: Option<&str>,
        x_request_id: Option<&str>,
    ) -> PortResult<WebhookAck> {
        let payload: MercadoPagoWebhookPayload =
            serde_json::from_slice(raw_body).map_err(|_| {
                PortError::Validation("Payload JSON de Mercado Pago inválido".to_owned())
            })?;

        if !verify_mercado_pago_signature(
            &self.cfg.mercado_pago_webhook_secret,
            x_signature,
            x_request_id,
            &payload.data.id,
        ) {
            return Err(PortError::InvalidWebhookSignature);
        }

        let external_event_id = payload.id.trim().to_owned();
        if external_event_id.is_empty() {
            return Err(PortError::Validation(
                "id de evento Mercado Pago requerido".to_owned(),
            ));
        }

        let status_str = payload
            .metadata
            .status
            .as_deref()
            .or(payload.action.as_deref())
            .unwrap_or("");
        let tier = match PlanTier::parse(&payload.metadata.plan) {
            Some(t @ (PlanTier::Base | PlanTier::Pro)) => Some(t),
            _ => None,
        };
        let outcome = map_mercado_pago_status(status_str);
        let raw_json: serde_json::Value =
            serde_json::from_slice(raw_body).unwrap_or_else(|_| json!({}));

        self.apply_verified_webhook(
            BillingProvider::MercadoPago,
            payload.metadata.organization_id,
            &external_event_id,
            tier,
            outcome,
            payload.metadata.amount_clp,
            payload.metadata.customer_id,
            Some(payload.data.id),
            raw_json,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    async fn apply_verified_webhook(
        &self,
        provider: BillingProvider,
        organization_id: uuid::Uuid,
        external_event_id: &str,
        tier: Option<PlanTier>,
        outcome: WebhookStatusOutcome,
        amount_clp: Option<i32>,
        customer_id: Option<String>,
        subscription_id: Option<String>,
        payload_json: serde_json::Value,
    ) -> PortResult<WebhookAck> {
        let now = Utc::now();

        // Validate payload semantics BEFORE claiming idempotency so malformed retries are not burned.
        let (
            event_type,
            new_plan,
            new_plan_status,
            only_if_active,
            period_start,
            period_end,
            event_status,
            audit_action,
        ) = match outcome {
            WebhookStatusOutcome::Activated => {
                let active_tier = tier.ok_or_else(|| {
                    PortError::Validation(
                        "plan debe ser 'base' o 'pro' para activar suscripción".to_owned(),
                    )
                })?;
                (
                    "subscription.activated",
                    Some(active_tier.as_str().to_owned()),
                    Some("active".to_owned()),
                    false,
                    Some(now),
                    Some(now + Duration::days(30)),
                    "processed",
                    Some("billing_plan_activated"),
                )
            }
            WebhookStatusOutcome::PaymentFailed => (
                "payment.failed",
                None,
                Some("past_due".to_owned()),
                true,
                None,
                None,
                "failed",
                Some("billing_payment_failed"),
            ),
            WebhookStatusOutcome::Canceled => (
                "subscription.canceled",
                None,
                Some("canceled".to_owned()),
                false,
                None,
                None,
                "processed",
                Some("billing_plan_canceled"),
            ),
            WebhookStatusOutcome::Ignored => (
                "webhook.ignored",
                None,
                None,
                false,
                None,
                None,
                "ignored",
                None,
            ),
        };

        let idem_scope = format!("billing#{}", provider.as_str());
        let idem_payload = json!({
            "provider": provider.as_str(),
            "organization_id": organization_id,
            "processed_at": now,
        });

        match self
            .idempotency
            .try_claim(
                &idem_scope,
                external_event_id,
                &idem_payload,
                WEBHOOK_IDEM_TTL_SECS,
            )
            .await?
        {
            IdempotencyClaim::AlreadyExists(_) => {
                return Ok(WebhookAck {
                    ok: true,
                    idempotent_replay: true,
                });
            }
            IdempotencyClaim::Claimed => {}
        }

        let amount_uf = tier.map(PlanTier::price_uf);
        let resolved_clp =
            amount_clp.or_else(|| amount_uf.map(|uf| uf_to_clp(uf, self.cfg.uf_clp_rate)));

        let mutation = RecordBillingMutation {
            organization_id,
            provider: provider.as_str().to_owned(),
            external_event_id: external_event_id.to_owned(),
            event_type: event_type.to_owned(),
            plan: tier.map(|t| t.as_str().to_owned()),
            new_plan,
            new_plan_status,
            only_if_active,
            amount_uf,
            amount_clp: resolved_clp,
            customer_id,
            subscription_id,
            period_start,
            period_end,
            event_status: event_status.to_owned(),
            payload_json,
        };

        let newly_applied = self.repo.apply_webhook_event(&mutation).await?;
        if !newly_applied {
            return Ok(WebhookAck {
                ok: true,
                idempotent_replay: true,
            });
        }

        if let Some(action) = audit_action {
            self.audit
                .append(&AuditEvent::new(
                    organization_id,
                    4,
                    action,
                    None,
                    "billing_subscription",
                    external_event_id,
                    json!({
                        "provider": provider.as_str(),
                        "plan": tier.map(PlanTier::as_str),
                        "event_type": event_type,
                        "amount_uf": amount_uf,
                        "amount_clp": resolved_clp,
                    }),
                ))
                .await?;
        }

        Ok(WebhookAck {
            ok: true,
            idempotent_replay: false,
        })
    }

    pub async fn update_invoice_details(
        &self,
        ctx: &TenantContext,
        input: UpdateBillingInvoiceInput,
    ) -> PortResult<BillingInvoiceDetails> {
        if !ctx.can_manage_organization() {
            return Err(PortError::Forbidden);
        }
        let parsed_rut = Rut::parse(&input.billing_rut).map_err(|_| {
            PortError::Validation(
                "El RUT de facturación no es válido (ej: 76.123.456-0).".to_owned(),
            )
        })?;
        let legal_name = input.billing_legal_name.trim().to_owned();
        if legal_name.len() < 3 || legal_name.len() > 160 {
            return Err(PortError::Validation(
                "La Razón Social de facturación debe tener entre 3 y 160 caracteres.".to_owned(),
            ));
        }
        let email = input.billing_email.trim().to_lowercase();
        if email.len() < 5 || !email.contains('@') {
            return Err(PortError::Validation(
                "Ingresa un correo válido para recepción de Factura Electrónica (DTE).".to_owned(),
            ));
        }
        let giro = input
            .billing_giro
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);

        let sanitized = UpdateBillingInvoiceInput {
            billing_rut: parsed_rut.formatted(),
            billing_legal_name: legal_name,
            billing_giro: giro,
            billing_address: input.billing_address,
            billing_municipality: input.billing_municipality,
            billing_city: input.billing_city,
            billing_email: email,
        };
        let updated = self
            .repo
            .update_billing_invoice_details(ctx, &sanitized)
            .await?;

        let _ = self
            .audit
            .append(&AuditEvent::new(
                ctx.organization_id,
                4,
                "billing_invoice_details_updated",
                Some(ctx.user_id),
                "organization",
                &ctx.organization_id.to_string(),
                json!({
                    "billing_rut": updated.billing_rut,
                    "billing_email": updated.billing_email,
                }),
            ))
            .await;

        Ok(updated)
    }
}

#[async_trait]
impl PlanGate for BillingService {
    async fn check(&self, ctx: &TenantContext, action: PlanAction) -> PortResult<()> {
        let now = Utc::now();
        let sub = self.repo.get_subscription_record(ctx).await?;
        let course_runs_used = if action == PlanAction::CreateCourseRun {
            let year = now.year() as i16;
            self.repo
                .count_course_runs_for_plan(ctx, &sub.plan, year)
                .await?
        } else {
            0
        };

        enforce_plan_limit(
            action,
            &sub.plan,
            &sub.plan_status,
            sub.trial_ends_at,
            course_runs_used,
            now,
        )
        .map_err(|err| match err {
            PlanGateError::TrialExpired(msg) => PortError::TrialExpired(msg),
            PlanGateError::LimitExceeded {
                plan,
                limit_kind,
                current,
                max,
                message,
            } => PortError::PlanLimitExceeded {
                message,
                details: json!({
                    "plan": plan,
                    "limit_kind": limit_kind,
                    "current": current,
                    "max": max,
                    "upgrade_url": "/suscripcion",
                }),
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use std::collections::{HashMap, HashSet};
    use std::sync::Mutex;

    use uuid::Uuid;

    use super::*;
    use crate::domain::billing::hmac_sha256_hex;
    use crate::domain::entities::{BillingEventRecord, SubscriptionRecord};
    use crate::domain::tenant::Role;

    struct FakeBillingRepo {
        sub: Mutex<SubscriptionRecord>,
        course_runs: Mutex<i64>,
        users: i64,
        events: Mutex<Vec<BillingEventRecord>>,
        seen_events: Mutex<HashSet<(String, String)>>,
    }

    #[async_trait]
    impl BillingRepository for FakeBillingRepo {
        async fn get_subscription_record(
            &self,
            _ctx: &TenantContext,
        ) -> PortResult<SubscriptionRecord> {
            Ok(self.sub.lock().unwrap().clone())
        }

        async fn count_course_runs_for_plan(
            &self,
            _ctx: &TenantContext,
            _plan: &str,
            _year: i16,
        ) -> PortResult<i64> {
            Ok(*self.course_runs.lock().unwrap())
        }

        async fn count_users(&self, _ctx: &TenantContext) -> PortResult<i64> {
            Ok(self.users)
        }

        async fn list_recent_events(
            &self,
            _ctx: &TenantContext,
            _limit: i64,
        ) -> PortResult<Vec<BillingEventRecord>> {
            Ok(self.events.lock().unwrap().clone())
        }

        async fn apply_webhook_event(&self, m: &RecordBillingMutation) -> PortResult<bool> {
            let mut seen = self.seen_events.lock().unwrap();
            if !seen.insert((m.provider.clone(), m.external_event_id.clone())) {
                return Ok(false);
            }
            if let Some(ref next_status) = m.new_plan_status {
                let mut sub = self.sub.lock().unwrap();
                if !m.only_if_active || sub.plan_status == "active" {
                    if let Some(ref p) = m.new_plan {
                        sub.plan = p.clone();
                    }
                    sub.plan_status = next_status.clone();
                    sub.billing_provider = Some(m.provider.clone());
                    sub.current_period_start = m.period_start;
                    sub.current_period_end = m.period_end;
                }
            }
            self.events.lock().unwrap().push(BillingEventRecord {
                id: Uuid::new_v4(),
                provider: m.provider.clone(),
                event_type: m.event_type.clone(),
                plan: m.plan.clone(),
                amount_uf: m.amount_uf,
                amount_clp: m.amount_clp,
                status: m.event_status.clone(),
                received_at: Utc::now(),
            });
            Ok(true)
        }

        async fn update_billing_invoice_details(
            &self,
            _ctx: &TenantContext,
            input: &UpdateBillingInvoiceInput,
        ) -> PortResult<BillingInvoiceDetails> {
            let mut sub = self.sub.lock().unwrap();
            sub.billing_rut = Some(input.billing_rut.clone());
            sub.billing_legal_name = Some(input.billing_legal_name.clone());
            sub.billing_giro = input.billing_giro.clone();
            sub.billing_email = Some(input.billing_email.clone());
            Ok(BillingInvoiceDetails {
                billing_rut: sub.billing_rut.clone(),
                billing_legal_name: sub.billing_legal_name.clone(),
                billing_giro: sub.billing_giro.clone(),
                billing_address: sub.billing_address.clone(),
                billing_municipality: sub.billing_municipality.clone(),
                billing_city: sub.billing_city.clone(),
                billing_email: sub.billing_email.clone(),
            })
        }
    }

    struct FakeIdem(Mutex<HashMap<String, serde_json::Value>>);

    #[async_trait]
    impl IdempotencyStore for FakeIdem {
        async fn try_claim(
            &self,
            scope: &str,
            key: &str,
            payload: &serde_json::Value,
            _ttl_seconds: i64,
        ) -> PortResult<IdempotencyClaim> {
            let full = format!("{scope}#{key}");
            let mut map = self.0.lock().unwrap();
            if let Some(existing) = map.get(&full) {
                return Ok(IdempotencyClaim::AlreadyExists(Some(existing.clone())));
            }
            map.insert(full, payload.clone());
            Ok(IdempotencyClaim::Claimed)
        }
    }

    struct FakeAudit(Mutex<Vec<AuditEvent>>);

    #[async_trait]
    impl AuditEventStore for FakeAudit {
        async fn append(&self, event: &AuditEvent) -> PortResult<()> {
            self.0.lock().unwrap().push(event.clone());
            Ok(())
        }
        async fn list_recent(&self, _org: Uuid, _limit: i32) -> PortResult<Vec<AuditEvent>> {
            Ok(self.0.lock().unwrap().clone())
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

    fn make_service(
        org_id: Uuid,
        runs: i64,
        trial_ends_at: chrono::DateTime<Utc>,
    ) -> (BillingService, Arc<FakeAudit>) {
        let now = Utc::now();
        let repo = Arc::new(FakeBillingRepo {
            sub: Mutex::new(SubscriptionRecord {
                organization_id: org_id,
                plan: "trial".to_owned(),
                plan_status: "trialing".to_owned(),
                billing_provider: None,
                billing_rut: Some("76.123.456-0".to_owned()),
                billing_legal_name: Some("OTEC Test SpA".to_owned()),
                billing_giro: Some("Capacitación".to_owned()),
                billing_address: None,
                billing_municipality: None,
                billing_city: None,
                billing_email: Some("facturacion@otec.cl".to_owned()),
                trial_starts_at: now - Duration::days(2),
                trial_ends_at,
                current_period_start: None,
                current_period_end: None,
            }),
            course_runs: Mutex::new(runs),
            users: 1,
            events: Mutex::new(vec![]),
            seen_events: Mutex::new(HashSet::new()),
        });
        let idem = Arc::new(FakeIdem(Mutex::new(HashMap::new())));
        let audit = Arc::new(FakeAudit(Mutex::new(vec![])));
        let cfg = BillingConfig {
            flow_api_key: String::new(),
            flow_secret_key: "flow_secret_test".to_owned(),
            mercado_pago_access_token: String::new(),
            mercado_pago_webhook_secret: "mp_secret_test".to_owned(),
            uf_clp_rate: 38_500,
            public_base_url: "https://app.otecaldia.cl".to_owned(),
        };
        (BillingService::new(repo, idem, audit.clone(), cfg), audit)
    }

    #[tokio::test]
    async fn trial_blocks_3rd_course_run_and_flow_webhook_unlocks_base_idempotently() {
        let org_id = Uuid::new_v4();
        let ctx = TenantContext {
            organization_id: org_id,
            user_id: Uuid::new_v4(),
            role: Role::Owner,
        };
        let (svc, audit) = make_service(org_id, 2, Utc::now() + Duration::days(10));

        // 3rd course run on trial -> 402 PLAN_LIMIT_EXCEEDED
        let err = svc
            .check(&ctx, PlanAction::CreateCourseRun)
            .await
            .unwrap_err();
        assert!(matches!(err, PortError::PlanLimitExceeded { .. }));

        // Tampered Flow webhook -> 401 INVALID_WEBHOOK_SIGNATURE
        let body = json!({
            "event_id": "flow_evt_001",
            "organization_id": org_id,
            "plan": "base",
            "status": "paid",
            "amount_clp": 57750
        })
        .to_string();
        let bad = svc
            .process_flow_webhook(body.as_bytes(), Some("deadbeef"))
            .await
            .unwrap_err();
        assert!(matches!(bad, PortError::InvalidWebhookSignature));

        // Valid Flow HMAC activates base & records 1 audit event
        let sig = hmac_sha256_hex("flow_secret_test", body.as_bytes());
        let ack1 = svc
            .process_flow_webhook(body.as_bytes(), Some(&sig))
            .await
            .unwrap();
        assert!(ack1.ok);
        assert!(!ack1.idempotent_replay);
        assert_eq!(audit.0.lock().unwrap().len(), 1);
        assert_eq!(audit.0.lock().unwrap()[0].action, "billing_plan_activated");

        // Replay returns idempotent_replay = true without duplicating audit_events
        let ack2 = svc
            .process_flow_webhook(body.as_bytes(), Some(&sig))
            .await
            .unwrap();
        assert!(ack2.ok);
        assert!(ack2.idempotent_replay);
        assert_eq!(audit.0.lock().unwrap().len(), 1);

        // Plan gate now allows creating the 3rd course run on Plan Base!
        assert!(svc.check(&ctx, PlanAction::CreateCourseRun).await.is_ok());

        let overview = svc.get_subscription(&ctx).await.unwrap();
        assert_eq!(overview.plan, "base");
        assert_eq!(overview.plan_status, "active");
        assert_eq!(overview.estimated_clp, 57_750);
    }

    #[tokio::test]
    async fn mercado_pago_webhook_activates_pro_and_checkout_enforces_rbac() {
        let org_id = Uuid::new_v4();
        let coord_ctx = TenantContext {
            organization_id: org_id,
            user_id: Uuid::new_v4(),
            role: Role::QualityCoordinator,
        };
        let owner_ctx = TenantContext {
            organization_id: org_id,
            user_id: Uuid::new_v4(),
            role: Role::Owner,
        };
        let (svc, audit) = make_service(org_id, 0, Utc::now() + Duration::days(12));

        // QualityCoordinator cannot initiate checkout
        let forbidden = svc
            .create_checkout(
                &coord_ctx,
                CreateCheckoutInput {
                    plan: "pro".to_owned(),
                    provider: "mercado_pago".to_owned(),
                    return_url: None,
                },
            )
            .await
            .unwrap_err();
        assert!(matches!(forbidden, PortError::Forbidden));

        // Owner creates checkout
        let chk = svc
            .create_checkout(
                &owner_ctx,
                CreateCheckoutInput {
                    plan: "pro".to_owned(),
                    provider: "mercado_pago".to_owned(),
                    return_url: Some("https://app.otecaldia.cl/suscripcion".to_owned()),
                },
            )
            .await
            .unwrap();
        assert_eq!(chk.plan, "pro");
        assert_eq!(chk.amount_clp, 115_500);
        assert!(chk.checkout_url.contains(&chk.checkout_id));

        // Signed Mercado Pago webhook upgrades to Pro
        let mp_body = json!({
            "id": "mp_evt_999",
            "type": "subscription_preapproval",
            "action": "updated",
            "data": { "id": "pre_555" },
            "metadata": {
                "organization_id": org_id,
                "plan": "pro",
                "status": "authorized",
                "amount_clp": 115500
            }
        })
        .to_string();
        let manifest = "id:pre_555;request-id:req-77;ts:1700000100;";
        let v1 = hmac_sha256_hex("mp_secret_test", manifest.as_bytes());
        let x_sig = format!("ts=1700000100,v1={v1}");

        let ack = svc
            .process_mercado_pago_webhook(mp_body.as_bytes(), Some(&x_sig), Some("req-77"))
            .await
            .unwrap();
        assert!(ack.ok);
        assert!(!ack.idempotent_replay);

        let sub = svc.get_subscription(&owner_ctx).await.unwrap();
        assert_eq!(sub.plan, "pro");
        assert!(sub.capabilities.annual_zip_export);
        assert_eq!(audit.0.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn malformed_activated_webhook_does_not_claim_idempotency_key() {
        let org_id = Uuid::new_v4();
        let (svc, _) = make_service(org_id, 0, Utc::now() + Duration::days(10));

        // First attempt has invalid plan "enterprise" -> Validation error, must NOT claim evt id
        let bad_body = json!({
            "event_id": "flow_evt_retry_1",
            "organization_id": org_id,
            "plan": "enterprise",
            "status": "paid"
        })
        .to_string();
        let bad_sig = hmac_sha256_hex("flow_secret_test", bad_body.as_bytes());
        let err = svc
            .process_flow_webhook(bad_body.as_bytes(), Some(&bad_sig))
            .await
            .unwrap_err();
        assert!(matches!(err, PortError::Validation(_)));

        // Corrected retry with same event_id succeeds as non-replay
        let good_body = json!({
            "event_id": "flow_evt_retry_1",
            "organization_id": org_id,
            "plan": "base",
            "status": "paid"
        })
        .to_string();
        let good_sig = hmac_sha256_hex("flow_secret_test", good_body.as_bytes());
        let ack = svc
            .process_flow_webhook(good_body.as_bytes(), Some(&good_sig))
            .await
            .unwrap();
        assert!(ack.ok);
        assert!(!ack.idempotent_replay);
    }
}
