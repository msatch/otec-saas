-- Shared by the annual score, closed-course KPI, course list and audit room.
-- Callers supply the active organization and start-year predicates on cr.
FROM course_runs cr
JOIN courses c ON c.id = cr.course_id AND c.organization_id = cr.organization_id
LEFT JOIN relators rel ON rel.id = cr.relator_id AND rel.organization_id = cr.organization_id
CROSS JOIN LATERAL (
    SELECT count(*) AS part_cnt, count(*) FILTER (WHERE p.passed) AS passed_cnt,
           count(p.diploma_code) AS diploma_count,
           count(p.diploma_code) FILTER (WHERE p.passed) AS qualifying_diplomas,
           count(p.final_grade) > 0 AS has_final_grade
    FROM participants p
    WHERE p.organization_id = cr.organization_id AND p.course_run_id = cr.id
) participants_summary
CROSS JOIN LATERAL (
    SELECT count(*) AS surv_cnt FROM survey_responses sr
    WHERE sr.organization_id = cr.organization_id AND sr.course_run_id = cr.id
      AND sr.respondent_type = 'participant'
) responses
CROSS JOIN LATERAL (
    SELECT c.syllabus_key IS NOT NULL AS has_syllabus,
           (rel.status = 'habilitado') IS TRUE AS habilitado,
           cr.attendance_key IS NOT NULL AS has_attendance,
           cr.grades_key IS NOT NULL OR has_final_grade AS has_grades,
           surv_cnt, qualifying_diplomas
) evidence
CROSS JOIN LATERAL (
    SELECT has_syllabus AND habilitado AND has_attendance AND has_grades
           AND evidence.surv_cnt > 0 AND evidence.qualifying_diplomas > 0 AS complete
) checklist
