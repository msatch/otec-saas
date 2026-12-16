import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const requireInfra = createRequire(new URL('../../infra/package.json', import.meta.url));
const { parse } = requireInfra('yaml');
const readWorkflow = name => parse(readFileSync(new URL(`../workflows/${name}.yml`, import.meta.url), 'utf8'));
const deploy = readWorkflow('deploy');
const readOnly = { contents: 'read' };

test('the deployment workflow defaults to read-only contents', () => {
  assert.deepEqual(deploy.permissions, readOnly);
});

const deployJobs = ['deploy-infra-and-backend', 'deploy-frontend'];

test('only production deployment jobs can request OIDC tokens', () => {
  for (const name of deployJobs) {
    assert.deepEqual(deploy.jobs[name].permissions, { ...readOnly, 'id-token': 'write' }, name);
  }
  for (const [name, job] of Object.entries(deploy.jobs)) {
    if (!deployJobs.includes(name)) {
      assert.deepEqual(job.permissions ?? deploy.permissions, readOnly, name);
    }
  }
});

test('pushes and manual dispatches require the production repository and main ref', () => {
  assert.deepEqual(deploy.on, { push: { branches: ['main'] }, workflow_dispatch: null });
  for (const name of deployJobs) {
    const job = deploy.jobs[name];
    assert.equal(job.if, "github.ref == 'refs/heads/main' && github.repository == 'msatch/otec-saas'", name);
    assert.equal(job.environment, undefined, 'an environment would change the branch-based OIDC subject');
  }
});

test('infra CI runs the deployment policy checks after installing dependencies', () => {
  const infra = readWorkflow('ci').jobs['infra-cdk'];
  assert.equal(infra.defaults.run['working-directory'], 'infra');
  const install = infra.steps.findIndex(step => step.run === 'npm ci');
  const check = infra.steps.findIndex(step => step.run === 'node --test ../.github/scripts/deploy-policy.test.mjs');
  assert.ok(install >= 0 && check > install, 'missing deployment policy check after npm ci');
  assert.equal(infra.steps[check].if, undefined);
  assert.equal(infra.steps[check]['continue-on-error'], undefined);
});
