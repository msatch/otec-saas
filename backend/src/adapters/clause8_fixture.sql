DO $$
DECLARE
    org uuid := current_setting('app.current_organization_id')::uuid;
    course uuid := gen_random_uuid();
    instructor uuid := gen_random_uuid();
    run uuid;
    scenario text;
BEGIN
    INSERT INTO organizations (id,slug,legal_name,rut) VALUES (org,org::text,'Synthetic',org::text);
    INSERT INTO courses (id,organization_id,name,modality,duration_hours,syllabus_key)
        VALUES (course,org,'Test','presencial',8,'syllabus');
    INSERT INTO relators (id,organization_id,full_name,rut,status)
        VALUES (instructor,org,'Test',instructor::text,'habilitado');
    FOREACH scenario IN ARRAY ARRAY['grade','file','missing','failed','unknown','split','company','previous'] LOOP
        run := gen_random_uuid();
        INSERT INTO course_runs (id,organization_id,course_id,relator_id,starts_on,client_company,status,attendance_key,grades_key)
            VALUES (run,org,course,instructor,CASE WHEN scenario='previous' THEN DATE '2025-12-31' ELSE DATE '2026-01-01' END,
                    scenario,'closed','attendance',CASE WHEN scenario NOT IN ('grade','missing') THEN 'grades' END);
        INSERT INTO participants (organization_id,course_run_id,rut,full_name,final_grade,passed,diploma_code)
            VALUES (org,run,run::text,'Test',CASE WHEN scenario='grade' THEN 5 END,
                    CASE WHEN scenario<>'unknown' THEN scenario NOT IN ('failed','split') END,run::text);
        IF scenario='split' THEN
            INSERT INTO participants (organization_id,course_run_id,rut,full_name,passed)
                VALUES (org,run,'other','Other',true);
        END IF;
        INSERT INTO survey_responses (organization_id,course_run_id,overall_score,respondent_type)
            VALUES (org,run,5,CASE WHEN scenario='company' THEN 'corporate_client' ELSE 'participant' END);
    END LOOP;
END $$;
