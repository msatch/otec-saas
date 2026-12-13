const required = [
  'backend-rust',
  'infra-cdk',
  'frontend-mui',
  'sql-migrations-check',
  'postgres-rls-check',
];

export function checkResults(jobs) {
  const problems = [];
  for (const name of new Set([...required, ...Object.keys(jobs)])) {
    const result = jobs[name]?.result;
    if (result !== 'success') problems.push(`${name}: ${result ?? 'missing'}`);
  }
  if (problems.length) throw new Error(problems.join(', '));
}
