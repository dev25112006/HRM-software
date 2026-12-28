'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');
const {
  classifyMigrationStatus,
  databaseFingerprint,
  safePrismaRunFailure,
  validateReviewedCommit,
  validateTargetEnvironment,
} = require('./migration-safety.cjs');

const root = path.resolve(__dirname, '../..');
const prismaScript = path.join(root, 'apps/api/scripts/prisma.cjs');

function runPrisma(args) {
  const result = spawnSync(process.execPath, [prismaScript, ...args], {
    cwd: root,
    env: process.env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000,
    windowsHide: true,
  });
  if (result.error || result.signal || result.status === null) {
    return { status: 1, output: `${result.stderr ?? ''}\n${result.error?.code ?? result.signal ?? 'process_failed'}` };
  }
  return { status: result.status, output: `${result.stdout ?? ''}\n${result.stderr ?? ''}` };
}

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}

async function inspectIdentity() {
  const { createRequire } = require('node:module');
  const apiRequire = createRequire(path.join(root, 'apps/api/package.json'));
  let prisma;
  try {
    const { PrismaClient } = apiRequire('@prisma/client');
    prisma = new PrismaClient();
    const rows = await prisma.$queryRaw`
      SELECT current_database() AS "databaseName",
             current_schema() AS "schemaName",
             current_user AS "databaseUser",
             current_setting('server_version') AS "serverVersion"
    `;
    if (!rows[0]) throw new Error('identity_unavailable');
    return databaseFingerprint(rows[0]);
  } finally {
    if (prisma) await prisma.$disconnect().catch(() => undefined);
  }
}

async function main() {
  const target = validateTargetEnvironment(process.env);
  if (target.code) return fail(`${target.message} [${target.code}]`);

  // The active Render build runs this guard before the API's normal build step.
  // Generate Prisma Client without connecting to a database so the following
  // identity check can run before any migration status/deploy operation.
  const generation = runPrisma(['generate-if-needed']);
  if (generation.status !== 0) {
    const failure = safePrismaRunFailure(generation.status, generation.output);
    return fail(`Prisma Client generation failed before database inspection. [${failure.code}]`);
  }

  const actualFingerprint = await inspectIdentity().catch((error) => {
    const code = error?.code && /^P\d{4}$/i.test(error.code) ? ` Prisma ${error.code}.` : '';
    fail(`Read-only staging database identity check failed.${code} Raw output was suppressed.`);
    return null;
  });
  if (!actualFingerprint) return;
  if (actualFingerprint !== target.reviewedFingerprint) {
    return fail('Migration target blocked: the database identity does not match the reviewed staging fingerprint. No fingerprint values were logged. [DATABASE_FINGERPRINT_MISMATCH]');
  }

  const status = runPrisma(['migrate', 'status']);
  const state = classifyMigrationStatus(status.status, status.output);
  if (state.state === 'up_to_date') {
    process.stdout.write('Database migration status is up to date; migration deployment skipped.\n');
    return;
  }
  if (state.state !== 'pending') {
    const detail = state.code ? ` Prisma ${state.code}.` : '';
    return fail(`Migration status is not safe to deploy (${state.state}).${detail} Raw Prisma output was suppressed.`);
  }

  const reviewed = validateReviewedCommit(process.env);
  if (reviewed.code) return fail(`${reviewed.message} [${reviewed.code}]`);

  process.stdout.write(`Reviewed staging migration set is pending (${state.names.length} migration(s)); starting the single guarded migrate deploy step.\n`);
  const deploy = runPrisma(['migrate', 'deploy']);
  if (deploy.status !== 0) {
    const failure = safePrismaRunFailure(deploy.status, deploy.output);
    return fail(`${failure.message} [${failure.code}]`);
  }
  process.stdout.write('Prisma migrate deploy completed successfully.\n');
}

if (require.main === module) {
  main().catch((error) => {
    const code = error?.code && /^P\d{4}$/i.test(error.code) ? ` Prisma ${error.code}.` : '';
    fail(`Guarded migration process failed.${code} Raw output was suppressed.`);
  });
}

module.exports = { inspectIdentity, main, runPrisma };
