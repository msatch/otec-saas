//! PostgreSQL adapter for Phase 6 Public Self-Assessment Lead Magnet (`self_assessment_leads`).
//! Intentionally global (non-tenant pre-signup acquisition table), never exposed to tenant APIs.

use async_trait::async_trait;
use sqlx::postgres::PgRow;
use sqlx::{PgPool, Row};

use crate::adapters::postgres::db_err;
use crate::domain::entities::{
    NewSelfAssessmentLead, SelfAssessmentClauseScore, SelfAssessmentGap, SelfAssessmentLeadRecord,
};
use crate::ports::{PortError, PortResult, SelfAssessmentRepository};

const LEAD_COLS: &str = "id, otec_name, rut, contact_name, email, phone, modalities, \
    total_score, traffic_light, clause_scores_json, gaps_json, created_at";

fn lead_from_row(r: &PgRow) -> PortResult<SelfAssessmentLeadRecord> {
    let clause_json: serde_json::Value = r.get("clause_scores_json");
    let gaps_json: serde_json::Value = r.get("gaps_json");
    let clause_scores: Vec<SelfAssessmentClauseScore> =
        serde_json::from_value(clause_json).map_err(|e| PortError::Internal(e.to_string()))?;
    let gaps: Vec<SelfAssessmentGap> =
        serde_json::from_value(gaps_json).map_err(|e| PortError::Internal(e.to_string()))?;

    Ok(SelfAssessmentLeadRecord {
        id: r.get("id"),
        otec_name: r.get("otec_name"),
        rut: r.get("rut"),
        contact_name: r.get("contact_name"),
        email: r.get("email"),
        phone: r.get("phone"),
        modalities: r.get("modalities"),
        total_score: r.get("total_score"),
        traffic_light: r.get("traffic_light"),
        clause_scores,
        gaps,
        created_at: r.get("created_at"),
    })
}

#[derive(Clone)]
pub struct PgSelfAssessmentRepository {
    pool: PgPool,
}

impl PgSelfAssessmentRepository {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl SelfAssessmentRepository for PgSelfAssessmentRepository {
    async fn find_by_idempotency_key(
        &self,
        idempotency_key: &str,
    ) -> PortResult<Option<SelfAssessmentLeadRecord>> {
        let row = sqlx::query(&format!(
            "SELECT {LEAD_COLS} FROM self_assessment_leads WHERE idempotency_key = $1"
        ))
        .bind(idempotency_key)
        .fetch_optional(&self.pool)
        .await
        .map_err(db_err)?;

        row.as_ref().map(lead_from_row).transpose()
    }

    async fn insert_lead(
        &self,
        lead: &NewSelfAssessmentLead,
    ) -> PortResult<SelfAssessmentLeadRecord> {
        let row = sqlx::query(&format!(
            "INSERT INTO self_assessment_leads \
             (otec_name, rut, contact_name, email, phone, modalities, answers_json, \
              total_score, traffic_light, clause_scores_json, gaps_json, \
              report_token_hash, idempotency_key) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) \
             RETURNING {LEAD_COLS}"
        ))
        .bind(&lead.otec_name)
        .bind(&lead.rut)
        .bind(&lead.contact_name)
        .bind(&lead.email)
        .bind(&lead.phone)
        .bind(&lead.modalities)
        .bind(&lead.answers_json)
        .bind(lead.total_score)
        .bind(&lead.traffic_light)
        .bind(&lead.clause_scores_json)
        .bind(&lead.gaps_json)
        .bind(&lead.report_token_hash)
        .bind(&lead.idempotency_key)
        .fetch_one(&self.pool)
        .await
        .map_err(db_err)?;

        lead_from_row(&row)
    }

    async fn find_by_report_token_hash(
        &self,
        report_token_hash: &str,
    ) -> PortResult<Option<SelfAssessmentLeadRecord>> {
        let row = sqlx::query(&format!(
            "SELECT {LEAD_COLS} FROM self_assessment_leads WHERE report_token_hash = $1"
        ))
        .bind(report_token_hash)
        .fetch_optional(&self.pool)
        .await
        .map_err(db_err)?;

        row.as_ref().map(lead_from_row).transpose()
    }
}
