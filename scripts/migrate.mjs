#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const requireFromInfra = createRequire(join(repoRoot, 'infra', 'package.json'));
const { Client } = requireFromInfra('pg');

const stage = process.env.STAGE || 'prod';
const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-west-2';
const prefix = `/otec-aldia/${stage}/db`;
const keys = ['host', 'port', 'name', 'username', 'password'];
const names = keys.map((k) => `${prefix}/${k}`);

function fetchDbParams() {
  const raw = execFileSync(
    'aws',
    ['ssm', 'get-parameters', '--region', region, '--with-decryption', '--names', ...names, '--output', 'json'],
    { encoding: 'utf8' },
  );
  const parsed = JSON.parse(raw);
  if (parsed.InvalidParameters?.length) {
    throw new Error(`Missing SSM parameters: ${parsed.InvalidParameters.join(', ')}`);
  }
  const map = Object.fromEntries(parsed.Parameters.map((p) => [p.Name, p.Value]));
  return {
    host: map[`${prefix}/host`],
    port: Number(map[`${prefix}/port`] || 5432),
    database: map[`${prefix}/name`],
    user: map[`${prefix}/username`],
    password: map[`${prefix}/password`],
  };
}

async function main() {
  const db = fetchDbParams();
  const client = new Client({ ...db, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const existing = await client.query('SELECT version, checksum FROM schema_migrations');
    const appliedMap = new Map(existing.rows.map((r) => [r.version, r.checksum]));

    const migrationsDir = join(repoRoot, 'backend', 'migrations');
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));

    const newlyApplied = [];
    for (const file of files) {
      const sql = readFileSync(join(migrationsDir, file), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');

      if (appliedMap.has(file)) {
        if (appliedMap.get(file) !== checksum) {
          throw new Error(`Checksum mismatch for already-applied migration: ${file}`);
        }
        console.log(`already applied: ${file}`);
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)', [file, checksum]);
        await client.query('COMMIT');
        newlyApplied.push(file);
        console.log(`applied: ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${err.message}`, { cause: err });
      }
    }

    const { rows } = await client.query(
      "SELECT count(*)::int AS total FROM information_schema.tables WHERE table_schema = 'public'",
    );
    console.log(
      `Done (stage=${stage}, region=${region}). Newly applied: ${newlyApplied.length ? newlyApplied.join(', ') : 'none'}. Public tables: ${rows[0].total}.`,
    );
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
