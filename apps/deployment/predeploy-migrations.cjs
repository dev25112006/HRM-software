'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const migrationCommand = path.join(root, 'apps/api/scripts/prisma.cjs');

function runPrisma(command, options = {}) {
  const result = spawnSync(process.execPath, [migrationCommand, 'migrate', command], {
    cwd: root,
    env: process.env,
    encoding: options.capture ? 'utf8' : undefined,
    stdio: options.capture ? 'pipe' : 'inherit',
  });
  if (result.error) console.error(`Could not run Prisma migrate ${command}: ${result.error.message}`);
  if (options.capture) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  }
  return { status: result.status ?? 1, output: `${result.stdout ?? ''}\n${result.stderr ?? ''}` };
}

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required for staging migration checks.');
  process.exit(1);
}

// Always print the actual history state. This command is read-only. Prisma 6
// returns exit code 1 when migrations are pending, so allow only that specific
// report; connection failures, failed migrations, and divergent histories stop.
const migrationStatus = runPrisma('status', { capture: true });
const reportsPending = /following migration(?:\(s\)|s)? have not yet been applied:/i.test(migrationStatus.output);
const reportsUninitialized = /no migration found in database|migration table.*(?:does not exist|not found|missing)/i.test(migrationStatus.output);
const reportsConflict = /history.*(?:different|diverg)|failed migration|applied.*(?:missing|not found)/i.test(migrationStatus.output);
if (reportsConflict) process.exit(migrationStatus.status || 1);
if (migrationStatus.status !== 0 && !(reportsPending || reportsUninitialized)) process.exit(migrationStatus.status);

// A clean migration status means this deployment has no database work to do.
// Keep the reviewed-commit gate for pending or uninitialized databases, where
// `migrate deploy` could change the schema.
if (migrationStatus.status === 0) {
  console.log('Database schema is up to date; skipping migration deployment.');
  process.exit(0);
}

const deployCommit = process.env.RENDER_GIT_COMMIT?.trim();
const reviewedCommit = process.env.RENDER_MIGRATION_REVIEWED_COMMIT?.trim();
if (!deployCommit || reviewedCommit !== deployCommit) {
  console.error('Migration deployment blocked: set RENDER_MIGRATION_REVIEWED_COMMIT to this exact deploy commit only after reviewing the staging migration status and SQL.');
  process.exit(1);
}

// Prisma applies only migrations that are pending in its ledger. No database
// reset, push, resolve, or migration-history mutation is performed here.
process.exit(runPrisma('deploy').status);
