use std::sync::Arc;

use async_trait::async_trait;
use chrono::{Datelike, Utc};
use rand::RngCore;
use serde_json::json;
use uuid::Uuid;

use crate::adapters::dynamodb::hash_token;
use crate::domain::audit::AuditEvent;
use crate::domain::billing::PlanAction;
use crate::domain::entities::{
    AuditRoom, AuditRoomBundle, AuditRoomPublicMeta, CreateAuditRoomInput, CreatedAuditRoom,
    ReadinessReport, TokenKind, TokenRecord,
};
use crate::domain::pdf::{render_audit_export_summary_pdf, AuditSummaryCounts};
use crate::domain::readiness::{compute_readiness_score, hash_pin, verify_pin, ReadinessInput};
use crate::domain::tenant::TenantContext;
use crate::domain::zip::{build_zip, ZipEntry};
use crate::ports::{
    AuditEventStore, CapaAuditRepository, PlanGate, PortError, PortResult, RateLimiter,
    ReadinessCache, TokenStore,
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
    plan_gate: Arc<dyn PlanGate>,
}

impl AuditRoomService {
    pub fn new(
        repo: Arc<dyn CapaAuditRepository>,
        data: Arc<dyn AuditRoomDataStore>,
        tokens: Arc<dyn TokenStore>,
        rate_limiter: Arc<dyn RateLimiter>,
        audit: Arc<dyn AuditEventStore>,
        readiness_cache: Arc<dyn ReadinessCache>,
        plan_gate: Arc<dyn PlanGate>,
    ) -> Self {
        Self {
            repo,
            data,
            tokens,
            rate_limiter,
            audit,
            readiness_cache,
            plan_gate,
        }
    }

    pub async fn get_readiness(
        &self,
        ctx: &TenantContext,
        year: Option<i16>,
    ) -> PortResult<ReadinessReport> {
        let y = year.unwrap_or_else(|| Utc::now().year() as i16);
        // Evidence writes invalidate the current cycle. Other years can still
        // change (for example, a relator shared across years), so read them live.
        if i32::from(y) != Utc::now().year() {
            return Ok(compute_readiness_score(
                &self.data.load_readiness_input(ctx, y).await?,
            ));
        }
        if let Ok(Some(cached)) = self
            .readiness_cache
            .get(ctx.organization_id, i32::from(y))
            .await
        {
            return Ok(cached);
        }

        let input = self.data.load_readiness_input(ctx, y).await?;
        let report = compute_readiness_score(&input);

        let _ = self
            .readiness_cache
            .put(ctx.organization_id, i32::from(y), &report)
            .await;

        Ok(report)
    }

    /// Generates a deterministic 1-click annual Audit Evidence ZIP structured strictly by
    /// NCh 2728:2015 Clauses 4–10 (gated by Pro capability `annual_zip_export`).
    pub async fn export_annual_zip(
        &self,
        ctx: &TenantContext,
        year: Option<i16>,
    ) -> PortResult<(String, Vec<u8>)> {
        self.plan_gate
            .check(ctx, PlanAction::AnnualZipExport)
            .await?;

        let y = year.unwrap_or_else(|| Utc::now().year() as i16);
        let report = compute_readiness_score(&self.data.load_readiness_input(ctx, y).await?);
        let mut bundle = self
            .data
            .load_audit_room_bundle(ctx.organization_id, y)
            .await?;
        bundle.audit_events = self.audit.list_recent(ctx.organization_id, 500).await?;

        let counts = AuditSummaryCounts {
            sgc_documents: bundle.sgc_documents.len(),
            course_runs: bundle.course_runs.len(),
            relators: bundle.relators.len(),
            suppliers: bundle.suppliers.len(),
            non_conformities: bundle.non_conformities.len(),
            internal_audits: bundle.internal_audits.len(),
            management_reviews: bundle.management_reviews.len(),
            audit_events: bundle.audit_events.len(),
        };

        let summary_pdf = render_audit_export_summary_pdf(&bundle.organization, &report, &counts);

        let docs_cl45: Vec<_> = bundle
            .sgc_documents
            .iter()
            .filter(|d| matches!(d.clause, 4 | 5))
            .collect();
        let docs_cl6: Vec<_> = bundle
            .sgc_documents
            .iter()
            .filter(|d| d.clause == 6)
            .collect();
        let docs_cl7: Vec<_> = bundle
            .sgc_documents
            .iter()
            .filter(|d| d.clause == 7)
            .collect();

        let entries = vec![
            ZipEntry {
                name: "00_Resumen_Ejecutivo/informe-readiness-nch2728.pdf".to_owned(),
                data: summary_pdf,
            },
            ZipEntry {
                name: "00_Resumen_Ejecutivo/readiness.json".to_owned(),
                data: to_json_bytes(&report)?,
            },
            ZipEntry {
                name: "04_Contexto/organizacion.json".to_owned(),
                data: to_json_bytes(&bundle.organization)?,
            },
            ZipEntry {
                name: "05_Liderazgo/documentos_cl4_5.json".to_owned(),
                data: to_json_bytes(&docs_cl45)?,
            },
            ZipEntry {
                name: "06_Planificacion/objetivos_y_documentos_cl6.json".to_owned(),
                data: to_json_bytes(&json!({
                    "objectives": &bundle.kpi_summary.objectives,
                    "documents": docs_cl6,
                }))?,
            },
            ZipEntry {
                name: "07_Apoyo/relatores.json".to_owned(),
                data: to_json_bytes(&bundle.relators)?,
            },
            ZipEntry {
                name: "07_Apoyo/proveedores.json".to_owned(),
                data: to_json_bytes(&bundle.suppliers)?,
            },
            ZipEntry {
                name: "07_Apoyo/lista_maestra_cl7.json".to_owned(),
                data: to_json_bytes(&docs_cl7)?,
            },
            ZipEntry {
                name: "08_Operacion/carpetas_curso.json".to_owned(),
                data: to_json_bytes(&bundle.course_runs)?,
            },
            ZipEntry {
                name: "09_Evaluacion/kpis_encuestas.json".to_owned(),
                data: to_json_bytes(&bundle.kpi_summary)?,
            },
            ZipEntry {
                name: "09_Evaluacion/auditorias_internas.json".to_owned(),
                data: to_json_bytes(&bundle.internal_audits)?,
            },
            ZipEntry {
                name: "09_Evaluacion/revision_direccion.json".to_owned(),
                data: to_json_bytes(&bundle.management_reviews)?,
            },
            ZipEntry {
                name: "10_Mejora/no_conformidades_capa.json".to_owned(),
                data: to_json_bytes(&bundle.non_conformities)?,
            },
            ZipEntry {
                name: "99_Trazabilidad/audit_events.json".to_owned(),
                data: to_json_bytes(&bundle.audit_events)?,
            },
        ];

        let zip_bytes = build_zip(&entries, report.computed_at);

        let event = AuditEvent::new(
            ctx.organization_id,
            9,
            "audit_annual_zip_exported",
            Some(ctx.user_id),
            "audit_export",
            &format!("cycle-{y}"),
            json!({
                "cycle_year": y,
                "readiness_score": report.score,
                "files_count": entries.len(),
                "bytes": zip_bytes.len(),
            }),
        );
        self.audit.append(&event).await?;

        let slug = &bundle.organization.slug;
        Ok((format!("evidencia-nch2728-{slug}-{y}.zip"), zip_bytes))
    }

    pub async fn list_audit_rooms(&self, ctx: &TenantContext) -> PortResult<Vec<AuditRoom>> {
        self.repo.list_audit_rooms(ctx).await
    }

    pub async fn create_audit_room(
        &self,
        ctx: &TenantContext,
        input: CreateAuditRoomInput,
    ) -> PortResult<CreatedAuditRoom> {
        if !ctx.can_manage_organization() {
            return Err(PortError::Forbidden);
        }
        self.plan_gate
            .check(ctx, PlanAction::CreateAuditRoom)
            .await?;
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
        if !ctx.can_manage_organization() {
            return Err(PortError::Forbidden);
        }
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

fn to_json_bytes<T: serde::Serialize>(val: &T) -> PortResult<Vec<u8>> {
    serde_json::to_vec_pretty(val).map_err(|e| PortError::Internal(e.to_string()))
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
                year: _year,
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
                kpi_summary: KpiSummary {
                    year: cycle_year,
                    kpis: vec![],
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

    struct FakeCache(Mutex<Option<ReadinessReport>>);
    #[async_trait]
    impl ReadinessCache for FakeCache {
        async fn get(&self, _org: Uuid, _y: i32) -> PortResult<Option<ReadinessReport>> {
            Ok(self.0.lock().unwrap().clone())
        }
        async fn put(&self, _org: Uuid, _y: i32, s: &ReadinessReport) -> PortResult<()> {
            *self.0.lock().unwrap() = Some(s.clone());
            Ok(())
        }
        async fn invalidate(&self, _org: Uuid, _y: i32) -> PortResult<()> {
            *self.0.lock().unwrap() = None;
            Ok(())
        }
    }

    struct FakePlanGate {
        allow_zip: bool,
    }
    #[async_trait]
    impl PlanGate for FakePlanGate {
        async fn check(&self, _ctx: &TenantContext, action: PlanAction) -> PortResult<()> {
            if action == PlanAction::AnnualZipExport && !self.allow_zip {
                return Err(PortError::PlanLimitExceeded {
                    message: "Pro requerido".to_owned(),
                    details: json!({
                        "plan": "base",
                        "limit_kind": "annual_zip_export",
                        "current": 0,
                        "max": 0,
                        "upgrade_url": "/suscripcion"
                    }),
                });
            }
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
            Arc::new(FakePlanGate { allow_zip: true }),
        );
        let ctx = TenantContext {
            organization_id: Uuid::new_v4(),
            user_id: Uuid::new_v4(),
            role: Role::Owner,
        };

        // Readiness caches full ReadinessReport in DynamoDB and reads it on subsequent call
        let year = Utc::now().year() as i16;
        let report = svc.get_readiness(&ctx, Some(year)).await.unwrap();
        assert_eq!(report.year, year);
        assert_eq!(report.score, 100);
        assert_eq!(report.traffic_light, "verde");
        assert_eq!(cache.0.lock().unwrap().as_ref().unwrap().score, 100);
        let cached = svc.get_readiness(&ctx, Some(year)).await.unwrap();
        assert_eq!(cached.computed_at, report.computed_at);
        let prior = svc.get_readiness(&ctx, Some(year - 1)).await.unwrap();
        assert_eq!(prior.year, year - 1);
        assert_eq!(cache.0.lock().unwrap().as_ref().unwrap().year, year);

        // Pro annual ZIP export produces valid PKZIP with embedded %PDF-1.4 summary
        let (zip_name, zip_bytes) = svc.export_annual_zip(&ctx, Some(2026)).await.unwrap();
        assert_eq!(zip_name, "evidencia-nch2728-otec-chile-2026.zip");
        assert!(zip_bytes.starts_with(b"PK\x03\x04"));
        let zip_text = String::from_utf8_lossy(&zip_bytes);
        assert!(zip_text.contains("%PDF-1.4"));
        assert!(zip_text.contains("04_Contexto/organizacion.json"));
        assert!(zip_text.contains("10_Mejora/no_conformidades_capa.json"));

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

        // Valid PIN unlocks full bundle with audit_events (export + room_created = 2)
        let bundle = svc
            .unlock_public_audit_room(&raw_token, "654321")
            .await
            .unwrap();
        assert_eq!(bundle.organization.legal_name, "OTEC Chile SpA");
        assert_eq!(bundle.audit_events.len(), 2);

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

    #[tokio::test]
    async fn annual_zip_export_requires_pro_capability() {
        let svc = AuditRoomService::new(
            Arc::new(FakeRepo),
            Arc::new(FakeData),
            Arc::new(FakeTokens(Mutex::new(HashMap::new()))),
            Arc::new(FakeLimiter {
                hits: Mutex::new(0),
            }),
            Arc::new(FakeAudit(Mutex::new(vec![]))),
            Arc::new(FakeCache(Mutex::new(None))),
            Arc::new(FakePlanGate { allow_zip: false }),
        );
        let ctx = TenantContext {
            organization_id: Uuid::new_v4(),
            user_id: Uuid::new_v4(),
            role: Role::Owner,
        };
        let err = svc.export_annual_zip(&ctx, Some(2026)).await.unwrap_err();
        assert!(matches!(err, PortError::PlanLimitExceeded { .. }));
    }
}
