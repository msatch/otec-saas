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
const requiredKeys = ['host', 'port', 'name', 'username', 'password'];
const optionalAdminKeys = ['admin-username', 'admin-password'];
const allNames = [...requiredKeys, ...optionalAdminKeys].map((k) => `${prefix}/${k}`);

// Tables intentionally global (not tenant-scoped via RLS).
const NON_TENANT_TABLES = new Set([
  'schema_migrations',
  'nch_clauses',
  'self_assessment_leads',
]);

function quoteIdent(ident) {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(ident)) {
    throw new Error(`Unsafe SQL identifier: ${ident}`);
  }
  return `"${ident}"`;
}

function quoteLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function fetchDbParams() {
  const raw = execFileSync(
    'aws',
    ['ssm', 'get-parameters', '--region', region, '--with-decryption', '--names', ...allNames, '--output', 'json'],
    { encoding: 'utf8' },
  );
  const parsed = JSON.parse(raw);
  const map = Object.fromEntries((parsed.Parameters || []).map((p) => [p.Name, p.Value]));
  const missingRequired = requiredKeys
    .map((k) => `${prefix}/${k}`)
    .filter((name) => !map[name]);
  if (missingRequired.length) {
    throw new Error(`Missing required SSM parameters: ${missingRequired.join(', ')}`);
  }

  const appUser = map[`${prefix}/username`];
  const appPassword = map[`${prefix}/password`];
  const adminUser = map[`${prefix}/admin-username`] || 'otec_admin';
  const adminPassword = map[`${prefix}/admin-password`] || appPassword;

  return {
    admin: {
      host: map[`${prefix}/host`],
      port: Number(map[`${prefix}/port`] || 5432),
      database: map[`${prefix}/name`],
      user: adminUser,
      password: adminPassword,
    },
    appRole: {
      user: appUser,
      password: appPassword,
      shouldProvision: appUser !== adminUser,
    },
  };
}

/**
 * Idempotently provisions and hardens the non-owner NOBYPASSRLS runtime role
 * (`otec_app`) so Lambda queries strictly enforce PostgreSQL Row Level Security.
 */
async function ensureAppRole(client, appRole) {
  if (!appRole.shouldProvision) {
    console.warn(`Warning: runtime user (${appRole.user}) equals admin user; skipping separate NOBYPASSRLS role provisioning.`);
    return;
  }

  const roleIdent = quoteIdent(appRole.user);
  const pwLit = quoteLiteral(appRole.password);

  await client.query('BEGIN');
  try {
    // Omit NOSUPERUSER/NOREPLICATION/NOBYPASSRLS in DDL because AWS RDS `rds_superuser`
    // (`otec_admin`) lacks true SUPERUSER and rejects altering those attributes on existing roles.
    // PostgreSQL defaults new roles to NOSUPERUSER NOREPLICATION NOBYPASSRLS, and the post-check
    // below strictly verifies `rolsuper = false` and `rolbypassrls = false`.
    const existing = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [appRole.user]);
    if (existing.rowCount === 0) {
      await client.query(
        `CREATE ROLE ${roleIdent} LOGIN NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD ${pwLit}`,
      );
      console.log(`created NOBYPASSRLS runtime role: ${appRole.user}`);
    } else {
      await client.query(
        `ALTER ROLE ${roleIdent} WITH LOGIN NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD ${pwLit}`,
      );
      console.log(`verified/updated NOBYPASSRLS runtime role: ${appRole.user}`);
    }

    await client.query(`GRANT USAGE ON SCHEMA platform TO ${roleIdent}`);
    await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA platform TO ${roleIdent}`);
    await client.query(`GRANT USAGE ON SCHEMA public TO ${roleIdent}`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${roleIdent}`);
    await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${roleIdent}`);
    await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${roleIdent}`);
    await client.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${roleIdent}`,
    );
    await client.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${roleIdent}`,
    );
    await client.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO ${roleIdent}`,
    );
    await client.query(`REVOKE ALL ON TABLE schema_migrations FROM ${roleIdent}`);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw new Error(`Failed to provision runtime role ${appRole.user}: ${err.message}`, { cause: err });
  }

  // Verify NOBYPASSRLS & non-superuser invariants.
  const roleCheck = await client.query(
    'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1',
    [appRole.user],
  );
  if (roleCheck.rows[0]?.rolsuper || roleCheck.rows[0]?.rolbypassrls) {
    throw new Error(`Security invariant failed: role ${appRole.user} must have NOSUPERUSER and NOBYPASSRLS`);
  }
}

async function verifyTenantRls(client) {
  const { rows } = await client.query(`
    SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
    ORDER BY c.relname
  `);
  const missingRls = rows
    .filter((r) => !NON_TENANT_TABLES.has(r.relname))
    .filter((r) => !r.relrowsecurity || !r.relforcerowsecurity)
    .map((r) => r.relname);
  if (missingRls.length > 0) {
    throw new Error(`Tenant tables missing ENABLE/FORCE ROW LEVEL SECURITY: ${missingRls.join(', ')}`);
  }
  return rows.length;
}

async function main() {
  const { admin, appRole } = fetchDbParams();
  const client = new Client({ ...admin, ssl: { rejectUnauthorized: false } });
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

    await ensureAppRole(client, appRole);
    const totalTables = await verifyTenantRls(client);

    console.log(
      `Done (stage=${stage}, region=${region}). Newly applied: ${newlyApplied.length ? newlyApplied.join(', ') : 'none'}. Public tables: ${totalTables}. Runtime role: ${appRole.user} (NOBYPASSRLS verified).`,
    );
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
