//! NCh 2728:2015 canonical structure, Clause 8 checklist and readiness scoring.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Modality {
    Presencial,
    Sincronico,
    Elearning,
}

impl Modality {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Presencial => "presencial",
            Self::Sincronico => "sincronico",
            Self::Elearning => "elearning",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "presencial" => Some(Self::Presencial),
            "sincronico" => Some(Self::Sincronico),
            "elearning" => Some(Self::Elearning),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Clause {
    pub number: u8,
    pub title: &'static str,
    pub summary: &'static str,
}

/// Canonical NCh 2728:2015 Clauses 4–10.
#[rustfmt::skip]
pub const CLAUSES: [Clause; 7] = [
    Clause { number: 4, title: "Contexto de la organización", summary: "Alcance del SGC, partes interesadas y procesos." },
    Clause { number: 5, title: "Liderazgo", summary: "Política de calidad, roles y responsabilidades de la dirección." },
    Clause { number: 6, title: "Planificación", summary: "Riesgos, objetivos e indicadores de calidad." },
    Clause { number: 7, title: "Apoyo", summary: "Relatores, proveedores críticos, competencias e información documentada." },
    Clause { number: 8, title: "Operación", summary: "Diseño y ejecución de cursos; Carpeta del Curso." },
    Clause { number: 9, title: "Evaluación del desempeño", summary: "Encuestas, auditoría interna y revisión por la dirección." },
    Clause { number: 10, title: "Mejora", summary: "No conformidades, acciones correctivas y verificación de eficacia." },
];

pub fn clause(number: u8) -> Option<&'static Clause> {
    CLAUSES.iter().find(|c| c.number == number)
}

/// Reference such as `8` used in GSI keys, validated against the canonical map.
pub fn is_valid_clause_ref(number: u8) -> bool {
    clause(number).is_some()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
pub struct ChecklistItem {
    pub code: &'static str,
    pub label: &'static str,
    /// Weight in the readiness score (sum over the checklist = 100).
    pub weight: u8,
    /// Whether the item applies to the given modality.
    pub modalities: &'static [Modality],
}

const ALL: &[Modality] = &[
    Modality::Presencial,
    Modality::Sincronico,
    Modality::Elearning,
];
const LIVE: &[Modality] = &[Modality::Presencial, Modality::Sincronico];

/// Clause 8 checklist for a *Carpeta del Curso*.
#[rustfmt::skip]
pub const CLAUSE_8_CHECKLIST: [ChecklistItem; 8] = [
    ChecklistItem { code: "8.programa", label: "Programa del curso aprobado", weight: 15, modalities: ALL },
    ChecklistItem { code: "8.relator", label: "Relator aprobado y vigente", weight: 15, modalities: ALL },
    ChecklistItem { code: "8.participantes", label: "Nómina de participantes", weight: 10, modalities: ALL },
    ChecklistItem { code: "8.asistencia", label: "Registro de asistencia firmado", weight: 20, modalities: LIVE },
    ChecklistItem { code: "8.conexion", label: "Registro de conexión / avance en plataforma", weight: 20, modalities: &[Modality::Sincronico, Modality::Elearning] },
    ChecklistItem { code: "8.evaluacion", label: "Evaluaciones de aprendizaje", weight: 15, modalities: ALL },
    ChecklistItem { code: "8.encuesta", label: "Encuesta de satisfacción aplicada", weight: 15, modalities: ALL },
    ChecklistItem { code: "8.diploma", label: "Diplomas / certificados emitidos", weight: 10, modalities: ALL },
];

/// Items applicable to a modality.
pub fn checklist_for(modality: Modality) -> Vec<&'static ChecklistItem> {
    CLAUSE_8_CHECKLIST
        .iter()
        .filter(|i| i.modalities.contains(&modality))
        .collect()
}

/// Deterministic readiness score 0–100 for one course run: weighted share of
/// completed applicable items, rounded down. Unknown codes are ignored.
pub fn course_readiness_score(modality: Modality, completed: &[&str]) -> u8 {
    let applicable = checklist_for(modality);
    let total: u32 = applicable.iter().map(|i| u32::from(i.weight)).sum();
    if total == 0 {
        return 0;
    }
    let done: u32 = applicable
        .iter()
        .filter(|i| completed.contains(&i.code))
        .map(|i| u32::from(i.weight))
        .sum();
    u8::try_from(done * 100 / total).unwrap_or(100)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClauseReadiness {
    pub clause: u8,
    pub score: u8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReadinessScore {
    pub overall: u8,
    pub by_clause: Vec<ClauseReadiness>,
}

/// Overall = floor of mean over Clauses 4–10; missing clauses count as 0.
pub fn readiness_from_clauses(scores: &[ClauseReadiness]) -> ReadinessScore {
    let by_clause: Vec<ClauseReadiness> = CLAUSES
        .iter()
        .map(|c| ClauseReadiness {
            clause: c.number,
            score: scores
                .iter()
                .find(|s| s.clause == c.number)
                .map_or(0, |s| s.score.min(100)),
        })
        .collect();
    let sum: u32 = by_clause.iter().map(|c| u32::from(c.score)).sum();
    let overall = u8::try_from(sum / by_clause.len() as u32).unwrap_or(100);
    ReadinessScore { overall, by_clause }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clauses_cover_4_to_10() {
        let nums: Vec<u8> = CLAUSES.iter().map(|c| c.number).collect();
        assert_eq!(nums, vec![4, 5, 6, 7, 8, 9, 10]);
        assert!(is_valid_clause_ref(8));
        assert!(!is_valid_clause_ref(3));
    }

    #[test]
    fn checklist_weights_per_modality_are_sane() {
        for m in [
            Modality::Presencial,
            Modality::Sincronico,
            Modality::Elearning,
        ] {
            let total: u32 = checklist_for(m).iter().map(|i| u32::from(i.weight)).sum();
            assert!(total > 0);
        }
        assert!(checklist_for(Modality::Presencial)
            .iter()
            .any(|i| i.code == "8.asistencia"));
        assert!(!checklist_for(Modality::Elearning)
            .iter()
            .any(|i| i.code == "8.asistencia"));
    }

    #[test]
    fn score_is_deterministic() {
        assert_eq!(course_readiness_score(Modality::Presencial, &[]), 0);
        let all: Vec<&str> = checklist_for(Modality::Presencial)
            .iter()
            .map(|i| i.code)
            .collect();
        assert_eq!(course_readiness_score(Modality::Presencial, &all), 100);
        assert_eq!(
            course_readiness_score(Modality::Presencial, &["8.programa", "nope"]),
            course_readiness_score(Modality::Presencial, &["8.programa"])
        );
    }

    #[test]
    fn overall_readiness_averages_clauses() {
        let r = readiness_from_clauses(&[ClauseReadiness {
            clause: 8,
            score: 70,
        }]);
        assert_eq!(r.overall, 10);
        assert_eq!(r.by_clause.len(), 7);
    }

    #[test]
    fn modality_roundtrip() {
        assert_eq!(
            Modality::parse(Modality::Elearning.as_str()),
            Some(Modality::Elearning)
        );
        assert_eq!(Modality::parse("x"), None);
    }
}
