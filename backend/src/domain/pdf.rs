//! Pure-Rust deterministic PDF 1.4 generator for the NCh 2728:2015 Self-Assessment Gap Report.
//! Runs without external binaries or browser dependencies (<5 ms on ARM64 Lambda).

use std::fmt::Write as _;

use chrono::{DateTime, Utc};

use super::entities::{
    OrganizationProfile, ReadinessReport, SelfAssessmentClauseScore, SelfAssessmentGap,
};

pub struct SelfAssessmentPdfData<'a> {
    pub otec_name: &'a str,
    pub rut_formatted: &'a str,
    pub contact_name: &'a str,
    pub email: &'a str,
    pub modalities: &'a [String],
    pub total_score: u8,
    pub traffic_light: &'a str,
    pub risk_label: &'a str,
    pub clause_scores: &'a [SelfAssessmentClauseScore],
    pub gaps: &'a [SelfAssessmentGap],
    pub generated_at: DateTime<Utc>,
}

/// Converts a UTF-8 string into a PDF literal string encoded in WinAnsiEncoding (CP1252)
/// with `(`, `)`, `\` and high-bit bytes escaped safely.
fn pdf_escape_winansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    for ch in input.chars() {
        match ch {
            '(' => out.push_str("\\("),
            ')' => out.push_str("\\)"),
            '\\' => out.push_str("\\\\"),
            '\r' | '\n' | '\t' => out.push(' '),
            ' '..='~' => out.push(ch),
            '—' => out.push_str("\\227"),
            '–' => out.push_str("\\226"),
            '•' => out.push_str("\\225"),
            '≥' => out.push_str(">="),
            '≤' => out.push_str("<="),
            '→' => out.push_str("->"),
            other => {
                let code = u32::from(other);
                if (0xA0..=0xFF).contains(&code) {
                    let _ = write!(out, "\\{:03o}", code);
                } else {
                    out.push('?');
                }
            }
        }
    }
    out
}

/// Word-wraps text deterministically at `max_chars` characters per line.
fn wrap_text(text: &str, max_chars: usize) -> Vec<String> {
    let max_len = max_chars.max(10);
    let mut lines = Vec::new();
    let mut current = String::new();
    let mut current_len = 0usize;

    for word in text.split_whitespace() {
        let wlen = word.chars().count();
        if current_len == 0 {
            current.push_str(word);
            current_len = wlen;
        } else if current_len + 1 + wlen <= max_len {
            current.push(' ');
            current.push_str(word);
            current_len += 1 + wlen;
        } else {
            lines.push(current);
            current = word.to_owned();
            current_len = wlen;
        }
    }
    if !current.is_empty() {
        lines.push(current);
    }
    if lines.is_empty() {
        lines.push(String::new());
    }
    lines
}

fn format_modality_label(m: &str) -> &'static str {
    match m {
        "presencial" => "Presencial",
        "sincronico" => "Sincrónico / Zoom",
        "elearning" => "E-learning",
        _ => "Otra",
    }
}

fn traffic_light_rgb(tl: &str) -> (&'static str, &'static str) {
    match tl {
        "verde" => ("0.06 0.56 0.36", "VERDE"),
        "amarillo" => ("0.85 0.52 0.04", "AMARILLO"),
        _ => ("0.82 0.18 0.18", "ROJO"),
    }
}

struct PageBuilder {
    pages: Vec<String>,
    current: String,
    y: i32,
}

impl PageBuilder {
    fn new() -> Self {
        Self {
            pages: Vec::new(),
            current: String::with_capacity(4096),
            y: 790,
        }
    }

    fn ensure_space(&mut self, needed: i32) {
        if self.y - needed < 64 {
            self.new_page();
        }
    }

    fn new_page(&mut self) {
        if !self.current.is_empty() {
            let finished = std::mem::replace(&mut self.current, String::with_capacity(4096));
            self.pages.push(finished);
        }
        self.y = 790;
        self.draw_text(
            48,
            815,
            "F1",
            8,
            "0.314 0.392 0.416",
            "Folio OTEC - Informe de Autodiagnóstico NCh 2728:2015",
        );
        self.draw_line(48, 808, 547, 808, "0.859 0.878 0.859");
    }

    fn draw_rect(&mut self, x: i32, y: i32, w: i32, h: i32, rgb: &str) {
        let _ = writeln!(self.current, "{rgb} rg {x} {y} {w} {h} re f");
    }

    fn draw_line(&mut self, x1: i32, y1: i32, x2: i32, y2: i32, rgb: &str) {
        let _ = writeln!(self.current, "{rgb} RG 0.75 w {x1} {y1} m {x2} {y2} l S");
    }

    fn draw_text(&mut self, x: i32, y: i32, font: &str, size: i32, rgb: &str, text: &str) {
        let escaped = pdf_escape_winansi(text);
        let _ = writeln!(
            self.current,
            "BT {rgb} rg /{font} {size} Tf 1 0 0 1 {x} {y} Tm ({escaped}) Tj ET"
        );
    }

    fn finish(mut self) -> Vec<String> {
        if !self.current.is_empty() || self.pages.is_empty() {
            self.pages.push(self.current);
        }
        self.pages
    }
}

/// Renders a deterministic, standards-compliant `%PDF-1.4` gap-report document.
pub fn render_self_assessment_pdf(data: &SelfAssessmentPdfData<'_>) -> Vec<u8> {
    let mut pb = PageBuilder::new();

    // Header banner (Tinta #102F38 + Cobre #AE4C29 accent strip)
    pb.draw_rect(0, 760, 595, 82, "0.063 0.184 0.220");
    pb.draw_rect(0, 838, 595, 4, "0.682 0.298 0.161");
    pb.draw_text(
        48,
        808,
        "F2",
        16,
        "0.969 0.957 0.925",
        "Folio OTEC - Informe de Autodiagnóstico NCh 2728:2015",
    );
    let date_str = data.generated_at.format("%d/%m/%Y %H:%M UTC").to_string();
    pb.draw_text(
        48,
        784,
        "F1",
        10,
        "0.80 0.85 0.92",
        &format!(
            "Basado en tus respuestas. Este informe no certifica cumplimiento.  |  {date_str}"
        ),
    );

    pb.y = 735;

    // OTEC Details section
    pb.draw_text(48, pb.y, "F2", 11, "0.06 0.09 0.16", "Datos del OTEC");
    pb.y -= 16;
    let modalities_display = if data.modalities.is_empty() {
        "No especificadas".to_owned()
    } else {
        data.modalities
            .iter()
            .map(|m| format_modality_label(m))
            .collect::<Vec<_>>()
            .join(", ")
    };
    let meta_lines = [
        format!("OTEC: {}   |   RUT: {}", data.otec_name, data.rut_formatted),
        format!(
            "Contacto: {}   |   Email: {}",
            data.contact_name, data.email
        ),
        format!("Modalidades declaradas: {modalities_display}"),
    ];
    for line in &meta_lines {
        for wrapped in wrap_text(line, 90) {
            pb.draw_text(48, pb.y, "F1", 10, "0.20 0.25 0.33", &wrapped);
            pb.y -= 14;
        }
    }

    pb.y -= 8;

    // Overall Semáforo box
    let (badge_rgb, badge_text) = traffic_light_rgb(data.traffic_light);
    pb.draw_rect(48, pb.y - 54, 499, 60, "0.96 0.97 0.99");
    pb.draw_rect(48, pb.y - 54, 8, 60, badge_rgb);
    pb.draw_text(
        68,
        pb.y - 16,
        "F2",
        14,
        "0.06 0.09 0.16",
        &format!(
            "Puntaje Global: {} / 100   —   Semáforo NCh 2728: {badge_text}",
            data.total_score
        ),
    );
    pb.draw_text(68, pb.y - 36, "F1", 10, badge_rgb, data.risk_label);
    pb.y -= 76;

    // Clause-by-clause table (Clauses 4–10)
    pb.draw_text(
        48,
        pb.y,
        "F2",
        12,
        "0.06 0.09 0.16",
        "Desglose por Cláusula NCh 2728:2015 (Cláusulas 4 a 10)",
    );
    pb.y -= 16;

    // Table header
    pb.draw_rect(48, pb.y - 14, 499, 18, "0.91 0.94 0.97");
    pb.draw_text(54, pb.y - 10, "F2", 9, "0.06 0.09 0.16", "Cláusula");
    pb.draw_text(355, pb.y - 10, "F2", 9, "0.06 0.09 0.16", "Puntaje");
    pb.draw_text(425, pb.y - 10, "F2", 9, "0.06 0.09 0.16", "Declarado");
    pb.draw_text(500, pb.y - 10, "F2", 9, "0.06 0.09 0.16", "Estado");
    pb.y -= 24;

    for cs in data.clause_scores {
        pb.ensure_space(20);
        let (st_rgb, st_label) = traffic_light_rgb(&cs.status);
        pb.draw_text(
            54,
            pb.y,
            "F1",
            9,
            "0.12 0.16 0.23",
            &format!("Cl. {} — {}", cs.clause, cs.title),
        );
        pb.draw_text(
            355,
            pb.y,
            "F1",
            9,
            "0.12 0.16 0.23",
            &format!("{} / {}", cs.score, cs.max_score),
        );
        pb.draw_text(
            425,
            pb.y,
            "F2",
            9,
            "0.12 0.16 0.23",
            &format!("{}%", cs.pct),
        );
        pb.draw_text(500, pb.y, "F2", 9, st_rgb, st_label);
        pb.draw_line(48, pb.y - 5, 547, pb.y - 5, "0.90 0.92 0.95");
        pb.y -= 18;
    }

    pb.y -= 10;

    // Prioritized Gaps Section
    pb.ensure_space(40);
    pb.draw_text(
        48,
        pb.y,
        "F2",
        12,
        "0.06 0.09 0.16",
        &format!("Brechas Prioritarias Detectadas ({})", data.gaps.len()),
    );
    pb.y -= 18;

    if data.gaps.is_empty() {
        pb.draw_text(
            48,
            pb.y,
            "F1",
            10,
            "0.06 0.56 0.36",
            "¡Excelente! Tu OTEC no presenta brechas críticas en este autodiagnóstico.",
        );
        pb.y -= 20;
    } else {
        for (idx, gap) in data.gaps.iter().enumerate() {
            let sev_label = if gap.severity == "high" {
                "Alta"
            } else {
                "Media"
            };
            let sev_rgb = if gap.severity == "high" {
                "0.82 0.18 0.18"
            } else {
                "0.85 0.52 0.04"
            };
            let rec_lines = wrap_text(&gap.recommendation, 84);
            let block_height = 16 + (rec_lines.len() as i32 * 13) + 8;
            pb.ensure_space(block_height);

            pb.draw_text(
                48,
                pb.y,
                "F2",
                9,
                sev_rgb,
                &format!(
                    "{}. [Severidad {sev_label} | Cláusula {} | {}]",
                    idx + 1,
                    gap.clause,
                    gap.question_id.to_uppercase()
                ),
            );
            pb.y -= 13;
            for rl in &rec_lines {
                pb.draw_text(60, pb.y, "F1", 9, "0.18 0.23 0.30", rl);
                pb.y -= 13;
            }
            pb.y -= 5;
        }
    }

    // Call-to-action footer box
    pb.ensure_space(56);
    pb.y -= 6;
    pb.draw_rect(48, pb.y - 42, 499, 46, "0.063 0.184 0.220");
    pb.draw_text(
        62,
        pb.y - 16,
        "F2",
        10,
        "0.969 0.957 0.925",
        "Folio OTEC - Prueba Gratis 14 días (hasta 2 cursos completos)",
    );
    pb.draw_text(
        62,
        pb.y - 32,
        "F1",
        9,
        "0.80 0.85 0.92",
        "Encuentra qué falta en cada Carpeta del Curso y revisa los respaldos antes de tu Auditoría de Seguimiento.",
    );

    let page_streams = pb.finish();
    assemble_pdf(&page_streams)
}

pub struct AuditSummaryCounts {
    pub sgc_documents: usize,
    pub course_runs: usize,
    pub relators: usize,
    pub suppliers: usize,
    pub non_conformities: usize,
    pub internal_audits: usize,
    pub management_reviews: usize,
    pub audit_events: usize,
}

/// Renders a deterministic `%PDF-1.4` executive NCh 2728:2015 readiness summary
/// bundled inside the 1-click annual Audit Evidence ZIP (`GET /api/v1/audit/export`).
pub fn render_audit_export_summary_pdf(
    org: &OrganizationProfile,
    report: &ReadinessReport,
    counts: &AuditSummaryCounts,
) -> Vec<u8> {
    let mut pb = PageBuilder::new();

    pb.draw_rect(0, 760, 595, 82, "0.063 0.184 0.220");
    pb.draw_rect(0, 838, 595, 4, "0.682 0.298 0.161");
    pb.draw_text(
        48,
        808,
        "F2",
        15,
        "0.969 0.957 0.925",
        &format!(
            "Folio OTEC - Resumen Ejecutivo Evidencias NCh 2728:2015 ({})",
            report.year
        ),
    );
    let ts_str = report.computed_at.format("%d/%m/%Y %H:%M UTC").to_string();
    pb.draw_text(
        48,
        784,
        "F1",
        10,
        "0.80 0.85 0.92",
        &format!("Archivo Anual de Auditoría (Cláusulas 4–10)  |  Generado: {ts_str}"),
    );

    pb.y = 735;
    pb.draw_text(
        48,
        pb.y,
        "F2",
        11,
        "0.06 0.09 0.16",
        "Identificación del OTEC",
    );
    pb.y -= 16;
    let org_lines = [
        format!("Razón Social: {}   |   RUT: {}", org.legal_name, org.rut),
        format!(
            "Organismo Certificador: {}   |   Próxima Auditoría: {}",
            org.certifying_body.as_deref().unwrap_or("No registrado"),
            org.next_audit_date
                .map(|d| d.to_string())
                .unwrap_or_else(|| "Sin fecha".to_owned())
        ),
    ];
    for line in &org_lines {
        for wrapped in wrap_text(line, 90) {
            pb.draw_text(48, pb.y, "F1", 10, "0.20 0.25 0.33", &wrapped);
            pb.y -= 14;
        }
    }

    pb.y -= 8;
    let (badge_rgb, badge_text) = traffic_light_rgb(&report.traffic_light);
    pb.draw_rect(48, pb.y - 46, 499, 52, "0.96 0.97 0.99");
    pb.draw_rect(48, pb.y - 46, 8, 52, badge_rgb);
    pb.draw_text(
        68,
        pb.y - 16,
        "F2",
        14,
        "0.06 0.09 0.16",
        &format!("Semáforo NCh 2728: {} / 100 ({badge_text})", report.score),
    );
    pb.draw_text(
        68,
        pb.y - 34,
        "F1",
        9,
        "0.25 0.30 0.38",
        &format!(
            "Documentos SGC: {} | Carpetas Curso: {} | Relatores: {} | Proveedores: {} | CAPAs: {} | Trazas: {}",
            counts.sgc_documents,
            counts.course_runs,
            counts.relators,
            counts.suppliers,
            counts.non_conformities,
            counts.audit_events
        ),
    );
    pb.y -= 68;

    pb.draw_text(
        48,
        pb.y,
        "F2",
        11,
        "0.06 0.09 0.16",
        "Cumplimiento por Cláusula NCh 2728:2015",
    );
    pb.y -= 18;

    for cs in &report.clauses {
        pb.ensure_space(20);
        let (st_rgb, st_label) = traffic_light_rgb(&cs.traffic_light);
        pb.draw_text(54, pb.y, "F1", 9, "0.12 0.16 0.23", &cs.title);
        pb.draw_text(
            395,
            pb.y,
            "F1",
            9,
            "0.12 0.16 0.23",
            &format!("{} / {}", cs.score, cs.max_score),
        );
        pb.draw_text(485, pb.y, "F2", 9, st_rgb, st_label);
        pb.draw_line(48, pb.y - 5, 547, pb.y - 5, "0.90 0.92 0.95");
        pb.y -= 18;
    }

    pb.y -= 10;
    pb.ensure_space(36);
    pb.draw_text(
        48,
        pb.y,
        "F2",
        11,
        "0.06 0.09 0.16",
        &format!(
            "Brechas Abiertas ({}) | Auditorías Internas: {} | Revisiones Dirección: {}",
            report.gaps.len(),
            counts.internal_audits,
            counts.management_reviews
        ),
    );
    pb.y -= 16;

    if report.gaps.is_empty() {
        pb.draw_text(
            48,
            pb.y,
            "F1",
            10,
            "0.06 0.56 0.36",
            "Sin brechas abiertas detectadas para el ciclo seleccionado.",
        );
    } else {
        for (idx, gap) in report.gaps.iter().enumerate() {
            let lines = wrap_text(
                &format!(
                    "{}. [Cláusula {} | {}] {}",
                    idx + 1,
                    gap.clause,
                    gap.severity.to_uppercase(),
                    gap.message
                ),
                86,
            );
            pb.ensure_space((lines.len() as i32 * 13) + 6);
            for line in &lines {
                pb.draw_text(54, pb.y, "F1", 9, "0.18 0.23 0.30", line);
                pb.y -= 13;
            }
            pb.y -= 4;
        }
    }

    let page_streams = pb.finish();
    assemble_pdf(&page_streams)
}

fn assemble_pdf(page_streams: &[String]) -> Vec<u8> {
    // Object numbering:
    // 1: Catalog
    // 2: Pages
    // 3: Font F1 (Helvetica / WinAnsiEncoding)
    // 4: Font F2 (Helvetica-Bold / WinAnsiEncoding)
    // For page i (0..N):
    //   page_obj = 5 + 2*i
    //   content_obj = 6 + 2*i
    let num_pages = page_streams.len().max(1);
    let total_objects = 4 + (2 * num_pages);

    let mut buf: Vec<u8> = Vec::with_capacity(8192);
    buf.extend_from_slice(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

    let mut offsets: Vec<usize> = vec![0; total_objects + 1];

    // Obj 1: Catalog
    offsets[1] = buf.len();
    buf.extend_from_slice(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    // Obj 2: Pages
    offsets[2] = buf.len();
    let mut kids = String::new();
    for i in 0..num_pages {
        let page_id = 5 + (2 * i);
        let _ = write!(kids, "{page_id} 0 R ");
    }
    let pages_obj =
        format!("2 0 obj\n<< /Type /Pages /Kids [ {kids}] /Count {num_pages} >>\nendobj\n");
    buf.extend_from_slice(pages_obj.as_bytes());

    // Obj 3: Helvetica
    offsets[3] = buf.len();
    buf.extend_from_slice(
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n",
    );

    // Obj 4: Helvetica-Bold
    offsets[4] = buf.len();
    buf.extend_from_slice(
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n",
    );

    // Page & Content objects
    for (i, stream) in page_streams.iter().enumerate() {
        let page_id = 5 + (2 * i);
        let content_id = 6 + (2 * i);

        offsets[page_id] = buf.len();
        let page_obj = format!(
            "{page_id} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] \
             /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents {content_id} 0 R >>\nendobj\n"
        );
        buf.extend_from_slice(page_obj.as_bytes());

        offsets[content_id] = buf.len();
        let stream_bytes = stream.as_bytes();
        let header = format!(
            "{content_id} 0 obj\n<< /Length {} >>\nstream\n",
            stream_bytes.len()
        );
        buf.extend_from_slice(header.as_bytes());
        buf.extend_from_slice(stream_bytes);
        buf.extend_from_slice(b"\nendstream\nendobj\n");
    }

    // XRef table
    let xref_offset = buf.len();
    let mut xref = format!("xref\n0 {}\n0000000000 65535 f \n", total_objects + 1);
    for off in offsets.iter().skip(1) {
        let _ = writeln!(xref, "{off:010} 00000 n ");
    }
    buf.extend_from_slice(xref.as_bytes());

    let trailer = format!(
        "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n",
        total_objects + 1
    );
    buf.extend_from_slice(trailer.as_bytes());

    buf
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;
    use crate::domain::self_assessment::{score_self_assessment, SELF_ASSESSMENT_QUESTIONS};

    fn sample_score(val: &str) -> crate::domain::self_assessment::SelfAssessmentScoreResult {
        let answers: HashMap<String, String> = SELF_ASSESSMENT_QUESTIONS
            .iter()
            .map(|q| (q.id.to_owned(), val.to_owned()))
            .collect();
        score_self_assessment(&answers).unwrap()
    }

    #[test]
    fn renders_deterministic_valid_pdf_1_4_with_accurate_xref_offsets() {
        let scored = sample_score("no");
        let ts = DateTime::parse_from_rfc3339("2026-04-02T15:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let modalities = vec!["presencial".to_owned(), "sincronico".to_owned()];
        let input = SelfAssessmentPdfData {
            otec_name: "Capacitación Pacífico SpA",
            rut_formatted: "76.123.456-K",
            contact_name: "Carolina Muñoz",
            email: "carolina@pacifico-otec.cl",
            modalities: &modalities,
            total_score: scored.total_score,
            traffic_light: &scored.traffic_light,
            risk_label: &scored.risk_label,
            clause_scores: &scored.clause_scores,
            gaps: &scored.gaps,
            generated_at: ts,
        };

        let pdf_a = render_self_assessment_pdf(&input);
        let pdf_b = render_self_assessment_pdf(&input);
        assert_eq!(
            pdf_a, pdf_b,
            "PDF output must be byte-for-byte deterministic"
        );

        assert!(pdf_a.starts_with(b"%PDF-1.4\n"));
        assert!(pdf_a.ends_with(b"%%EOF\n"));

        let text = String::from_utf8_lossy(&pdf_a);
        assert!(text.contains("76.123.456-K"));
        assert!(text.contains("Basado en tus respuestas"));
        assert!(text.contains("no certifica"));
        assert!(text.contains("Puntaje Global: 0 / 100"));
        assert!(text.contains(r"Brechas Prioritarias Detectadas \(15\)"));
        assert!(text.contains("Prueba Gratis 14"));
        assert!(text.contains("/Count 2"));

        // Verify every xref byte offset actually starts with `{id} 0 obj`
        let xref_pos = text.find("xref\n").unwrap();
        let xref_section = &text[xref_pos..];
        for (idx, line) in xref_section.lines().skip(3).enumerate() {
            if line.starts_with("trailer") {
                break;
            }
            let off: usize = line[..10].parse().unwrap();
            let obj_id = idx + 1;
            let expected_prefix = format!("{obj_id} 0 obj");
            assert!(
                pdf_a[off..].starts_with(expected_prefix.as_bytes()),
                "offset {off} did not start with `{expected_prefix}`"
            );
        }
    }
}
