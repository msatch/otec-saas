//! Application service for Phase 6 Public Lead Magnet:
//! "Autodiagnóstico NCh 2728: ¿Tu OTEC pasa la auditoría de seguimiento hoy?".

use std::sync::Arc;

use rand::RngCore;
use serde_json::json;

use crate::adapters::dynamodb::hash_token;
use crate::domain::entities::{
    NewSelfAssessmentLead, SelfAssessmentCatalog, SelfAssessmentLeadRecord, SelfAssessmentResponse,
    SubmitSelfAssessmentInput,
};
use crate::domain::nch2728::Modality;
use crate::domain::pdf::{render_self_assessment_pdf, SelfAssessmentPdfData};
use crate::domain::rut::Rut;
use crate::domain::self_assessment::{
    question_catalog, score_self_assessment, traffic_light_and_label,
};
use crate::ports::{
    IdempotencyClaim, IdempotencyStore, PortError, PortResult, RateLimiter,
    SelfAssessmentRepository,
};

const LEAD_IDEM_TTL_SECS: i64 = 24 * 60 * 60;

pub struct SelfAssessmentService {
    repo: Arc<dyn SelfAssessmentRepository>,
    rate_limiter: Arc<dyn RateLimiter>,
    idempotency: Arc<dyn IdempotencyStore>,
}

fn generate_report_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

fn is_valid_email(email: &str) -> bool {
    let trimmed = email.trim();
    let Some((local, domain)) = trimmed.split_once('@') else {
        return false;
    };
    !local.is_empty()
        && !domain.is_empty()
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && !trimmed.contains(char::is_whitespace)
}

fn build_response(lead: &SelfAssessmentLeadRecord, report_token: String) -> SelfAssessmentResponse {
    let score_u8 = u8::try_from(lead.total_score.clamp(0, 100)).unwrap_or(0);
    let (_, risk_label) = traffic_light_and_label(score_u8);
    let rut_formatted = Rut::parse(&lead.rut)
        .map(|r| r.formatted())
        .unwrap_or_else(|_| lead.rut.clone());
    let report_pdf_url = format!("/api/public/self-assessment/{report_token}/report.pdf");
    SelfAssessmentResponse {
        lead_id: lead.id,
        otec_name: lead.otec_name.clone(),
        rut: rut_formatted,
        total_score: score_u8,
        traffic_light: lead.traffic_light.clone(),
        risk_label: risk_label.to_owned(),
        clause_scores: lead.clause_scores.clone(),
        gaps: lead.gaps.clone(),
        report_token,
        report_pdf_url,
        created_at: lead.created_at,
    }
}

impl SelfAssessmentService {
    pub fn new(
        repo: Arc<dyn SelfAssessmentRepository>,
        rate_limiter: Arc<dyn RateLimiter>,
        idempotency: Arc<dyn IdempotencyStore>,
    ) -> Self {
        Self {
            repo,
            rate_limiter,
            idempotency,
        }
    }

    pub fn get_questions(&self) -> SelfAssessmentCatalog {
        question_catalog()
    }

    /// Evaluates the 15-question assessment, enforces rate limiting & idempotency,
    /// persists the lead, and returns `(response, is_idempotent_replay)`.
    pub async fn submit(
        &self,
        input: SubmitSelfAssessmentInput,
        client_ip: &str,
        header_idempotency_key: Option<&str>,
    ) -> PortResult<(SelfAssessmentResponse, bool)> {
        let otec_name = input.otec_name.trim().to_owned();
        if otec_name.is_empty() || otec_name.len() > 200 {
            return Err(PortError::Validation(
                "El nombre del OTEC es requerido".to_owned(),
            ));
        }
        let contact_name = input.contact_name.trim().to_owned();
        if contact_name.is_empty() || contact_name.len() > 150 {
            return Err(PortError::Validation(
                "El nombre de contacto es requerido".to_owned(),
            ));
        }
        let parsed_rut = Rut::parse(&input.rut).map_err(|_| {
            PortError::Validation("El RUT ingresado no es válido (módulo 11).".to_owned())
        })?;
        let rut_normalized = parsed_rut.normalized();

        let email = input.email.trim().to_lowercase();
        if !is_valid_email(&email) {
            return Err(PortError::Validation(
                "El correo electrónico ingresado no es válido".to_owned(),
            ));
        }

        let mut clean_modalities = Vec::new();
        for m in &input.modalities {
            let parsed = Modality::parse(m.trim()).ok_or_else(|| {
                PortError::Validation(format!("Modalidad inválida: {}", m.trim()))
            })?;
            let s = parsed.as_str().to_owned();
            if !clean_modalities.contains(&s) {
                clean_modalities.push(s);
            }
        }

        let scored = score_self_assessment(&input.answers).map_err(PortError::Validation)?;

        let rate_key = if client_ip.trim().is_empty() {
            rut_normalized.as_str()
        } else {
            client_ip.trim()
        };
        self.rate_limiter
            .check_and_increment("self_assessment", rate_key, 10, 15)
            .await?;

        let effective_idem_key = input
            .idempotency_key
            .as_deref()
            .or(header_idempotency_key)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);

        // Check for existing idempotent lead before inserting.
        if let Some(ref idem_key) = effective_idem_key {
            if let Some(existing) = self.repo.find_by_idempotency_key(idem_key).await? {
                let idem_hash = hash_token(idem_key);
                let token = match self
                    .idempotency
                    .try_claim(
                        "self_assessment",
                        &idem_hash,
                        &json!({}),
                        LEAD_IDEM_TTL_SECS,
                    )
                    .await?
                {
                    IdempotencyClaim::AlreadyExists(Some(v)) => v
                        .get("report_token")
                        .and_then(|t| t.as_str())
                        .unwrap_or_default()
                        .to_owned(),
                    _ => String::new(),
                };
                return Ok((build_response(&existing, token), true));
            }
        }

        let report_token = generate_report_token();
        let report_token_hash = hash_token(&report_token);
        let phone = input
            .phone
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);

        let answers_json = serde_json::to_value(&scored.normalized_answers)
            .map_err(|e| PortError::Internal(e.to_string()))?;
        let clause_scores_json = serde_json::to_value(&scored.clause_scores)
            .map_err(|e| PortError::Internal(e.to_string()))?;
        let gaps_json =
            serde_json::to_value(&scored.gaps).map_err(|e| PortError::Internal(e.to_string()))?;

        let new_lead = NewSelfAssessmentLead {
            otec_name,
            rut: rut_normalized,
            contact_name,
            email,
            phone,
            modalities: clean_modalities,
            answers_json,
            total_score: i16::from(scored.total_score),
            traffic_light: scored.traffic_light,
            clause_scores_json,
            gaps_json,
            report_token_hash,
            idempotency_key: effective_idem_key.clone(),
        };

        let inserted = match self.repo.insert_lead(&new_lead).await {
            Ok(lead) => lead,
            Err(PortError::Conflict(_)) if effective_idem_key.is_some() => {
                let idem_key = effective_idem_key.as_deref().unwrap_or("");
                if let Some(existing) = self.repo.find_by_idempotency_key(idem_key).await? {
                    let idem_hash = hash_token(idem_key);
                    let token = match self
                        .idempotency
                        .try_claim(
                            "self_assessment",
                            &idem_hash,
                            &json!({}),
                            LEAD_IDEM_TTL_SECS,
                        )
                        .await?
                    {
                        IdempotencyClaim::AlreadyExists(Some(v)) => v
                            .get("report_token")
                            .and_then(|t| t.as_str())
                            .unwrap_or_default()
                            .to_owned(),
                        _ => String::new(),
                    };
                    return Ok((build_response(&existing, token), true));
                }
                return Err(PortError::Conflict("duplicate self-assessment".to_owned()));
            }
            Err(e) => return Err(e),
        };

        if let Some(ref idem_key) = effective_idem_key {
            let idem_hash = hash_token(idem_key);
            let _ = self
                .idempotency
                .try_claim(
                    "self_assessment",
                    &idem_hash,
                    &json!({
                        "lead_id": inserted.id,
                        "report_token": report_token,
                    }),
                    LEAD_IDEM_TTL_SECS,
                )
                .await;
        }

        Ok((build_response(&inserted, report_token), false))
    }

    /// Generates the deterministic gap-report PDF (`%PDF-1.4`) for a valid `report_token`.
    pub async fn render_report_pdf(&self, report_token: &str) -> PortResult<(String, Vec<u8>)> {
        let trimmed = report_token.trim();
        if trimmed.is_empty() {
            return Err(PortError::NotFound);
        }
        let token_hash = hash_token(trimmed);
        let lead = self
            .repo
            .find_by_report_token_hash(&token_hash)
            .await?
            .ok_or(PortError::NotFound)?;

        let score_u8 = u8::try_from(lead.total_score.clamp(0, 100)).unwrap_or(0);
        let (_, risk_label) = traffic_light_and_label(score_u8);
        let rut_formatted = Rut::parse(&lead.rut)
            .map(|r| r.formatted())
            .unwrap_or_else(|_| lead.rut.clone());
        let rut_file = Rut::parse(&lead.rut)
            .map(|r| r.normalized())
            .unwrap_or_else(|_| lead.rut.clone());

        let pdf_bytes = render_self_assessment_pdf(&SelfAssessmentPdfData {
            otec_name: &lead.otec_name,
            rut_formatted: &rut_formatted,
            contact_name: &lead.contact_name,
            email: &lead.email,
            modalities: &lead.modalities,
            total_score: score_u8,
            traffic_light: &lead.traffic_light,
            risk_label,
            clause_scores: &lead.clause_scores,
            gaps: &lead.gaps,
            generated_at: lead.created_at,
        });

        let filename = format!("autodiagnostico-nch2728-{rut_file}.pdf");
        Ok((filename, pdf_bytes))
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use async_trait::async_trait;
    use chrono::Utc;
    use uuid::Uuid;

    use super::*;
    use crate::domain::self_assessment::SELF_ASSESSMENT_QUESTIONS;

    struct FakeLeadRepo {
        by_hash: Mutex<HashMap<String, SelfAssessmentLeadRecord>>,
        by_idem: Mutex<HashMap<String, SelfAssessmentLeadRecord>>,
    }

    #[async_trait]
    impl SelfAssessmentRepository for FakeLeadRepo {
        async fn find_by_idempotency_key(
            &self,
            idempotency_key: &str,
        ) -> PortResult<Option<SelfAssessmentLeadRecord>> {
            Ok(self.by_idem.lock().unwrap().get(idempotency_key).cloned())
        }

        async fn insert_lead(
            &self,
            lead: &NewSelfAssessmentLead,
        ) -> PortResult<SelfAssessmentLeadRecord> {
            let clause_scores = serde_json::from_value(lead.clause_scores_json.clone()).unwrap();
            let gaps = serde_json::from_value(lead.gaps_json.clone()).unwrap();
            let rec = SelfAssessmentLeadRecord {
                id: Uuid::new_v4(),
                otec_name: lead.otec_name.clone(),
                rut: lead.rut.clone(),
                contact_name: lead.contact_name.clone(),
                email: lead.email.clone(),
                phone: lead.phone.clone(),
                modalities: lead.modalities.clone(),
                total_score: lead.total_score,
                traffic_light: lead.traffic_light.clone(),
                clause_scores,
                gaps,
                created_at: Utc::now(),
            };
            self.by_hash
                .lock()
                .unwrap()
                .insert(lead.report_token_hash.clone(), rec.clone());
            if let Some(ref k) = lead.idempotency_key {
                self.by_idem.lock().unwrap().insert(k.clone(), rec.clone());
            }
            Ok(rec)
        }

        async fn find_by_report_token_hash(
            &self,
            report_token_hash: &str,
        ) -> PortResult<Option<SelfAssessmentLeadRecord>> {
            Ok(self.by_hash.lock().unwrap().get(report_token_hash).cloned())
        }
    }

    struct FakeLimiter(Mutex<u32>);

    #[async_trait]
    impl RateLimiter for FakeLimiter {
        async fn check_and_increment(
            &self,
            _scope: &str,
            _key: &str,
            max_requests: u32,
            _window_minutes: i64,
        ) -> PortResult<()> {
            let mut n = self.0.lock().unwrap();
            *n += 1;
            if *n > max_requests {
                return Err(PortError::RateLimited);
            }
            Ok(())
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
            _ttl: i64,
        ) -> PortResult<IdempotencyClaim> {
            let full = format!("{scope}#{key}");
            let mut m = self.0.lock().unwrap();
            if let Some(prev) = m.get(&full) {
                return Ok(IdempotencyClaim::AlreadyExists(Some(prev.clone())));
            }
            m.insert(full, payload.clone());
            Ok(IdempotencyClaim::Claimed)
        }
    }

    fn valid_input(idem: Option<&str>) -> SubmitSelfAssessmentInput {
        let answers: HashMap<String, String> = SELF_ASSESSMENT_QUESTIONS
            .iter()
            .map(|q| (q.id.to_owned(), "parcial".to_owned()))
            .collect();
        SubmitSelfAssessmentInput {
            otec_name: "Capacitación Pacífico SpA".to_owned(),
            rut: "76.086.428-5".to_owned(),
            contact_name: "Carolina Muñoz".to_owned(),
            email: "carolina@pacifico-otec.cl".to_owned(),
            phone: Some("+56 9 8765 4321".to_owned()),
            modalities: vec!["presencial".to_owned(), "sincronico".to_owned()],
            answers,
            idempotency_key: idem.map(str::to_owned),
        }
    }

    #[tokio::test]
    async fn submit_persists_lead_replays_idempotently_and_renders_valid_pdf() {
        let svc = SelfAssessmentService::new(
            Arc::new(FakeLeadRepo {
                by_hash: Mutex::new(HashMap::new()),
                by_idem: Mutex::new(HashMap::new()),
            }),
            Arc::new(FakeLimiter(Mutex::new(0))),
            Arc::new(FakeIdem(Mutex::new(HashMap::new()))),
        );

        let (res1, replay1) = svc
            .submit(valid_input(Some("client-key-1")), "200.1.2.3", None)
            .await
            .unwrap();
        assert!(!replay1);
        assert_eq!(res1.rut, "76.086.428-5");
        assert_eq!(res1.clause_scores.len(), 7);
        assert_eq!(res1.gaps.len(), 15);
        assert_eq!(res1.report_token.len(), 64);

        // Replay returns exact same lead_id and report_token
        let (res2, replay2) = svc
            .submit(valid_input(Some("client-key-1")), "200.1.2.3", None)
            .await
            .unwrap();
        assert!(replay2);
        assert_eq!(res1.lead_id, res2.lead_id);
        assert_eq!(res1.report_token, res2.report_token);

        // PDF download renders valid %PDF-1.4 bytes
        let (filename, pdf) = svc.render_report_pdf(&res1.report_token).await.unwrap();
        assert_eq!(filename, "autodiagnostico-nch2728-76086428-5.pdf");
        assert!(pdf.starts_with(b"%PDF-1.4\n"));
        assert!(pdf.ends_with(b"%%EOF\n"));

        // Unknown token -> NotFound
        let not_found = svc.render_report_pdf("unknown-token").await.unwrap_err();
        assert!(matches!(not_found, PortError::NotFound));
    }

    #[tokio::test]
    async fn rejects_invalid_rut_and_enforces_rate_limit() {
        let svc = SelfAssessmentService::new(
            Arc::new(FakeLeadRepo {
                by_hash: Mutex::new(HashMap::new()),
                by_idem: Mutex::new(HashMap::new()),
            }),
            Arc::new(FakeLimiter(Mutex::new(10))),
            Arc::new(FakeIdem(Mutex::new(HashMap::new()))),
        );

        let mut bad = valid_input(None);
        bad.rut = "12.345.678-9".to_owned();
        let err = svc.submit(bad, "1.1.1.1", None).await.unwrap_err();
        assert!(matches!(err, PortError::Validation(_)));

        let limited = svc
            .submit(valid_input(None), "1.1.1.1", None)
            .await
            .unwrap_err();
        assert!(matches!(limited, PortError::RateLimited));
    }
}
