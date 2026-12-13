//! Pure deterministic 15-question NCh 2728:2015 self-assessment bank & scorer
//! for the public lead magnet: "Autodiagnóstico NCh 2728: ¿Qué respaldos necesitas revisar?".

use std::collections::HashMap;

use super::entities::{
    SelfAssessmentCatalog, SelfAssessmentClauseScore, SelfAssessmentGap, SelfAssessmentQuestionDto,
};
use super::nch2728::CLAUSES;

pub const SELF_ASSESSMENT_VERSION: &str = "nch2728-2015-v1";

#[derive(Debug, Clone, Copy)]
pub struct SelfAssessmentQuestionDef {
    pub id: &'static str,
    pub clause: u8,
    pub weight: u8,
    pub prompt: &'static str,
    pub recommendation: &'static str,
}

/// Canonical 15-question bank across NCh 2728:2015 Clauses 4–10 (total weight = 100 pts).
#[rustfmt::skip]
pub const SELF_ASSESSMENT_QUESTIONS: [SelfAssessmentQuestionDef; 15] = [
    SelfAssessmentQuestionDef {
        id: "q01",
        clause: 4,
        weight: 5,
        prompt: "¿Tu OTEC tiene definido y documentado el alcance del SGC acorde a las modalidades que realmente dicta (Presencial, Sincrónico/Zoom, E-learning)?",
        recommendation: "Actualizar el Alcance del SGC en la Lista Maestra para reflejar exactamente tus modalidades reales.",
    },
    SelfAssessmentQuestionDef {
        id: "q02",
        clause: 4,
        weight: 5,
        prompt: "¿Tienes identificadas las partes interesadas relevantes (SENCE, OTICs, empresas mandantes, participantes) y sus requisitos vigentes?",
        recommendation: "Documentar la matriz de partes interesadas y requisitos SENCE/OTIC aplicables (Cláusula 4.2).",
    },
    SelfAssessmentQuestionDef {
        id: "q03",
        clause: 5,
        weight: 5,
        prompt: "¿La Política de Calidad (POL-01) está aprobada por la Dirección, fechada y comunicada al equipo y relatores?",
        recommendation: "Emitir y aprobar la Política de Calidad vigente con fecha y firma del Director del OTEC.",
    },
    SelfAssessmentQuestionDef {
        id: "q04",
        clause: 5,
        weight: 5,
        prompt: "¿Están formalmente asignados los roles y responsabilidades del SGC (Dirección y Encargado de Calidad)?",
        recommendation: "Formalizar los perfiles de cargo y responsabilidades del Encargado de Calidad (Cláusula 5.3).",
    },
    SelfAssessmentQuestionDef {
        id: "q05",
        clause: 6,
        weight: 5,
        prompt: "¿Cuentas con una Matriz de Riesgos y Oportunidades (MTZ-01) actualizada al último año con acciones preventivas?",
        recommendation: "Actualizar la Matriz de Riesgos incluyendo riesgos operativos por modalidad y Franquicia Tributaria.",
    },
    SelfAssessmentQuestionDef {
        id: "q06",
        clause: 6,
        weight: 5,
        prompt: "¿Tienes Objetivos e Indicadores de Calidad medibles para el ciclo actual (ej. satisfacción ≥ 85%, cumplimiento de carpetas 100%)?",
        recommendation: "Configurar los 5 objetivos de calidad anuales con metas medibles y seguimiento periódico.",
    },
    SelfAssessmentQuestionDef {
        id: "q07",
        clause: 7,
        weight: 8,
        prompt: "¿Todos tus relatores activos tienen carpeta completa y vigente (CV actualizado, títulos/certificaciones y contrato firmado)?",
        recommendation: "Completar las carpetas de relatores (CV, títulos, contrato y REUF) antes de asignarlos a cursos.",
    },
    SelfAssessmentQuestionDef {
        id: "q08",
        clause: 7,
        weight: 6,
        prompt: "¿Realizas y documentas anualmente la Evaluación de Desempeño de Relatores y Proveedores Críticos?",
        recommendation: "Ejecutar las evaluaciones anuales de relatores y proveedores críticos con registro fechado.",
    },
    SelfAssessmentQuestionDef {
        id: "q09",
        clause: 7,
        weight: 6,
        prompt: "¿Tu Lista Maestra de Documentos y Registros controla versiones vigentes y obsoletas sin copias desactualizadas?",
        recommendation: "Centralizar la Lista Maestra con control de versiones (`borrador -> vigente -> obsoleto`).",
    },
    SelfAssessmentQuestionDef {
        id: "q10",
        clause: 8,
        weight: 10,
        prompt: "¿Cada curso ejecutado cuenta con su Carpeta del Curso completa (diseño instruccional/Código SENCE, nómina, respaldo LCE/SIRA y notas)?",
        recommendation: "Estandarizar la Carpeta del Curso con checklist de 6 puntos (incluyendo respaldo LCE/SIRA).",
    },
    SelfAssessmentQuestionDef {
        id: "q11",
        clause: 8,
        weight: 10,
        prompt: "¿Emites diplomas o certificados con trazabilidad y registro de entrega vinculado a los participantes aprobados?",
        recommendation: "Emitir diplomas trazables con código único de verificación por participante aprobado.",
    },
    SelfAssessmentQuestionDef {
        id: "q12",
        clause: 9,
        weight: 7,
        prompt: "¿Recolectas y tabulas encuestas de satisfacción de participantes y empresas mandantes con fechas auténticas post-curso?",
        recommendation: "Implementar encuestas digitales con código QR/WhatsApp y marca temporal auténtica al cierre del curso.",
    },
    SelfAssessmentQuestionDef {
        id: "q13",
        clause: 9,
        weight: 8,
        prompt: "¿Ejecutaste tu Auditoría Interna anual (Cl. 9.2) y el Acta de Revisión por la Dirección (Cl. 9.3) en los últimos 12 meses?",
        recommendation: "Programar la Auditoría Interna NCh 2728 y generar el Acta de Revisión por la Dirección firmada.",
    },
    SelfAssessmentQuestionDef {
        id: "q14",
        clause: 10,
        weight: 7,
        prompt: "¿Dispones de un Buzón de Reclamos y Sugerencias activo con registro de plazos de respuesta (SLA)?",
        recommendation: "Habilitar un Buzón de Reclamos público conectado al registro de No Conformidades con SLA.",
    },
    SelfAssessmentQuestionDef {
        id: "q15",
        clause: 10,
        weight: 8,
        prompt: "¿Tus No Conformidades incluyen análisis de causa raíz (ej. 5 Porqués), plan de acción y Verificación de Eficacia a 30–60 días?",
        recommendation: "Adoptar el ciclo CAPA de 4 pasos (Hallazgo -> 5 Porqués -> Plan -> Verificación de Eficacia 30–60 días).",
    },
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AnswerValue {
    Si,
    Parcial,
    No,
}

impl AnswerValue {
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "si" | "sí" => Some(Self::Si),
            "parcial" => Some(Self::Parcial),
            "no" => Some(Self::No),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Si => "si",
            Self::Parcial => "parcial",
            Self::No => "no",
        }
    }

    pub fn points(self, weight: u8) -> u8 {
        match self {
            Self::Si => weight,
            Self::Parcial => weight / 2,
            Self::No => 0,
        }
    }
}

pub fn question_catalog() -> SelfAssessmentCatalog {
    let total_weight: u8 = SELF_ASSESSMENT_QUESTIONS.iter().map(|q| q.weight).sum();
    let questions = SELF_ASSESSMENT_QUESTIONS
        .iter()
        .map(|q| SelfAssessmentQuestionDto {
            id: q.id.to_owned(),
            clause: q.clause,
            weight: q.weight,
            prompt: q.prompt.to_owned(),
        })
        .collect();
    SelfAssessmentCatalog {
        version: SELF_ASSESSMENT_VERSION.to_owned(),
        total_weight,
        questions,
    }
}

pub fn traffic_light_and_label(score: u8) -> (&'static str, &'static str) {
    if score >= 85 {
        (
            "verde",
            "Avance alto declarado. Verifica los respaldos de cada respuesta.",
        )
    } else if score >= 60 {
        (
            "amarillo",
            "Avance parcial declarado. Prioriza las brechas pendientes.",
        )
    } else {
        (
            "rojo",
            "Avance bajo declarado. Revisa primero las brechas de prioridad alta.",
        )
    }
}

#[derive(Debug, Clone)]
pub struct SelfAssessmentScoreResult {
    pub total_score: u8,
    pub traffic_light: String,
    pub risk_label: String,
    pub clause_scores: Vec<SelfAssessmentClauseScore>,
    pub gaps: Vec<SelfAssessmentGap>,
    pub normalized_answers: HashMap<String, String>,
}

/// Deterministically validates and scores all 15 answers (`q01`..`q15`).
pub fn score_self_assessment(
    answers: &HashMap<String, String>,
) -> Result<SelfAssessmentScoreResult, String> {
    let mut normalized_answers = HashMap::with_capacity(SELF_ASSESSMENT_QUESTIONS.len());
    let mut clause_earned: HashMap<u8, u8> = HashMap::new();
    let mut clause_max: HashMap<u8, u8> = HashMap::new();
    let mut raw_gaps: Vec<(u8, SelfAssessmentGap)> = Vec::new();
    let mut total_score: u8 = 0;

    for q in &SELF_ASSESSMENT_QUESTIONS {
        let raw_val = answers
            .get(q.id)
            .ok_or_else(|| format!("Falta responder la pregunta {}", q.id))?;
        let parsed = AnswerValue::parse(raw_val).ok_or_else(|| {
            format!(
                "Respuesta inválida para {} (debe ser 'si', 'parcial' o 'no')",
                q.id
            )
        })?;

        normalized_answers.insert(q.id.to_owned(), parsed.as_str().to_owned());

        let pts = parsed.points(q.weight);
        total_score = total_score.saturating_add(pts);
        *clause_earned.entry(q.clause).or_insert(0) += pts;
        *clause_max.entry(q.clause).or_insert(0) += q.weight;

        match parsed {
            AnswerValue::No => {
                raw_gaps.push((
                    q.weight,
                    SelfAssessmentGap {
                        question_id: q.id.to_owned(),
                        clause: q.clause,
                        severity: "high".to_owned(),
                        answer: "no".to_owned(),
                        recommendation: q.recommendation.to_owned(),
                    },
                ));
            }
            AnswerValue::Parcial => {
                raw_gaps.push((
                    q.weight,
                    SelfAssessmentGap {
                        question_id: q.id.to_owned(),
                        clause: q.clause,
                        severity: "medium".to_owned(),
                        answer: "parcial".to_owned(),
                        recommendation: q.recommendation.to_owned(),
                    },
                ));
            }
            AnswerValue::Si => {}
        }
    }

    let mut clause_scores = Vec::with_capacity(CLAUSES.len());
    for c in &CLAUSES {
        let score = clause_earned.get(&c.number).copied().unwrap_or(0);
        let max_score = clause_max.get(&c.number).copied().unwrap_or(0);
        let pct = if max_score > 0 {
            u8::try_from((u32::from(score) * 100) / u32::from(max_score)).unwrap_or(100)
        } else {
            100
        };
        let (status, _) = traffic_light_and_label(pct);
        clause_scores.push(SelfAssessmentClauseScore {
            clause: c.number,
            title: c.title.to_owned(),
            score,
            max_score,
            pct,
            status: status.to_owned(),
        });
    }

    // Sort gaps: `high` severity first, then question weight descending, then question_id ascending.
    raw_gaps.sort_by(|a, b| {
        let sev_rank = |s: &str| if s == "high" { 0u8 } else { 1u8 };
        sev_rank(&a.1.severity)
            .cmp(&sev_rank(&b.1.severity))
            .then_with(|| b.0.cmp(&a.0))
            .then_with(|| a.1.question_id.cmp(&b.1.question_id))
    });
    let gaps = raw_gaps.into_iter().map(|(_, g)| g).collect();

    let (tl, label) = traffic_light_and_label(total_score);

    Ok(SelfAssessmentScoreResult {
        total_score,
        traffic_light: tl.to_owned(),
        risk_label: label.to_owned(),
        clause_scores,
        gaps,
        normalized_answers,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answers_all(val: &str) -> HashMap<String, String> {
        SELF_ASSESSMENT_QUESTIONS
            .iter()
            .map(|q| (q.id.to_owned(), val.to_owned()))
            .collect()
    }

    #[test]
    fn self_reported_answers_do_not_predict_certification() {
        for score in [0, 59, 60, 84, 85, 100] {
            let (light, label) = traffic_light_and_label(score);
            assert_eq!(
                light,
                match score {
                    0..=59 => "rojo",
                    60..=84 => "amarillo",
                    _ => "verde",
                }
            );
            assert!(label.contains("declarad"), "{label}");
        }
    }

    #[test]
    fn catalog_has_15_questions_summing_to_100() {
        let cat = question_catalog();
        assert_eq!(cat.questions.len(), 15);
        assert_eq!(cat.total_weight, 100);
        let sum: u8 = cat.questions.iter().map(|q| q.weight).sum();
        assert_eq!(sum, 100);
    }

    #[test]
    fn all_si_scores_100_verde_with_zero_gaps() {
        let res = score_self_assessment(&answers_all("si")).unwrap();
        assert_eq!(res.total_score, 100);
        assert_eq!(res.traffic_light, "verde");
        assert_eq!(res.clause_scores.len(), 7);
        assert!(res.gaps.is_empty());
    }

    #[test]
    fn all_no_scores_0_rojo_with_15_high_gaps_sorted_by_weight_desc() {
        let res = score_self_assessment(&answers_all("no")).unwrap();
        assert_eq!(res.total_score, 0);
        assert_eq!(res.traffic_light, "rojo");
        assert_eq!(res.gaps.len(), 15);
        assert_eq!(res.gaps[0].question_id, "q10");
        assert_eq!(res.gaps[1].question_id, "q11");
        assert!(res.gaps.iter().all(|g| g.severity == "high"));
    }

    #[test]
    fn mixed_answers_score_deterministically_and_sort_high_before_medium() {
        let mut ans = answers_all("si");
        ans.insert("q02".to_owned(), "parcial".to_owned()); // 5 -> 2 (lost 3)
        ans.insert("q07".to_owned(), "no".to_owned()); // 8 -> 0 (lost 8)
        ans.insert("q10".to_owned(), "parcial".to_owned()); // 10 -> 5 (lost 5)
        ans.insert("q13".to_owned(), "no".to_owned()); // 8 -> 0 (lost 8)
        let res = score_self_assessment(&ans).unwrap();
        // 100 - 3 - 8 - 5 - 8 = 76
        assert_eq!(res.total_score, 76);
        assert_eq!(res.traffic_light, "amarillo");
        assert_eq!(res.gaps.len(), 4);
        assert_eq!(res.gaps[0].severity, "high");
        assert_eq!(res.gaps[1].severity, "high");
        assert_eq!(res.gaps[2].severity, "medium");
        assert_eq!(res.gaps[2].question_id, "q10");
        assert_eq!(res.gaps[3].severity, "medium");
        assert_eq!(res.gaps[3].question_id, "q02");
    }

    #[test]
    fn missing_or_invalid_answer_returns_validation_error() {
        let mut ans = answers_all("si");
        ans.remove("q15");
        assert!(score_self_assessment(&ans).is_err());

        let mut bad = answers_all("si");
        bad.insert("q01".to_owned(), "quizas".to_owned());
        assert!(score_self_assessment(&bad).is_err());
    }
}
