//! Pure deterministic domain rules for relator competency, supplier renewal,
//! Clause 8 checklist, NCh 2728 audit readiness, CAPA state transitions, and Argon2id PINs.

use argon2::password_hash::rand_core::OsRng;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use chrono::{DateTime, Duration, NaiveDate, Utc};

use super::entities::{Clause8Checklist, ReadinessClauseStatus, ReadinessGap, ReadinessReport};

/// Computes relator competency status per `specs/03-relators-suppliers.md`:
/// - `docs_pendientes`: missing CV, degrees, or contract
/// - `evaluacion_vencida`: all 3 docs present, but never evaluated or > 365 days ago
/// - `habilitado`: all 3 docs present and evaluated within the last 365 days
pub fn compute_relator_status(
    has_cv: bool,
    has_degrees: bool,
    has_contract: bool,
    last_evaluated_at: Option<DateTime<Utc>>,
    now: DateTime<Utc>,
) -> &'static str {
    if !(has_cv && has_degrees && has_contract) {
        return "docs_pendientes";
    }
    match last_evaluated_at {
        Some(ts) if ts >= now - Duration::days(365) => "habilitado",
        _ => "evaluacion_vencida",
    }
}

/// Computes supplier renewal status per `specs/03-relators-suppliers.md`:
/// - `vencida`: never evaluated or `next_evaluation_on < today`
/// - `por_vencer`: `today <= next_evaluation_on <= today + 30d`
/// - `vigente`: `next_evaluation_on > today + 30d`
pub fn compute_supplier_renewal(
    next_evaluation_on: Option<NaiveDate>,
    last_evaluated_at: Option<DateTime<Utc>>,
    today: NaiveDate,
) -> &'static str {
    if last_evaluated_at.is_none() {
        return "vencida";
    }
    match next_evaluation_on {
        None => "vencida",
        Some(due) if due < today => "vencida",
        Some(due) if due <= today + Duration::days(30) => "por_vencer",
        Some(_) => "vigente",
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Clause8Input {
    pub has_syllabus: bool,
    pub relator_habilitado: bool,
    pub has_attendance: bool,
    pub has_grades: bool,
    pub participant_survey_count: i64,
    pub issued_diploma_count: i64,
}

/// Computes the 6-item Clause 8 *Carpeta del Curso* checklist per `specs/02-courses-diplomas.md`.
pub fn compute_clause8_checklist(input: Clause8Input) -> Clause8Checklist {
    let surveys_collected = input.participant_survey_count > 0;
    let diplomas_issued = input.issued_diploma_count > 0;
    let flags = [
        input.has_syllabus,
        input.relator_habilitado,
        input.has_attendance,
        input.has_grades,
        surveys_collected,
        diplomas_issued,
    ];
    let completed_count = u8::try_from(flags.iter().filter(|&&b| b).count()).unwrap_or(0);
    Clause8Checklist {
        syllabus_linked: input.has_syllabus,
        relator_habilitado: input.relator_habilitado,
        attendance_attached: input.has_attendance,
        grades_recorded: input.has_grades,
        surveys_collected,
        diplomas_issued,
        completed_count,
        total_count: 6,
    }
}

#[derive(Debug, Clone)]
pub struct ReadinessInput {
    pub year: i16,
    pub onboarding_completed: bool,
    pub has_approved_pol_and_mtz: bool,
    pub has_quality_objectives: bool,
    pub total_relators: usize,
    pub habilitado_relators: usize,
    pub total_critical_suppliers: usize,
    pub valid_critical_suppliers: usize,
    pub total_course_runs: usize,
    pub complete_course_runs: usize,
    pub has_participant_surveys: bool,
    pub has_completed_internal_audit: bool,
    pub has_approved_management_review: bool,
    pub overdue_open_capas: usize,
    pub overdue_efficacy_checks: usize,
    pub next_audit_date: Option<NaiveDate>,
    pub now: DateTime<Utc>,
}

fn ratio_points(done: usize, total: usize, max_pts: u8) -> u8 {
    if total == 0 {
        return max_pts;
    }
    let pts = (done * usize::from(max_pts)) / total;
    u8::try_from(pts).unwrap_or(max_pts).min(max_pts)
}

fn clause_status_label(score: u8, max_score: u8) -> String {
    if max_score == 0 {
        return "verde".to_owned();
    }
    let pct = (u32::from(score) * 100) / u32::from(max_score);
    if pct >= 85 {
        "verde".to_owned()
    } else if pct >= 60 {
        "amarillo".to_owned()
    } else {
        "rojo".to_owned()
    }
}

/// Deterministic weighted NCh 2728:2015 readiness engine (0–100) per `specs/05-capa-audit-room.md`.
pub fn compute_readiness_score(input: &ReadinessInput) -> ReadinessReport {
    let mut gaps = Vec::new();

    // Cl. 4–6 (15 pts)
    let mut c46: u8 = 0;
    if input.onboarding_completed {
        c46 += 5;
    } else {
        gaps.push(ReadinessGap {
            clause: 4,
            severity: "high".to_owned(),
            message: "Completar configuración inicial (Onboarding) del OTEC.".to_owned(),
            action_route: "/onboarding".to_owned(),
        });
    }
    if input.has_approved_pol_and_mtz {
        c46 += 5;
    } else {
        gaps.push(ReadinessGap {
            clause: 5,
            severity: "high".to_owned(),
            message: "Aprobar Política de Calidad (POL-01) y Matriz de Riesgos (MTZ-01)."
                .to_owned(),
            action_route: "/app/sgc".to_owned(),
        });
    }
    if input.has_quality_objectives {
        c46 += 5;
    } else {
        gaps.push(ReadinessGap {
            clause: 6,
            severity: "medium".to_owned(),
            message: "Configurar Objetivos e Indicadores de Calidad para el ciclo actual."
                .to_owned(),
            action_route: "/app/indicadores".to_owned(),
        });
    }

    // Cl. 7 (20 pts: 12 relators + 8 critical suppliers)
    let rel_pts = ratio_points(input.habilitado_relators, input.total_relators, 12);
    if input.total_relators > input.habilitado_relators {
        gaps.push(ReadinessGap {
            clause: 7,
            severity: "high".to_owned(),
            message: format!(
                "{} relator(es) con documentos pendientes o evaluación vencida.",
                input.total_relators - input.habilitado_relators
            ),
            action_route: "/app/relatores".to_owned(),
        });
    }
    let sup_pts = ratio_points(
        input.valid_critical_suppliers,
        input.total_critical_suppliers,
        8,
    );
    if input.total_critical_suppliers > input.valid_critical_suppliers {
        gaps.push(ReadinessGap {
            clause: 7,
            severity: "medium".to_owned(),
            message: format!(
                "{} proveedor(es) crítico(s) con evaluación anual pendiente o vencida.",
                input.total_critical_suppliers - input.valid_critical_suppliers
            ),
            action_route: "/app/proveedores".to_owned(),
        });
    }
    let c7 = rel_pts + sup_pts;

    // Cl. 8 (25 pts)
    let c8 = ratio_points(input.complete_course_runs, input.total_course_runs, 25);
    if input.total_course_runs > input.complete_course_runs {
        gaps.push(ReadinessGap {
            clause: 8,
            severity: "high".to_owned(),
            message: match input.total_course_runs - input.complete_course_runs {
                1 => "Ver 1 carpeta pendiente".to_owned(),
                count => format!("Ver {count} carpetas pendientes"),
            },
            action_route: format!("/cursos?year={}&incomplete=true", input.year),
        });
    }

    // Cl. 9 (20 pts: 6 surveys + 7 internal audit + 7 management review)
    let mut c9: u8 = 0;
    if input.has_participant_surveys {
        c9 += 6;
    } else {
        gaps.push(ReadinessGap {
            clause: 9,
            severity: "medium".to_owned(),
            message: "Aún no hay encuestas de satisfacción registradas en el ciclo.".to_owned(),
            action_route: "/app/indicadores".to_owned(),
        });
    }
    if input.has_completed_internal_audit {
        c9 += 7;
    } else {
        gaps.push(ReadinessGap {
            clause: 9,
            severity: "high".to_owned(),
            message: "Completar Auditoría Interna anual (Cláusula 9.2).".to_owned(),
            action_route: "/app/mejora".to_owned(),
        });
    }
    if input.has_approved_management_review {
        c9 += 7;
    } else {
        gaps.push(ReadinessGap {
            clause: 9,
            severity: "high".to_owned(),
            message: "Aprobar Acta de Revisión por la Dirección anual (Cláusula 9.3).".to_owned(),
            action_route: "/app/mejora".to_owned(),
        });
    }

    // Cl. 10 (20 pts: 12 zero overdue open CAPAs + 8 zero overdue efficacy checks)
    let mut c10: u8 = 0;
    if input.overdue_open_capas == 0 {
        c10 += 12;
    } else {
        gaps.push(ReadinessGap {
            clause: 10,
            severity: "high".to_owned(),
            message: format!(
                "{} No Conformidad(es) vencida(s) sin cierre.",
                input.overdue_open_capas
            ),
            action_route: "/app/mejora".to_owned(),
        });
    }
    if input.overdue_efficacy_checks == 0 {
        c10 += 8;
    } else {
        gaps.push(ReadinessGap {
            clause: 10,
            severity: "high".to_owned(),
            message: format!(
                "{} verificación(es) de eficacia CAPA vencida(s).",
                input.overdue_efficacy_checks
            ),
            action_route: "/app/mejora".to_owned(),
        });
    }

    let score = c46 + c7 + c8 + c9 + c10;
    let traffic_light = if score >= 85 {
        "verde".to_owned()
    } else if score >= 60 {
        "amarillo".to_owned()
    } else {
        "rojo".to_owned()
    };

    let today = input.now.date_naive();
    let days_until_audit = input.next_audit_date.map(|d| (d - today).num_days());

    let clauses = vec![
        ReadinessClauseStatus {
            clause: 4,
            title: "Contexto, Liderazgo y Planificación (Cl. 4–6)".to_owned(),
            score: c46,
            max_score: 15,
            traffic_light: clause_status_label(c46, 15),
        },
        ReadinessClauseStatus {
            clause: 7,
            title: "Apoyo: Relatores y Proveedores (Cl. 7)".to_owned(),
            score: c7,
            max_score: 20,
            traffic_light: clause_status_label(c7, 20),
        },
        ReadinessClauseStatus {
            clause: 8,
            title: "Operación: Carpetas de Curso (Cl. 8)".to_owned(),
            score: c8,
            max_score: 25,
            traffic_light: clause_status_label(c8, 25),
        },
        ReadinessClauseStatus {
            clause: 9,
            title: "Evaluación del Desempeño (Cl. 9)".to_owned(),
            score: c9,
            max_score: 20,
            traffic_light: clause_status_label(c9, 20),
        },
        ReadinessClauseStatus {
            clause: 10,
            title: "Mejora: CAPA y Eficacia (Cl. 10)".to_owned(),
            score: c10,
            max_score: 20,
            traffic_light: clause_status_label(c10, 20),
        },
    ];

    ReadinessReport {
        year: input.year,
        score,
        traffic_light,
        days_until_audit,
        clauses,
        gaps,
        computed_at: input.now,
    }
}

/// Enforces the 4-step CAPA state machine per `specs/05-capa-audit-room.md`:
/// `open -> in_progress -> pending_efficacy -> closed`.
pub fn validate_capa_transition(
    current_status: &str,
    next_status: &str,
    efficacy_check_due_at: Option<NaiveDate>,
    efficacy_result: Option<&str>,
    today: NaiveDate,
) -> Result<(), String> {
    if current_status == "closed" {
        return Err("Una No Conformidad cerrada no puede modificarse.".to_owned());
    }
    match (current_status, next_status) {
        (a, b) if a == b => Ok(()),
        ("open", "in_progress") => Ok(()),
        ("open" | "in_progress", "pending_efficacy") => {
            let due = efficacy_check_due_at.ok_or_else(|| {
                "Debe programar una fecha de verificación de eficacia (30 a 60 días).".to_owned()
            })?;
            let min_due = today + Duration::days(30);
            let max_due = today + Duration::days(60);
            if due < min_due || due > max_due {
                return Err(
                    "La verificación de eficacia debe programarse entre 30 y 60 días.".to_owned(),
                );
            }
            Ok(())
        }
        ("pending_efficacy", "closed") => {
            if efficacy_result.map(str::trim).unwrap_or("").is_empty() {
                return Err(
                    "Debe registrar el resultado de verificación de eficacia para cerrar."
                        .to_owned(),
                );
            }
            Ok(())
        }
        _ => Err(format!(
            "Transición CAPA no permitida: {current_status} -> {next_status}"
        )),
    }
}

/// Hashes a 6-digit Audit Room PIN using Argon2id.
pub fn hash_pin(pin: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(pin.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| e.to_string())
}

/// Verifies a plaintext PIN against an Argon2id PHC hash string.
pub fn verify_pin(pin: &str, hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(pin.as_bytes(), &parsed)
        .is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relator_status_rules() {
        let now = Utc::now();
        assert_eq!(
            compute_relator_status(true, false, true, Some(now), now),
            "docs_pendientes"
        );
        assert_eq!(
            compute_relator_status(true, true, true, None, now),
            "evaluacion_vencida"
        );
        assert_eq!(
            compute_relator_status(true, true, true, Some(now - Duration::days(400)), now),
            "evaluacion_vencida"
        );
        assert_eq!(
            compute_relator_status(true, true, true, Some(now - Duration::days(30)), now),
            "habilitado"
        );
    }

    #[test]
    fn supplier_renewal_rules() {
        let today = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
        let eval = Some(Utc::now());
        assert_eq!(compute_supplier_renewal(None, None, today), "vencida");
        assert_eq!(
            compute_supplier_renewal(NaiveDate::from_ymd_opt(2026, 5, 1), eval, today),
            "vencida"
        );
        assert_eq!(
            compute_supplier_renewal(NaiveDate::from_ymd_opt(2026, 6, 20), eval, today),
            "por_vencer"
        );
        assert_eq!(
            compute_supplier_renewal(NaiveDate::from_ymd_opt(2026, 9, 1), eval, today),
            "vigente"
        );
    }

    #[test]
    fn clause8_checklist_counts_six_items() {
        let c = compute_clause8_checklist(Clause8Input {
            has_syllabus: true,
            relator_habilitado: true,
            has_attendance: true,
            has_grades: false,
            participant_survey_count: 5,
            issued_diploma_count: 0,
        });
        assert_eq!(c.completed_count, 4);
        assert_eq!(c.total_count, 6);
        assert!(c.surveys_collected);
        assert!(!c.diplomas_issued);
    }

    #[test]
    fn readiness_score_hits_100_when_complete() {
        let now = Utc::now();
        let report = compute_readiness_score(&ReadinessInput {
            year: 2026,
            onboarding_completed: true,
            has_approved_pol_and_mtz: true,
            has_quality_objectives: true,
            total_relators: 2,
            habilitado_relators: 2,
            total_critical_suppliers: 1,
            valid_critical_suppliers: 1,
            total_course_runs: 3,
            complete_course_runs: 3,
            has_participant_surveys: true,
            has_completed_internal_audit: true,
            has_approved_management_review: true,
            overdue_open_capas: 0,
            overdue_efficacy_checks: 0,
            next_audit_date: Some(now.date_naive() + Duration::days(45)),
            now,
        });
        assert_eq!(report.score, 100);
        assert_eq!(report.traffic_light, "verde");
        assert_eq!(report.days_until_audit, Some(45));
        assert!(report.gaps.is_empty());
    }

    #[test]
    fn capa_transition_enforces_30_to_60_day_window_and_efficacy_result() {
        let today = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
        assert!(validate_capa_transition("open", "in_progress", None, None, today).is_ok());
        assert!(validate_capa_transition(
            "in_progress",
            "pending_efficacy",
            Some(today + Duration::days(10)),
            None,
            today
        )
        .is_err());
        assert!(validate_capa_transition(
            "in_progress",
            "pending_efficacy",
            Some(today + Duration::days(45)),
            None,
            today
        )
        .is_ok());
        assert!(
            validate_capa_transition("pending_efficacy", "closed", None, Some(""), today).is_err()
        );
        assert!(validate_capa_transition(
            "pending_efficacy",
            "closed",
            None,
            Some("Sin recurrencia en 45 días"),
            today
        )
        .is_ok());
    }

    #[test]
    fn argon2_pin_roundtrip() {
        let h = hash_pin("123456").unwrap();
        assert!(verify_pin("123456", &h));
        assert!(!verify_pin("654321", &h));
    }
}
