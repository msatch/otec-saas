use std::sync::Arc;

use async_trait::async_trait;
use chrono::{Datelike, Duration, Utc};
use rand::RngCore;
use serde_json::json;
use uuid::Uuid;

use crate::adapters::dynamodb::hash_token;
use crate::domain::audit::AuditEvent;
use crate::domain::entities::{
    ComplaintPublicOrg, ComplaintTicket, KpiSummary, QualityObjective, SubmitComplaintInput,
    SubmitSurveyInput, SurveyLinks, SurveyPublicInfo, SurveySubmitResult, TokenKind, TokenRecord,
    UpdateQualityObjectiveInput,
};
use crate::domain::rut::normalize_rut;
use crate::domain::tenant::TenantContext;
use crate::ports::{
    AuditEventStore, PortError, PortResult, RateLimiter, ReadinessCache, RecordSurveyInput,
    SurveyKpiRepository, TokenStore,
};

/// Extended persistence operations for public survey portal, diploma unlock & complaint lookup.
#[async_trait]
pub trait SurveyPortalStore: Send + Sync {
    async fn update_course_run_survey_tokens(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
        participant_token_hash: &str,
        client_token_hash: &str,
    ) -> PortResult<()>;

    async fn get_survey_public_info(
        &self,
        organization_id: Uuid,
        course_run_id: Uuid,
        respondent_type: &str,
    ) -> PortResult<SurveyPublicInfo>;

    /// Matches a participant in `course_run_id` by normalized RUT or email, sets
    /// `survey_completed_at = now()`, and if `unlock_diploma_on_survey = true` and `passed != false`,
    /// ensures `diploma_code` is generated and returned.
    async fn match_and_unlock_diploma(
        &self,
        organization_id: Uuid,
        course_run_id: Uuid,
        normalized_rut: Option<&str>,
        email: Option<&str>,
    ) -> PortResult<Option<String>>;

    async fn get_complaint_org_by_slug(&self, org_slug: &str) -> PortResult<ComplaintPublicOrg>;
}

pub struct SurveyKpiService {
    repo: Arc<dyn SurveyKpiRepository>,
    portal: Arc<dyn SurveyPortalStore>,
    tokens: Arc<dyn TokenStore>,
    rate_limiter: Arc<dyn RateLimiter>,
    audit: Arc<dyn AuditEventStore>,
    readiness_cache: Arc<dyn ReadinessCache>,
}

impl SurveyKpiService {
    pub fn new(
        repo: Arc<dyn SurveyKpiRepository>,
        portal: Arc<dyn SurveyPortalStore>,
        tokens: Arc<dyn TokenStore>,
        rate_limiter: Arc<dyn RateLimiter>,
        audit: Arc<dyn AuditEventStore>,
        readiness_cache: Arc<dyn ReadinessCache>,
    ) -> Self {
        Self {
            repo,
            portal,
            tokens,
            rate_limiter,
            audit,
            readiness_cache,
        }
    }

    pub async fn generate_survey_links(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
    ) -> PortResult<SurveyLinks> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        let raw_part = random_token_hex();
        let raw_client = random_token_hex();
        let hash_part = hash_token(&raw_part);
        let hash_client = hash_token(&raw_client);
        let expires_at = Utc::now() + Duration::days(90);

        self.portal
            .update_course_run_survey_tokens(ctx, run_id, &hash_part, &hash_client)
            .await?;

        self.tokens
            .put(
                &hash_part,
                &TokenRecord {
                    kind: TokenKind::QrSurvey,
                    organization_id: ctx.organization_id,
                    subject_id: run_id.to_string(),
                    pin_hash: None,
                    expires_at: Some(expires_at),
                },
            )
            .await?;
        self.tokens
            .put(
                &hash_client,
                &TokenRecord {
                    kind: TokenKind::ClientSurvey,
                    organization_id: ctx.organization_id,
                    subject_id: run_id.to_string(),
                    pin_hash: None,
                    expires_at: Some(expires_at),
                },
            )
            .await?;

        let participant_survey_url = format!("/encuesta/{raw_part}");
        let participant_whatsapp_url =
            format!("https://wa.me/?text=Responde%20tu%20encuesta%20de%20satisfacci%C3%B3n%3A%20{participant_survey_url}");
        let client_survey_url = format!("/encuesta/{raw_client}");

        Ok(SurveyLinks {
            participant_survey_url,
            participant_whatsapp_url,
            client_survey_url,
            expires_at,
        })
    }

    pub async fn get_public_survey(&self, raw_token: &str) -> PortResult<SurveyPublicInfo> {
        let token_hash = hash_token(raw_token);
        let record = self
            .tokens
            .get(&token_hash)
            .await?
            .ok_or(PortError::TokenExpired)?;
        let respondent_type = match record.kind {
            TokenKind::QrSurvey => "participant",
            TokenKind::ClientSurvey => "corporate_client",
            _ => return Err(PortError::TokenExpired),
        };
        let run_id = Uuid::parse_str(&record.subject_id)
            .map_err(|_| PortError::Internal("invalid course_run_id in token".to_owned()))?;
        self.portal
            .get_survey_public_info(record.organization_id, run_id, respondent_type)
            .await
    }

    pub async fn submit_public_survey(
        &self,
        raw_token: &str,
        rate_key: &str,
        input: SubmitSurveyInput,
    ) -> PortResult<SurveySubmitResult> {
        self.rate_limiter
            .check_and_increment("survey", rate_key, 20, 1)
            .await?;

        let token_hash = hash_token(raw_token);
        let record = self
            .tokens
            .get(&token_hash)
            .await?
            .ok_or(PortError::TokenExpired)?;
        let respondent_type = match record.kind {
            TokenKind::QrSurvey => "participant",
            TokenKind::ClientSurvey => "corporate_client",
            _ => return Err(PortError::TokenExpired),
        };
        let run_id = Uuid::parse_str(&record.subject_id)
            .map_err(|_| PortError::Internal("invalid course_run_id in token".to_owned()))?;

        let (overall_score, relator_score) =
            parse_and_validate_scores(respondent_type, &input.scores)?;

        let normalized_rut = match input.participant_rut.as_deref().map(str::trim) {
            Some(r) if !r.is_empty() => Some(
                normalize_rut(r)
                    .map_err(|e| PortError::Validation(format!("RUT inválido: {e}")))?,
            ),
            _ => None,
        };
        let email = input
            .participant_email
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_lowercase);

        let response_id = self
            .repo
            .record_survey_response(&RecordSurveyInput {
                organization_id: record.organization_id,
                course_run_id: run_id,
                respondent_type,
                overall_score,
                relator_score,
                scores_json: &input.scores,
                comment: input.comment.as_deref(),
            })
            .await?;

        let event = AuditEvent::new(
            record.organization_id,
            9,
            "survey_submitted",
            None,
            "survey_response",
            &response_id.to_string(),
            json!({
                "course_run_id": run_id,
                "respondent_type": respondent_type,
                "overall_score": overall_score,
            }),
        );
        self.audit.append(&event).await?;
        let _ = self
            .readiness_cache
            .invalidate(record.organization_id, Utc::now().year())
            .await;

        let unlocked_diploma_code =
            if respondent_type == "participant" && (normalized_rut.is_some() || email.is_some()) {
                self.portal
                    .match_and_unlock_diploma(
                        record.organization_id,
                        run_id,
                        normalized_rut.as_deref(),
                        email.as_deref(),
                    )
                    .await?
            } else {
                None
            };

        let verify_url = unlocked_diploma_code
            .as_ref()
            .map(|code| format!("/verificar/{code}"));

        Ok(SurveySubmitResult {
            submitted: true,
            overall_score,
            unlocked_diploma_code,
            verify_url,
        })
    }

    pub async fn get_public_complaint_org(&self, org_slug: &str) -> PortResult<ComplaintPublicOrg> {
        self.portal.get_complaint_org_by_slug(org_slug).await
    }

    pub async fn submit_public_complaint(
        &self,
        org_slug: &str,
        rate_key: &str,
        input: SubmitComplaintInput,
    ) -> PortResult<ComplaintTicket> {
        self.rate_limiter
            .check_and_increment("complaint", rate_key, 5, 1)
            .await?;

        if !matches!(
            input.kind.as_str(),
            "reclamo" | "sugerencia" | "felicitacion"
        ) {
            return Err(PortError::Validation(
                "Tipo debe ser reclamo, sugerencia o felicitacion".to_owned(),
            ));
        }
        if input.description.trim().is_empty() {
            return Err(PortError::Validation(
                "La descripción es obligatoria".to_owned(),
            ));
        }
        if input.contact.trim().is_empty() {
            return Err(PortError::Validation(
                "El contacto es obligatorio".to_owned(),
            ));
        }

        let now = Utc::now();
        let due_on = now.date_naive() + Duration::days(15);
        let (org_id, ticket_id) = self
            .repo
            .record_public_complaint(org_slug, &input, due_on)
            .await?;

        let event = AuditEvent::new(
            org_id,
            10,
            "complaint_received",
            None,
            "non_conformity",
            &ticket_id.to_string(),
            json!({
                "kind": input.kind,
                "sla_due_on": due_on.to_string(),
            }),
        );
        self.audit.append(&event).await?;
        let _ = self.readiness_cache.invalidate(org_id, now.year()).await;

        Ok(ComplaintTicket {
            ticket_id,
            received_at: now,
            sla_due_on: due_on,
        })
    }

    pub async fn kpi_summary(
        &self,
        ctx: &TenantContext,
        year: Option<i16>,
    ) -> PortResult<KpiSummary> {
        let y = year.unwrap_or_else(|| Utc::now().year() as i16);
        self.repo.kpi_summary(ctx, y).await
    }

    pub async fn list_objectives(
        &self,
        ctx: &TenantContext,
        year: Option<i16>,
    ) -> PortResult<Vec<QualityObjective>> {
        let y = year.unwrap_or_else(|| Utc::now().year() as i16);
        self.repo.list_objectives(ctx, y).await
    }

    pub async fn update_objective(
        &self,
        ctx: &TenantContext,
        objective_id: Uuid,
        input: UpdateQualityObjectiveInput,
    ) -> PortResult<QualityObjective> {
        if let Some(op) = input.operator.as_deref() {
            if !matches!(op, "gte" | "lte") {
                return Err(PortError::Validation(
                    "Operador debe ser 'gte' o 'lte'".to_owned(),
                ));
            }
        }
        let updated = self
            .repo
            .update_objective(ctx, objective_id, &input)
            .await?;
        let _ = self
            .readiness_cache
            .invalidate(ctx.organization_id, i32::from(updated.year))
            .await;
        Ok(updated)
    }
}

fn random_token_hex() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

fn extract_score(scores: &serde_json::Value, key: &str) -> PortResult<i16> {
    let v = scores
        .get(key)
        .and_then(|val| val.as_i64())
        .ok_or_else(|| PortError::Validation(format!("Falta puntaje requerido: {key}")))?;
    if !(1..=5).contains(&v) {
        return Err(PortError::Validation(format!(
            "El puntaje {key} debe estar entre 1 y 5"
        )));
    }
    Ok(v as i16)
}

fn parse_and_validate_scores(
    respondent_type: &str,
    scores: &serde_json::Value,
) -> PortResult<(i16, Option<i16>)> {
    if respondent_type == "participant" {
        let m = extract_score(scores, "instructor_mastery")?;
        let c = extract_score(scores, "content_relevance")?;
        let p = extract_score(scores, "materials_platform")?;
        let l = extract_score(scores, "logistics")?;
        let avg = ((f64::from(m + c + p + l)) / 4.0).round() as i16;
        Ok((avg.clamp(1, 5), Some(m)))
    } else {
        let q = extract_score(scores, "overall_quality")?;
        let coord = extract_score(scores, "coordination")?;
        let avg = ((f64::from(q + coord)) / 2.0).round() as i16;
        Ok((avg.clamp(1, 5), None))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    use chrono::NaiveDate;

    use crate::domain::entities::ReadinessReport;

    struct FakeSurveyRepo {
        responses: Mutex<Vec<Uuid>>,
        complaints: Mutex<Vec<(String, NaiveDate)>>,
    }

    #[async_trait]
    impl SurveyKpiRepository for FakeSurveyRepo {
        async fn record_survey_response(&self, _input: &RecordSurveyInput<'_>) -> PortResult<Uuid> {
            let id = Uuid::new_v4();
            self.responses.lock().unwrap().push(id);
            Ok(id)
        }

        async fn record_public_complaint(
            &self,
            org_slug: &str,
            _input: &SubmitComplaintInput,
            due_on: NaiveDate,
        ) -> PortResult<(Uuid, Uuid)> {
            self.complaints
                .lock()
                .unwrap()
                .push((org_slug.to_owned(), due_on));
            Ok((Uuid::new_v4(), Uuid::new_v4()))
        }

        async fn kpi_summary(&self, _ctx: &TenantContext, year: i16) -> PortResult<KpiSummary> {
            Ok(KpiSummary {
                year,
                kpis: vec![],
                participant_satisfaction: Some(90.0),
                client_satisfaction: None,
                folder_completeness: Some(100.0),
                complaint_sla: Some(100.0),
                relator_avg_score: Some(92.0),
                objectives: vec![],
                monthly_trend: vec![],
                by_modality: vec![],
                low_score_alerts: vec![],
            })
        }

        async fn list_objectives(
            &self,
            _ctx: &TenantContext,
            _year: i16,
        ) -> PortResult<Vec<QualityObjective>> {
            Ok(vec![])
        }

        async fn update_objective(
            &self,
            _ctx: &TenantContext,
            objective_id: Uuid,
            input: &UpdateQualityObjectiveInput,
        ) -> PortResult<QualityObjective> {
            Ok(QualityObjective {
                id: objective_id,
                name: input.name.clone().unwrap_or_else(|| "Obj".to_owned()),
                metric_key: Some("participant_satisfaction".to_owned()),
                operator: input.operator.clone().unwrap_or_else(|| "gte".to_owned()),
                target_value: input.target_value.unwrap_or(85.0),
                unit: "%".to_owned(),
                current_value: None,
                year: 2026,
            })
        }
    }

    struct FakePortal {
        unlock_code: Option<String>,
    }

    #[async_trait]
    impl SurveyPortalStore for FakePortal {
        async fn update_course_run_survey_tokens(
            &self,
            _ctx: &TenantContext,
            _run_id: Uuid,
            _p: &str,
            _c: &str,
        ) -> PortResult<()> {
            Ok(())
        }

        async fn get_survey_public_info(
            &self,
            _org: Uuid,
            _run: Uuid,
            respondent_type: &str,
        ) -> PortResult<SurveyPublicInfo> {
            Ok(SurveyPublicInfo {
                otec_legal_name: "OTEC Demo".to_owned(),
                course_name: "Excel Avanzado".to_owned(),
                starts_on: NaiveDate::from_ymd_opt(2026, 4, 1).unwrap(),
                ends_on: None,
                relator_name: Some("Ana Pérez".to_owned()),
                respondent_type: respondent_type.to_owned(),
                unlock_diploma_on_survey: true,
            })
        }

        async fn match_and_unlock_diploma(
            &self,
            _org: Uuid,
            _run: Uuid,
            _rut: Option<&str>,
            _email: Option<&str>,
        ) -> PortResult<Option<String>> {
            Ok(self.unlock_code.clone())
        }

        async fn get_complaint_org_by_slug(
            &self,
            org_slug: &str,
        ) -> PortResult<ComplaintPublicOrg> {
            Ok(ComplaintPublicOrg {
                slug: org_slug.to_owned(),
                legal_name: "OTEC Demo SpA".to_owned(),
                brand_name: Some("Demo".to_owned()),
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
        limit: u32,
        hits: Mutex<u32>,
    }

    #[async_trait]
    impl RateLimiter for FakeLimiter {
        async fn check_and_increment(
            &self,
            _scope: &str,
            _key: &str,
            _max_requests: u32,
            _window_minutes: i64,
        ) -> PortResult<()> {
            let mut h = self.hits.lock().unwrap();
            *h += 1;
            if *h > self.limit {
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
        async fn list_recent(&self, _org: Uuid, _limit: i32) -> PortResult<Vec<AuditEvent>> {
            Ok(self.0.lock().unwrap().clone())
        }
        async fn list_by_clause(
            &self,
            _org: Uuid,
            _c: u8,
            _limit: i32,
        ) -> PortResult<Vec<AuditEvent>> {
            Ok(vec![])
        }
    }

    struct FakeCache;

    #[async_trait]
    impl ReadinessCache for FakeCache {
        async fn get(&self, _org: Uuid, _year: i32) -> PortResult<Option<ReadinessReport>> {
            Ok(None)
        }
        async fn put(&self, _org: Uuid, _year: i32, _s: &ReadinessReport) -> PortResult<()> {
            Ok(())
        }
        async fn invalidate(&self, _org: Uuid, _year: i32) -> PortResult<()> {
            Ok(())
        }
    }

    #[tokio::test]
    async fn participant_survey_unlocks_diploma_and_writes_audit_event() {
        let org_id = Uuid::new_v4();
        let run_id = Uuid::new_v4();
        let raw_token = "survey-tok-123";
        let tokens = Arc::new(FakeTokens(Mutex::new(HashMap::new())));
        tokens
            .put(
                &hash_token(raw_token),
                &TokenRecord {
                    kind: TokenKind::QrSurvey,
                    organization_id: org_id,
                    subject_id: run_id.to_string(),
                    pin_hash: None,
                    expires_at: None,
                },
            )
            .await
            .unwrap();
        let audit = Arc::new(FakeAudit(Mutex::new(vec![])));
        let svc = SurveyKpiService::new(
            Arc::new(FakeSurveyRepo {
                responses: Mutex::new(vec![]),
                complaints: Mutex::new(vec![]),
            }),
            Arc::new(FakePortal {
                unlock_code: Some("OTEC-2026-ABCD1234".to_owned()),
            }),
            tokens,
            Arc::new(FakeLimiter {
                limit: 10,
                hits: Mutex::new(0),
            }),
            audit.clone(),
            Arc::new(FakeCache),
        );

        let res = svc
            .submit_public_survey(
                raw_token,
                "127.0.0.1",
                SubmitSurveyInput {
                    scores: json!({
                        "instructor_mastery": 5,
                        "content_relevance": 5,
                        "materials_platform": 4,
                        "logistics": 5
                    }),
                    comment: Some("Excelente relator".to_owned()),
                    participant_rut: Some("12.345.678-5".to_owned()),
                    participant_email: None,
                },
            )
            .await
            .unwrap();

        assert!(res.submitted);
        assert_eq!(res.overall_score, 5);
        assert_eq!(
            res.unlocked_diploma_code.as_deref(),
            Some("OTEC-2026-ABCD1234")
        );
        assert_eq!(
            res.verify_url.as_deref(),
            Some("/verificar/OTEC-2026-ABCD1234")
        );
        assert_eq!(audit.0.lock().unwrap().len(), 1);
        assert_eq!(audit.0.lock().unwrap()[0].action, "survey_submitted");
    }

    #[tokio::test]
    async fn public_complaint_logs_audit_event_and_enforces_rate_limit() {
        let audit = Arc::new(FakeAudit(Mutex::new(vec![])));
        let svc = SurveyKpiService::new(
            Arc::new(FakeSurveyRepo {
                responses: Mutex::new(vec![]),
                complaints: Mutex::new(vec![]),
            }),
            Arc::new(FakePortal { unlock_code: None }),
            Arc::new(FakeTokens(Mutex::new(HashMap::new()))),
            Arc::new(FakeLimiter {
                limit: 1,
                hits: Mutex::new(0),
            }),
            audit.clone(),
            Arc::new(FakeCache),
        );

        let ticket = svc
            .submit_public_complaint(
                "otec-demo",
                "10.0.0.1",
                SubmitComplaintInput {
                    kind: "reclamo".to_owned(),
                    description: "Sala sin calefacción".to_owned(),
                    contact: "alumno@ejemplo.cl".to_owned(),
                    course_run_id: None,
                },
            )
            .await
            .unwrap();
        assert_eq!(
            ticket.sla_due_on,
            Utc::now().date_naive() + Duration::days(15)
        );
        assert_eq!(audit.0.lock().unwrap()[0].action, "complaint_received");

        let err = svc
            .submit_public_complaint(
                "otec-demo",
                "10.0.0.1",
                SubmitComplaintInput {
                    kind: "reclamo".to_owned(),
                    description: "Segundo intento".to_owned(),
                    contact: "alumno@ejemplo.cl".to_owned(),
                    course_run_id: None,
                },
            )
            .await
            .unwrap_err();
        assert!(matches!(err, PortError::RateLimited));
    }
}
