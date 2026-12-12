//! Pure domain generators for starter SGC documents, default KPIs, internal audit
//! checklists, and deterministic diploma verification codes.

use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::entities::InternalAuditFinding;

#[derive(Debug, Clone)]
pub struct StarterDocument {
    pub code: &'static str,
    pub title: &'static str,
    pub clause: i16,
    pub content_md: String,
}

#[derive(Debug, Clone)]
pub struct DefaultObjective {
    pub metric_key: &'static str,
    pub name: &'static str,
    pub target_value: f64,
    pub unit: &'static str,
    pub operator: &'static str,
    pub year: i16,
}

/// Generates the 7 modality-smart starter SGC documents for NCh 2728:2015 onboarding.
pub fn generate_starter_sgc_documents(
    legal_name: &str,
    modalities: &[String],
    uses_franquicia_tributaria: bool,
) -> Vec<StarterDocument> {
    let has_presencial = modalities.iter().any(|m| m == "presencial");
    let has_sincronico = modalities.iter().any(|m| m == "sincronico");
    let has_elearning = modalities.iter().any(|m| m == "elearning");
    let mods_label = if modalities.is_empty() {
        "presencial".to_owned()
    } else {
        modalities.join(", ")
    };

    let mut risks = Vec::new();
    if has_presencial {
        risks.push("- **Presencial:** Disponibilidad de sala, seguridad e higiene, y control de asistencia firmada.");
    }
    if has_sincronico {
        risks.push("- **Sincrónico:** Caída de conectividad o plataforma de videoconferencia y registro de conexión.");
    }
    if has_elearning {
        risks.push("- **E-Learning:** Disponibilidad de plataforma LMS, soporte oportuno y trazabilidad de avance.");
    }
    if uses_franquicia_tributaria {
        risks.push("- **SENCE / Franquicia Tributaria:** Rechazo de liquidación por asistencia LCE/SIRA incompleta o Código SENCE vencido.");
    }
    if risks.is_empty() {
        risks.push(
            "- **Operación general:** Incumplimiento de programa o carpeta de curso incompleta.",
        );
    }
    let risks_md = risks.join("\n");

    let sence_note = if uses_franquicia_tributaria {
        "Incluye cumplimiento de normativa SENCE, Franquicia Tributaria y coordinación con OTICs."
    } else {
        "Aplica a cursos particulares y convenios con empresas mandantes."
    };

    vec![
        StarterDocument {
            code: "POL-01",
            title: "Política de Calidad",
            clause: 5,
            content_md: format!(
                "# Política de Calidad — {legal_name}\n\n\
                 En **{legal_name}** nos comprometemos a diseñar y ejecutar servicios de capacitación \
                 en modalidad(es) **{mods_label}** que satisfagan los requisitos de nuestros clientes, \
                 participantes y la norma **NCh 2728:2015**.\n\n\
                 {sence_note}\n\n\
                 Nos comprometemos con la mejora continua del Sistema de Gestión de Calidad (SGC), \
                 la competencia permanente de nuestros relatores y el cumplimiento oportuno de los \
                 objetivos de calidad."
            ),
        },
        StarterDocument {
            code: "MTZ-01",
            title: "Matriz de Riesgos y Oportunidades",
            clause: 6,
            content_md: format!(
                "# Matriz de Riesgos y Oportunidades — {legal_name}\n\n\
                 ## Riesgos identificados según operación\n\
                 {risks_md}\n\n\
                 ## Oportunidades\n\
                 - Automatización de encuestas QR/WhatsApp y emisión de diplomas verificables.\n\
                 - Seguimiento continuo de indicadores de calidad y preparación permanente de auditoría."
            ),
        },
        StarterDocument {
            code: "PRO-01",
            title: "Procedimiento de Control de Documentos y Registros",
            clause: 7,
            content_md: format!(
                "# PRO-01: Control de Documentos y Registros ({legal_name})\n\n\
                 Todo documento del SGC se registra en la **Lista Maestra** con código único, \
                 cláusula NCh 2728:2015, versión y estado (`borrador`, `vigente`, `obsoleto`).\n\
                 Al aprobar una nueva versión, la versión vigente anterior pasa automáticamente a \
                 `obsoleto`, conservando trazabilidad cronológica inmutable."
            ),
        },
        StarterDocument {
            code: "PRO-02",
            title: "Procedimiento de Selección y Evaluación de Relatores y Proveedores Críticos",
            clause: 7,
            content_md: format!(
                "# PRO-02: Relatores y Proveedores Críticos ({legal_name})\n\n\
                 ## Relatores\n\
                 Un relator está **Habilitado** cuando cuenta con CV, títulos/certificaciones, \
                 contrato vigente y evaluación anual de desempeño dentro de los últimos 365 días.\n\n\
                 ## Proveedores Críticos\n\
                 Se seleccionan bajo criterios definidos y se reevalúan anualmente."
            ),
        },
        StarterDocument {
            code: "PRO-03",
            title: "Procedimiento de Diseño y Ejecución de Cursos",
            clause: 8,
            content_md: format!(
                "# PRO-03: Diseño y Ejecución de Cursos ({legal_name})\n\n\
                 Aplica a modalidades: **{mods_label}**. {sence_note}\n\n\
                 Cada ejecución mantiene una **Carpeta del Curso** con 6 hitos verificables: \
                 programa vinculado, relator habilitado, respaldo de asistencia (LCE/SIRA o lista \
                 firmada), evaluaciones/notas, encuestas de satisfacción y diplomas emitidos."
            ),
        },
        StarterDocument {
            code: "PRO-04",
            title: "Procedimiento de Medición de Satisfacción y Auditoría Interna",
            clause: 9,
            content_md: format!(
                "# PRO-04: Satisfacción y Auditoría Interna ({legal_name})\n\n\
                 - Al cierre de cada curso se aplica encuesta de satisfacción a participantes y \
                 empresa mandante.\n\
                 - Cualquier curso con satisfacción inferior al 75% activa revisión y eventual \
                 No Conformidad.\n\
                 - Se ejecuta al menos una Auditoría Interna anual cubriendo Cláusulas 4 a 10."
            ),
        },
        StarterDocument {
            code: "PRO-05",
            title: "Procedimiento de No Conformidades, Reclamos y Acciones Correctivas",
            clause: 10,
            content_md: format!(
                "# PRO-05: No Conformidades, Reclamos y CAPA ({legal_name})\n\n\
                 Los reclamos ingresados por el Buzón de Reclamos y las desviaciones detectadas \
                 siguen el ciclo de 4 pasos: Hallazgo (`open`), Análisis de Causa Raíz (5 Porqués) \
                 y Plan de Acción (`in_progress`), Espera de Verificación de Eficacia entre 30 y 60 \
                 días (`pending_efficacy`), y Cierre con evidencia de eficacia (`closed`)."
            ),
        },
    ]
}

/// Returns the 5 canonical Chilean OTEC quality objectives for a given cycle year.
pub fn default_quality_objectives(year: i16) -> Vec<DefaultObjective> {
    vec![
        DefaultObjective {
            metric_key: "participant_satisfaction",
            name: "Satisfacción de participantes",
            target_value: 85.0,
            unit: "%",
            operator: "gte",
            year,
        },
        DefaultObjective {
            metric_key: "client_satisfaction",
            name: "Satisfacción de empresa mandante",
            target_value: 85.0,
            unit: "%",
            operator: "gte",
            year,
        },
        DefaultObjective {
            metric_key: "folder_completeness",
            name: "Carpetas de curso cerradas completas",
            target_value: 100.0,
            unit: "%",
            operator: "gte",
            year,
        },
        DefaultObjective {
            metric_key: "complaint_sla",
            name: "Reclamos resueltos dentro de SLA",
            target_value: 95.0,
            unit: "%",
            operator: "gte",
            year,
        },
        DefaultObjective {
            metric_key: "relator_avg_score",
            name: "Evaluación promedio de relatores",
            target_value: 85.0,
            unit: "%",
            operator: "gte",
            year,
        },
    ]
}

/// Pre-loaded NCh 2728:2015 clause-by-clause checklist for Internal Audits.
pub fn default_internal_audit_findings() -> Vec<InternalAuditFinding> {
    let items: &[(&str, i16, &str)] = &[
        (
            "4.1",
            4,
            "Contexto de la organización, alcance del SGC y partes interesadas definidas",
        ),
        (
            "5.2",
            5,
            "Política de Calidad vigente, aprobada y comunicada por la dirección",
        ),
        (
            "6.1",
            6,
            "Matriz de Riesgos y Oportunidades actualizada acorde a modalidades",
        ),
        (
            "6.2",
            6,
            "Objetivos e Indicadores de Calidad medibles y con seguimiento",
        ),
        (
            "7.2",
            7,
            "Carpetas de relatores completas (CV, títulos, contrato) y evaluaciones vigentes",
        ),
        (
            "7.4",
            7,
            "Proveedores críticos registrados y evaluados anualmente",
        ),
        (
            "7.5",
            7,
            "Lista Maestra de Documentos y Registros controlada y sin obsoletos en uso",
        ),
        (
            "8.1",
            8,
            "Carpetas del Curso completas (programa, relator, asistencia, notas, encuestas, diplomas)",
        ),
        (
            "9.1",
            9,
            "Medición de satisfacción de participantes y empresas mandantes analizada",
        ),
        (
            "9.2",
            9,
            "Programa e informe de Auditoría Interna ejecutados con imparcialidad",
        ),
        (
            "9.3",
            9,
            "Revisión por la Dirección realizada con entradas, decisiones y acta aprobada",
        ),
        (
            "10.2",
            10,
            "Reclamos, No Conformidades y Acciones Correctivas con análisis de causa raíz y verificación de eficacia",
        ),
    ];

    items
        .iter()
        .map(|(id, clause, req)| InternalAuditFinding {
            id: (*id).to_owned(),
            clause: *clause,
            requirement: (*req).to_owned(),
            status: "conforme".to_owned(),
            notes: String::new(),
            evidence_ref: None,
            promoted_capa_id: None,
        })
        .collect()
}

const ALPHANUM: &[u8] = b"23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/// Deterministic human-readable diploma verification code: `OTEC-{YEAR}-{8_UPPER_ALNUM}`.
pub fn generate_diploma_code(year: i32, organization_id: Uuid, participant_id: Uuid) -> String {
    let mut hasher = Sha256::new();
    hasher.update(year.to_be_bytes());
    hasher.update(organization_id.as_bytes());
    hasher.update(participant_id.as_bytes());
    let digest = hasher.finalize();
    let suffix: String = digest[..8]
        .iter()
        .map(|b| ALPHANUM[usize::from(*b) % ALPHANUM.len()] as char)
        .collect();
    format!("OTEC-{year}-{suffix}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_seven_starter_docs_with_modality_tailoring() {
        let docs = generate_starter_sgc_documents(
            "Capacitación Chile SpA",
            &["presencial".into(), "elearning".into()],
            true,
        );
        assert_eq!(docs.len(), 7);
        assert_eq!(docs[0].code, "POL-01");
        assert!(docs[1].content_md.contains("E-Learning"));
        assert!(docs[1].content_md.contains("SENCE"));
    }

    #[test]
    fn generates_five_default_objectives() {
        let objs = default_quality_objectives(2026);
        assert_eq!(objs.len(), 5);
        assert_eq!(objs[0].metric_key, "participant_satisfaction");
        assert_eq!(objs[2].target_value, 100.0);
    }

    #[test]
    fn diploma_code_is_deterministic_and_formatted() {
        let org = Uuid::nil();
        let part = Uuid::from_u128(42);
        let code1 = generate_diploma_code(2026, org, part);
        let code2 = generate_diploma_code(2026, org, part);
        assert_eq!(code1, code2);
        assert!(code1.starts_with("OTEC-2026-"));
        assert_eq!(code1.len(), 18);
    }
}
