import assert from 'node:assert/strict';
import test from 'node:test';
import { checkResults } from './ci-gate.mjs';

const green = {
  'backend-rust': { result: 'success' },
  'infra-cdk': { result: 'success' },
  'frontend-mui': { result: 'success' },
  'sql-migrations-check': { result: 'success' },
  'postgres-rls-check': { result: 'success' },
};

test('accepts a complete successful run', () => checkResults(green));

for (const name of Object.keys(green)) {
  test(`requires ${name} to run and pass`, () => {
    const jobs = { ...green };
    delete jobs[name];
    assert.throws(() => checkResults(jobs), new RegExp(name));
    for (const result of ['skipped', 'failure', 'cancelled', undefined]) {
      jobs[name] = { result };
      assert.throws(() => checkResults(jobs), new RegExp(name));
    }
  });
}

test('rejects failures in additional dependencies', () => {
  assert.throws(() => checkResults({ ...green, extra: { result: 'failure' } }), /extra/);
});
