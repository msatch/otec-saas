// Local integration exercise. Use only with a disposable, migrated PostgreSQL database,
// a fresh local DynamoDB table and the API in local development mode.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID, randomInt } from 'node:crypto';

const host = process.env.PGHOST ?? '';
assert(
  host.startsWith('/') || ['127.0.0.1', 'localhost'].includes(host),
  'Set PGHOST to a local PostgreSQL instance',
);
const year = new Date().getUTCFullYear();
const [org, user, course, relator, run, otherRun, participant] = Array.from({ length: 7 }, () =>
  randomUUID(),
);
const pin = String(randomInt(100000, 1000000));
const base = 'http://127.0.0.1:8080/api';
const headers = { 'x-dev-user-id': user, 'X-Organization-Id': org };
function seed(sql) {
  execFileSync('psql', ['-X', '-q', '--single-transaction', '-v', 'ON_ERROR_STOP=1'], {
    input: sql,
    stdio: ['pipe', 'ignore', 'inherit'],
  });
}
seed(`
INSERT INTO organizations (id,slug,legal_name,rut,onboarding_completed_at)
VALUES ('${org}','pilot-${org}','OTEC de prueba','${org}',now());
INSERT INTO memberships (organization_id,user_id,email,role)
VALUES ('${org}','${user}','pilot@example.invalid','owner');
INSERT INTO courses (id,organization_id,name,modality,duration_hours,syllabus_key)
VALUES ('${course}','${org}','Planillas de cálculo','presencial',8,'orgs/${org}/courses/${course}/design.pdf');
INSERT INTO relators (id,organization_id,rut,full_name,status)
VALUES ('${relator}','${org}','11.111.111-1','Paz Soto','habilitado');
INSERT INTO course_runs (id,organization_id,course_id,relator_id,starts_on,client_company,attendance_key)
VALUES ('${run}','${org}','${course}','${relator}','${year}-01-02','Empresa Norte','orgs/${org}/course-runs/${run}/attendance.pdf'),
       ('${otherRun}','${org}','${course}',NULL,'${year}-01-03','Empresa Sur','orgs/${org}/course-runs/${otherRun}/attendance.pdf');
INSERT INTO participants (id,organization_id,course_run_id,rut,full_name,passed,final_grade,diploma_code)
VALUES ('${participant}','${org}','${run}','12.345.678-5','Participante de prueba',true,NULL,NULL),
       (gen_random_uuid(),'${org}','${otherRun}','12.345.678-5','Participante de prueba',true,6,'${otherRun}');
INSERT INTO survey_responses (organization_id,course_run_id,overall_score,respondent_type)
VALUES ('${org}','${otherRun}',5,'participant');
`);

async function request(path, method = 'GET', body, status = 200) {
  const res = await fetch(base + path, {
    method,
    redirect: 'error',
    headers: { ...(path.startsWith('/v1/') ? headers : {}), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(
    res.status,
    status,
    `${method} ${path.split('/').slice(0, 3).join('/')} returned ${res.status}`,
  );
  if (status >= 400) return;
  if (res.headers.get('content-type') === 'application/zip')
    return Buffer.from(await res.arrayBuffer());
  return (await res.json()).data;
}
const coursePath = '/v1/course-runs/' + run;
const readiness = () => request('/v1/readiness?year=' + year);
let last;
async function verify(checks, pending) {
  const report = await readiness();
  assert.notEqual(report.computed_at, last, 'stale readiness after a write');
  last = report.computed_at;
  assert.equal((await readiness()).computed_at, last, 'expected a warm cache');
  const detail = await request(coursePath);
  assert.equal(detail.checklist.completed_count, checks);
  const list = await request('/v1/course-runs?year=' + year + '&incomplete=true');
  assert.deepEqual(list.map((item) => item.id).sort(), pending.slice().sort());
  const gap = report.gaps.find((g) => g.clause === 8);
  assert.equal(
    gap?.action_route,
    pending.length ? `/cursos?year=${year}&incomplete=true` : undefined,
  );
  if (gap) assert.match(gap.message, new RegExp('Ver ' + pending.length + ' '));
}
const both = [run, otherRun];
await verify(3, both);
await request(coursePath + '/participants/' + participant, 'PUT', { final_grade: 6 });
await verify(4, both);
await request(coursePath + '/diplomas', 'POST');
await verify(5, both);
const links = await request(coursePath + '/survey-links', 'POST');
const survey = '/public/surveys/' + links.participant_survey_url.split('/').pop();
await request(
  survey,
  'POST',
  { scores: { instructor_mastery: 5, content_relevance: 5, materials_platform: 5, logistics: 5 } },
  201,
);
await verify(6, [otherRun]);
await request(coursePath + '/participants/' + participant, 'PUT', { passed: false });
await verify(5, both);
await request(coursePath + '/participants/' + participant, 'PUT', { passed: true });
await verify(6, [otherRun]);
await request('/v1/course-runs/' + otherRun, 'PUT', { relator_id: relator });
await verify(6, []);
await request(coursePath + '/close', 'POST');
await verify(6, []);
const exportPath = '/v1/audit/export?year=' + year;
await request(exportPath, 'GET', undefined, 402);
seed(`UPDATE organizations SET plan='pro',plan_status='active' WHERE id='${org}'`);
const zip = await request(exportPath);
assert.equal(zip.subarray(0, 2).toString(), 'PK');
const readEntry = (name) =>
  JSON.parse(
    execFileSync(
      'python3',
      [
        '-c',
        'import sys,io,zipfile; sys.stdout.buffer.write(zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())).read(sys.argv[1]))',
        name,
      ],
      { input: zip },
    ),
  );
const summary = readEntry('00_Resumen_Ejecutivo/readiness.json');
assert.equal(summary.year, year);
assert.equal(
  summary.gaps.some((g) => g.clause === 8),
  false,
);
assert.equal(summary.score, (await readiness()).score);
const exported = readEntry('08_Operacion/carpetas_curso.json');
assert.equal(exported.length, 2);
for (const item of exported) {
  const detail = await request('/v1/course-runs/' + item.course_run.id);
  assert.deepEqual(item.checklist, detail.checklist);
}
const room = await request(
  '/v1/audit-room',
  'POST',
  { auditor_label: 'Prueba', cycle_year: year, pin },
  201,
);
const roomPath = '/public/audit-room/' + room.share_url.split('/').pop();
const bundle = await request(roomPath + '/unlock', 'POST', { pin });
assert.equal(bundle.course_runs.length, 2);
const closures = bundle.audit_events.filter(
  (e) => e.action === 'course_run_closed' && e.entity_id === run,
);
assert.equal(closures.length, 1);
assert.equal(closures[0].clause_ref, 8);
assert(Number.isFinite(Date.parse(closures[0].occurred_at)));
assert(bundle.course_runs.every((d) => d.checklist.completed_count === 6));
await request('/v1/audit-room/' + room.id + '/revoke', 'POST');
await request(roomPath + '/unlock', 'POST', { pin }, 410);
console.log('Passed local course evidence, cache, plan and audit room checks.');
