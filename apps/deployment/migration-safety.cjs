'use strict';

const { createHash } = require('node:crypto');

const APPROVED_SERVICE_ID = 'srv-dcgdvlg473hc73a0ag0g';
const APPROVED_BRANCH = 'staging-deploy-fix-20261212';
const SHA_PATTERN = /^[a-f\d]{40}$/i;
const FINGERPRINT_PATTERN = /^[a-f\d]{64}$/i;

function databaseFingerprint(identity) {
  const canonicalIdentity = [
    identity.databaseName,
    identity.schemaName,
    identity.databaseUser,
    identity.serverVersion,
  ].map((value) => String(value ?? '').trim());
  if (canonicalIdentity.some((value) => value.length === 0)) throw new Error('Database identity metadata is incomplete.');
  return createHash('sha256').update(JSON.stringify(canonicalIdentity), 'utf8').digest('hex');
}

function validateTargetEnvironment(env) {
  if (!env.DATABASE_URL?.trim()) return { code: 'DATABASE_URL_MISSING', message: 'Migration target is unavailable: DATABASE_URL is not configured.' };
  if (env.DEPLOYMENT_ENV?.trim().toLowerCase() !== 'staging') return { code: 'DEPLOYMENT_ENV_NOT_STAGING', message: 'Migration target is blocked: DEPLOYMENT_ENV must explicitly identify staging.' };
  if (env.RENDER_SERVICE_ID?.trim() !== APPROVED_SERVICE_ID) return { code: 'WRONG_RENDER_SERVICE', message: 'Migration target is blocked: this is not the approved HRM API service.' };
  if (env.RENDER_GIT_BRANCH?.trim() !== APPROVED_BRANCH) return { code: 'WRONG_GIT_BRANCH', message: 'Migration target is blocked: only the approved staging branch may run migrations.' };
  if (env.IS_PULL_REQUEST?.trim().toLowerCase() === 'true') return { code: 'PULL_REQUEST_DEPLOY', message: 'Migration execution is disabled for pull request deployments.' };

  const reviewedFingerprint = env.RENDER_MIGRATION_REVIEWED_DATABASE_FINGERPRINT?.trim();
  if (!reviewedFingerprint) return { code: 'DATABASE_REVIEW_MISSING', message: 'Migration target is blocked: the staging database identity has not been reviewed.' };
  if (!FINGERPRINT_PATTERN.test(reviewedFingerprint)) return { code: 'DATABASE_REVIEW_INVALID', message: 'Migration target is blocked: the reviewed database fingerprint is invalid.' };

  return { reviewedFingerprint: reviewedFingerprint.toLowerCase() };
}

function validateReviewedCommit(env) {
  const deployCommit = env.RENDER_GIT_COMMIT?.trim();
  if (!deployCommit) return { code: 'DEPLOY_COMMIT_MISSING', message: 'Migration execution is blocked: Render did not provide the deployment commit SHA.' };
  if (!SHA_PATTERN.test(deployCommit)) return { code: 'DEPLOY_COMMIT_INVALID', message: 'Migration execution is blocked: the deployment commit SHA is invalid.' };

  const reviewedCommit = env.RENDER_MIGRATION_REVIEWED_COMMIT?.trim();
  if (!reviewedCommit) return { code: 'REVIEW_COMMIT_MISSING', message: 'Migration execution is blocked: RENDER_MIGRATION_REVIEWED_COMMIT is missing.' };
  if (!SHA_PATTERN.test(reviewedCommit)) return { code: 'REVIEW_COMMIT_INVALID', message: 'Migration execution is blocked: the reviewed commit SHA is invalid.' };
  if (reviewedCommit.toLowerCase() !== deployCommit.toLowerCase()) {
    return { code: 'REVIEW_COMMIT_MISMATCH', message: 'Migration execution is blocked: the reviewed SHA does not match the deployment SHA. No SHA values were logged.' };
  }
  return { deployCommit: deployCommit.toLowerCase() };
}

function prismaErrorCode(output) {
  return /\b(P\d{4})\b/i.exec(String(output ?? ''))?.[1]?.toUpperCase() ?? null;
}

function classifyMigrationStatus(status, output) {
  const text = String(output ?? '');
  if (/failed migration|migration history.*(?:different|diverg)|history.*(?:different|diverg)|checksum.*(?:changed|mismatch)/i.test(text)) {
    return { state: 'failed_or_divergent', code: prismaErrorCode(text) };
  }

  if (/following migrations have not yet been applied:/i.test(text)) {
    const names = text.split(/\r?\n/)
      .map((line) => /^\s*(\d{14}_[a-z\d_-]+)\s*$/i.exec(line)?.[1])
      .filter(Boolean);
    return names.length ? { state: 'pending', names } : { state: 'unrecognized', code: prismaErrorCode(text) };
  }

  if (/no migration found in database|migration table.*(?:does not exist|not found|missing)/i.test(text)) {
    return { state: 'uninitialized', code: prismaErrorCode(text) };
  }

  if (status === 0 && /(?:all migrations have been successfully applied|database schema is up to date|no pending migrations)/i.test(text)) {
    return { state: 'up_to_date' };
  }

  const code = prismaErrorCode(text);
  if (code) return { state: 'database_or_prisma_error', code };
  return { state: 'unrecognized', code: null };
}

function safePrismaRunFailure(status, output) {
  const code = prismaErrorCode(output);
  if (code && /^P10\d{2}$/i.test(code)) {
    return { code: 'DATABASE_CONNECTION_FAILED', message: `Database connection failed (Prisma ${code}). The connection string was not logged.` };
  }
  return { code: 'PRISMA_COMMAND_FAILED', message: `Prisma migration command failed (exit ${Number.isInteger(status) ? status : 'unknown'}${code ? `, Prisma ${code}` : ''}). Raw output was suppressed to protect connection details.` };
}

module.exports = {
  APPROVED_BRANCH,
  APPROVED_SERVICE_ID,
  classifyMigrationStatus,
  databaseFingerprint,
  prismaErrorCode,
  safePrismaRunFailure,
  validateReviewedCommit,
  validateTargetEnvironment,
};
