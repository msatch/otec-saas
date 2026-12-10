//! Domain entities for the 5 V1 modules.

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::nch2728::Modality;

#[derive(Debug, Clone, Serialize)]
pub struct Organization {
    pub id: Uuid,
    pub slug: String,
    pub legal_name: String,
    pub rut: String,
    pub sence_code: Option<String>,
}

// Module 1: Cursos / Carpeta del Curso
#[derive(Debug, Clone, Serialize)]
pub struct Course {
    pub id: Uuid,
    pub organization_id: Uuid,
    pub name: String,
    pub sence_code: Option<String>,
    pub modality: Modality,
    pub duration_hours: f64,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct NewCourse {
    pub name: String,
    pub sence_code: Option<String>,
    pub modality: Modality,
    pub duration_hours: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct CourseRun {
    pub id: Uuid,
    pub course_id: Uuid,
    pub relator_id: Option<Uuid>,
    pub starts_on: NaiveDate,
    pub ends_on: Option<NaiveDate>,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Participant {
    pub id: Uuid,
    pub course_run_id: Uuid,
    pub rut: String,
    pub full_name: String,
}

// Module 2: Relatores y Proveedores
#[derive(Debug, Clone, Serialize)]
pub struct Relator {
    pub id: Uuid,
    pub rut: String,
    pub full_name: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Supplier {
    pub id: Uuid,
    pub rut: String,
    pub name: String,
    pub critical: bool,
    pub status: String,
}

// Module 3: Encuestas y Objetivos de Calidad
#[derive(Debug, Clone, Serialize)]
pub struct QualityObjective {
    pub id: Uuid,
    pub name: String,
    pub target_value: f64,
    pub current_value: Option<f64>,
    pub year: i16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SurveyResponse {
    pub course_run_id: Uuid,
    pub overall_score: i16,
    pub relator_score: Option<i16>,
    pub comment: Option<String>,
}

// Module 4: SGC / Mejora
#[derive(Debug, Clone, Serialize)]
pub struct SgcDocument {
    pub id: Uuid,
    pub code: String,
    pub title: String,
    pub version: i32,
    pub clause: i16,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct NonConformity {
    pub id: Uuid,
    pub origin: String,
    pub clause: i16,
    pub description: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct InternalAudit {
    pub id: Uuid,
    pub year: i16,
    pub auditor_name: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ManagementReview {
    pub id: Uuid,
    pub year: i16,
    pub held_on: Option<NaiveDate>,
}

// Module 5: Modo Auditoría
#[derive(Debug, Clone, Serialize)]
pub struct AuditRoom {
    pub id: Uuid,
    pub auditor_label: Option<String>,
    pub expires_at: DateTime<Utc>,
}

/// Purpose of a zero-login token.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TokenKind {
    RelatorUpload,
    QrSurvey,
    AuditRoom,
    DiplomaVerify,
}

impl TokenKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::RelatorUpload => "relator_upload",
            Self::QrSurvey => "qr_survey",
            Self::AuditRoom => "audit_room",
            Self::DiplomaVerify => "diploma_verify",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenRecord {
    pub kind: TokenKind,
    pub organization_id: Uuid,
    pub subject_id: String,
    pub expires_at: DateTime<Utc>,
}
