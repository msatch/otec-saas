use std::sync::Arc;

use async_trait::async_trait;
use chrono::{Datelike, Utc};
use rand::RngCore;
use serde_json::json;
use uuid::Uuid;

use crate::adapters::dynamodb::hash_token;
use crate::domain::audit::AuditEvent;
use crate::domain::entities::{
    AuditRoom, AuditRoomBundle, AuditRoomPublicMeta, CreateAuditRoomInput, CreatedAuditRoom,
    ReadinessReport, TokenKind, TokenRecord,
};
use crate::domain::nch2728::{ClauseReadiness, ReadinessScore};
use crate::domain::readiness::{compute_readiness_score, hash_pin, verify_pin, ReadinessInput};
use crate::domain::tenant::TenantContext;
use crate::ports::{
    AuditEventStore, CapaAuditRepository, PortError, PortResult, RateLimiter, ReadinessCache,
    TokenStore,
};

/// Read-only aggregation queries for Readiness Engine and public Sala de Auditoría.
#[async_trait]
pub trait AuditRoomDataStore: Send + Sync {
    async fn load_readiness_input(
        &self,
        ctx: &TenantContext,
        year: i16,
    ) -> PortResult<ReadinessInput>;

    async fn get_audit_room_meta_by_token_hash(
        &self,
        organization_id: Uuid,
        token_hash: &str,
    ) -> PortResult<AuditRoomPublicMeta>;

    async fn load_audit_room_bundle(
        &self,
        organization_id: Uuid,
        cycle_year: i16,
    ) -> PortResult<AuditRoomBundle>;
}

pub struct AuditRoomService {
    repo: Arc<dyn CapaAuditRepository>,
    data: Arc<dyn AuditRoomDataStore>,
    tokens: Arc<dyn TokenStore>,
    rate_limiter: Arc<dyn RateLimiter>,
    audit: Arc<dyn AuditEventStore>,
    readiness_cache: Arc<dyn ReadinessCache>,
}

impl AuditRoomService {
    pub fn new(
        repo: Arc<dyn CapaAuditRepository>,
        data: Arc<dyn AuditRoomDataStore>,
        tokens: Arc<dyn TokenStore>,
        rate_limiter: Arc<dyn RateLimiter>,
        audit: Arc<dyn AuditEventStore>,
        readiness_cache: Arc<dyn ReadinessCache>,
    ) -> Self {
        Self {
            repo,
            data,
            tokens,
            rate_limiter,
            audit,
            readiness_cache,
        }
    }

    pub async fn get_readiness(
        &self,
        ctx: &TenantContext,
        year: Option<i16>,
    ) -> PortResult<ReadinessReport> {
        let y = year.unwrap_or_else(|| Utc::now().year() as i16);
        let input = self.data.load_readiness_input(ctx, y).await?;
        let report = compute_readiness_score(&input);

        let cached_score = ReadinessScore {
            overall: report.score,
            by_clause: report
                .clauses
                .iter()
                .map(|c| ClauseReadiness {
                    clause: c.clause,
                    score: if c.max_score > 0 {
                        u8::try_from((u32::from(c.score) * 100) / u32::from(c.max_score))
                            .unwrap_or(100)
                    } else {
                        100
                    },
                })
                .collect(),
        };
        let _ = self
            .readiness_cache
            .put(ctx.organization_id, i32::from(y), &cached_score)
            .await;

        Ok(report)
    }

    pub async fn list_audit_rooms(&self, ctx: &TenantContext) -> PortResult<Vec<AuditRoom>> {
        self.repo.list_audit_rooms(ctx).await
    }

    pub async fn create_audit_room(
        &self,
        ctx: &TenantContext,
        input: CreateAuditRoomInput,
    ) -> PortResult<CreatedAuditRoom> {
        let pin = input.pin.trim();
        if pin.len() != 6 || !pin.chars().all(|c| c.is_ascii_digit()) {
            return Err(PortError::Validation(
                "El PIN de la Sala de Auditoría debe tener exactamente 6 dígitos".to_owned(),
            ));
        }

        let raw_token = random_token_hex();
        let token_hash = hash_token(&raw_token);
        let pin_hash = hash_pin(pin).map_err(PortError::Internal)?;

        let room = self
            .repo
            .create_audit_room(ctx, &input, &token_hash, &pin_hash)
            .await?;

        self.tokens
            .put(
                &token_hash,
                &TokenRecord {
                    kind: TokenKind::AuditRoom,
                    organization_id: ctx.organization_id,
                    subject_id: room.id.to_string(),
                    pin_hash: Some(pin_hash),
                    expires_at: Some(room.expires_at),
                },
            )
            .await?;

        let event = AuditEvent::new(
            ctx.organization_id,
            9,
            "audit_room_created",
            Some(ctx.user_id),
            "audit_room",
            &room.id.to_string(),
            json!({
                "cycle_year": room.cycle_year,
                "auditor_label": room.auditor_label,
                "expires_at": room.expires_at,
            }),
        );
        self.audit.append(&event).await?;

        Ok(CreatedAuditRoom {
            id: room.id,
            share_url: format!("/sala-auditoria/{raw_token}"),
            expires_at: room.expires_at,
        })
    }

    pub async fn revoke_audit_room(&self, ctx: &TenantContext, room_id: Uuid) -> PortResult<()> {
        self.repo.revoke_audit_room(ctx, room_id).await
    }

    pub async fn get_public_audit_room_meta(
        &self,
        raw_token: &str,
    ) -> PortResult<AuditRoomPublicMeta> {
        let token_hash = hash_token(raw_token);
        let record = self
            .tokens
            .get(&token_hash)
            .await?
            .ok_or(PortError::TokenExpired)?;
        if record.kind != TokenKind::AuditRoom {
            return Err(PortError::TokenExpired);
        }
        self.data
            .get_audit_room_meta_by_token_hash(record.organization_id, &token_hash)
            .await
    }

    pub async fn unlock_public_audit_room(
        &self,
        raw_token: &str,
        pin: &str,
    ) -> PortResult<AuditRoomBundle> {
        let token_hash = hash_token(raw_token);
        self.rate_limiter
            .check_and_increment("audit_pin", &token_hash, 5, 15)
            .await?;

        let record = self
            .tokens
            .get(&token_hash)
            .await?
            .ok_or(PortError::TokenExpired)?;
        if record.kind != TokenKind::AuditRoom {
            return Err(PortError::TokenExpired);
        }

        let meta = self
            .data
            .get_audit_room_meta_by_token_hash(record.organization_id, &token_hash)
            .await?;

        let pin_hash = record.pin_hash.as_deref().ok_or(PortError::InvalidPin)?;
        if !verify_pin(pin.trim(), pin_hash) {
            return Err(PortError::InvalidPin);
        }

        let mut bundle = self
            .data
            .load_audit_room_bundle(record.organization_id, meta.cycle_year)
            .await?;
        bundle.audit_events = self.audit.list_recent(record.organization_id, 100).await?;
        Ok(bundle)
    }
}

fn random_token_hex() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    use chrono::Duration;

    use crate::domain::entities::{
        CreateCapaInput, CreateInternalAuditInput, InternalAudit, KpiSummary, ListQuery,
        ManagementReview, NonConformity, OrganizationProfile, UpdateCapaInput,
        UpdateInternalAuditInput, UpdateManagementReviewInput,
    };
    use crate::domain::tenant::Role;

    struct FakeRepo;
    #[async_trait]
    impl CapaAuditRepository for FakeRepo {
        async fn list_capas(
            &self,
            _c: &TenantContext,
            _q: &ListQuery,
        ) -> PortResult<Vec<NonConformity>> {
            Ok(vec![])
        }
        async fn create_capa(
            &self,
            _c: &TenantContext,
            _i: &CreateCapaInput,
        ) -> PortResult<NonConformity> {
            Err(PortError::NotFound)
        }
        async fn update_capa(
            &self,
            _c: &TenantContext,
            _id: Uuid,
            _i: &UpdateCapaInput,
        ) -> PortResult<NonConformity> {
            Err(PortError::NotFound)
        }
        async fn verify_capa_efficacy(
            &self,
            _c: &TenantContext,
            _id: Uuid,
            _r: &str,
        ) -> PortResult<NonConformity> {
            Err(PortError::NotFound)
        }
        async fn list_internal_audits(&self, _c: &TenantContext) -> PortResult<Vec<InternalAudit>> {
            Ok(vec![])
        }
        async fn create_internal_audit(
            &self,
            _c: &TenantContext,
            _i: &CreateInternalAuditInput,
        ) -> PortResult<InternalAudit> {
            Err(PortError::NotFound)
        }
        async fn update_internal_audit(
            &self,
            _c: &TenantContext,
            _id: Uuid,
            _i: &UpdateInternalAuditInput,
        ) -> PortResult<InternalAudit> {
            Err(PortError::NotFound)
        }
        async fn list_management_reviews(
            &self,
            _c: &TenantContext,
        ) -> PortResult<Vec<ManagementReview>> {
            Ok(vec![])
        }
        async fn upsert_management_review(
            &self,
            _c: &TenantContext,
            _y: i16,
            _i: &serde_json::Value,
        ) -> PortResult<ManagementReview> {
            Err(PortError::NotFound)
        }
        async fn update_management_review(
            &self,
            _c: &TenantContext,
            _id: Uuid,
            _i: &UpdateManagementReviewInput,
        ) -> PortResult<ManagementReview> {
            Err(PortError::NotFound)
        }
        async fn approve_management_review(
            &self,
            _c: &TenantContext,
            _id: Uuid,
        ) -> PortResult<ManagementReview> {
            Err(PortError::NotFound)
        }
        async fn list_audit_rooms(&self, _c: &TenantContext) -> PortResult<Vec<AuditRoom>> {
            Ok(vec![])
        }
        async fn create_audit_room(
            &self,
            _c: &TenantContext,
            input: &CreateAuditRoomInput,
            _th: &str,
            _ph: &str,
        ) -> PortResult<AuditRoom> {
            let now = Utc::now();
            Ok(AuditRoom {
                id: Uuid::new_v4(),
                auditor_label: input.auditor_label.clone(),
                cycle_year: input.cycle_year,
                expires_at: now + Duration::days(input.expires_in_days.unwrap_or(14)),
                revoked_at: None,
                created_at: now,
            })
        }
        async fn revoke_audit_room(&self, _c: &TenantContext, _id: Uuid) -> PortResult<()> {
            Ok(())
        }
    }

    struct FakeData;
    #[async_trait]
    impl AuditRoomDataStore for FakeData {
        async fn load_readiness_input(
            &self,
            _ctx: &TenantContext,
            _year: i16,
        ) -> PortResult<ReadinessInput> {
            Ok(ReadinessInput {
                onboarding_completed: true,
                has_approved_pol_and_mtz: true,
                has_quality_objectives: true,
                total_relators: 2,
                habilitado_relators: 2,
                total_critical_suppliers: 1,
                valid_critical_suppliers: 1,
                total_course_runs: 2,
                complete_course_runs: 2,
                has_participant_surveys: true,
                has_completed_internal_audit: true,
                has_approved_management_review: true,
                overdue_open_capas: 0,
                overdue_efficacy_checks: 0,
                next_audit_date: Some(Utc::now().date_naive() + Duration::days(30)),
                now: Utc::now(),
            })
        }

        async fn get_audit_room_meta_by_token_hash(
            &self,
            _org: Uuid,
            _hash: &str,
        ) -> PortResult<AuditRoomPublicMeta> {
            Ok(AuditRoomPublicMeta {
                otec_legal_name: "OTEC Chile SpA".to_owned(),
                cycle_year: 2026,
                auditor_label: Some("Auditor INN".to_owned()),
                expires_at: Utc::now() + Duration::days(7),
                pin_required: true,
            })
        }

        async fn load_audit_room_bundle(
            &self,
            org_id: Uuid,
            cycle_year: i16,
        ) -> PortResult<AuditRoomBundle> {
            Ok(AuditRoomBundle {
                organization: OrganizationProfile {
                    id: org_id,
                    slug: "otec-chile".to_owned(),
                    legal_name: "OTEC Chile SpA".to_owned(),
                    brand_name: Some("OTEC Chile".to_owned()),
                    rut: "76123456-K".to_owned(),
                    sence_code: None,
                    director_name: Some("María Soto".to_owned()),
                    logo_key: None,
                    director_signature_key: None,
                    modalities: vec!["presencial".to_owned()],
                    team_size: Some("6-15".to_owned()),
                    uses_franquicia_tributaria: true,
                    certifying_body: Some("AENOR".to_owned()),
                    next_audit_date: None,
                    onboarding_completed_at: Some(Utc::now()),
                    plan: "pro".to_owned(),
                },
                sgc_documents: vec![],
                course_runs: vec![],
                relators: vec![],
                suppliers: vec![],
                kpis: KpiSummary {
                    year: cycle_year,
                    participant_satisfaction: Some(92.0),
                    client_satisfaction: None,
                    folder_completeness: Some(100.0),
                    complaint_sla: Some(100.0),
                    relator_avg_score: Some(90.0),
                    objectives: vec![],
                    monthly_trend: vec![],
                    by_modality: vec![],
                    low_score_alerts: vec![],
                },
                non_conformities: vec![],
                internal_audits: vec![],
                management_reviews: vec![],
                audit_events: vec![],
            })
        }
    }

    struct FakeTokens(Mutex<HashMap<String, TokenRecord>>);
    #[async_trait]
    impl TokenStore for FakeTokens {
        async fn put(&self, token_hash: &str, record: &TokenRecord) -> PortResult<()> {
            self.0
                .lock()
                .unwrap()
                .insert(token_hash.to_owned(), record.clone());
            Ok(())
        }
        async fn get(&self, token_hash: &str) -> PortResult<Option<TokenRecord>> {
            Ok(self.0.lock().unwrap().get(token_hash).cloned())
        }
    }

    struct FakeLimiter {
        hits: Mutex<u32>,
    }
    #[async_trait]
    impl RateLimiter for FakeLimiter {
        async fn check_and_increment(
            &self,
            _scope: &str,
            _key: &str,
            max_requests: u32,
            _window_minutes: i64,
        ) -> PortResult<()> {
            let mut h = self.hits.lock().unwrap();
            *h += 1;
            if *h > max_requests {
                return Err(PortError::RateLimited);
            }
            Ok(())
        }
    }

    struct FakeAudit(Mutex<Vec<AuditEvent>>);
    #[async_trait]
    impl AuditEventStore for FakeAudit {
        async fn append(&self, event: &AuditEvent) -> PortResult<()> {
            self.0.lock().unwrap().push(event.clone());
            Ok(())
        }
        async fn list_recent(&self, _org: Uuid, _l: i32) -> PortResult<Vec<AuditEvent>> {
            Ok(self.0.lock().unwrap().clone())
        }
        async fn list_by_clause(&self, _org: Uuid, _c: u8, _l: i32) -> PortResult<Vec<AuditEvent>> {
            Ok(vec![])
        }
    }

    struct FakeCache(Mutex<Option<ReadinessScore>>);
    #[async_trait]
    impl ReadinessCache for FakeCache {
        async fn get(&self, _org: Uuid, _y: i32) -> PortResult<Option<ReadinessScore>> {
            Ok(self.0.lock().unwrap().clone())
        }
        async fn put(&self, _org: Uuid, _y: i32, s: &ReadinessScore) -> PortResult<()> {
            *self.0.lock().unwrap() = Some(s.clone());
            Ok(())
        }
        async fn invalidate(&self, _org: Uuid, _y: i32) -> PortResult<()> {
            *self.0.lock().unwrap() = None;
            Ok(())
        }
    }

    #[tokio::test]
    async fn audit_room_pin_unlock_and_rate_limit_after_5_attempts() {
        let tokens = Arc::new(FakeTokens(Mutex::new(HashMap::new())));
        let audit = Arc::new(FakeAudit(Mutex::new(vec![])));
        let cache = Arc::new(FakeCache(Mutex::new(None)));
        let svc = AuditRoomService::new(
            Arc::new(FakeRepo),
            Arc::new(FakeData),
            tokens,
            Arc::new(FakeLimiter {
                hits: Mutex::new(0),
            }),
            audit,
            cache.clone(),
        );
        let ctx = TenantContext {
            organization_id: Uuid::new_v4(),
            user_id: Uuid::new_v4(),
            role: Role::Owner,
        };

        // Readiness caches score in DynamoDB
        let report = svc.get_readiness(&ctx, Some(2026)).await.unwrap();
        assert_eq!(report.score, 100);
        assert_eq!(report.traffic_light, "verde");
        assert_eq!(cache.0.lock().unwrap().as_ref().unwrap().overall, 100);

        // Create PIN-protected audit room
        let created = svc
            .create_audit_room(
                &ctx,
                CreateAuditRoomInput {
                    auditor_label: Some("Auditor AENOR".to_owned()),
                    cycle_year: 2026,
                    expires_in_days: Some(14),
                    pin: "654321".to_owned(),
                },
            )
            .await
            .unwrap();
        let raw_token = created
            .share_url
            .strip_prefix("/sala-auditoria/")
            .unwrap()
            .to_owned();

        // Valid PIN unlocks full bundle with audit_events
        let bundle = svc
            .unlock_public_audit_room(&raw_token, "654321")
            .await
            .unwrap();
        assert_eq!(bundle.organization.legal_name, "OTEC Chile SpA");
        assert_eq!(bundle.audit_events.len(), 1);

        // 4 more wrong PIN attempts -> InvalidPin; 6th total attempt -> RateLimited
        for _ in 0..4 {
            let err = svc
                .unlock_public_audit_room(&raw_token, "000000")
                .await
                .unwrap_err();
            assert!(matches!(err, PortError::InvalidPin));
        }
        let err = svc
            .unlock_public_audit_room(&raw_token, "654321")
            .await
            .unwrap_err();
        assert!(matches!(err, PortError::RateLimited));
    }
}
