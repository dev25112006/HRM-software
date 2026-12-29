'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  APPROVED_BRANCH,
  APPROVED_SERVICE_ID,
  classifyMigrationStatus,
  databaseFingerprint,
  safePrismaRunFailure,
  validateReviewedCommit,
  validateTargetEnvironment,
} = require('./migration-safety.cjs');

const identity = {
  databaseName: 'postgres',
  schemaName: 'public',
  databaseUser: 'readonly_operator',
  serverVersion: '16.4',
};

function approvedEnv() {
  return {
    DATABASE_URL: 'postgresql://redacted.invalid/db',
    DEPLOYMENT_ENV: 'staging',
    RENDER_SERVICE_ID: APPROVED_SERVICE_ID,
    RENDER_GIT_BRANCH: APPROVED_BRANCH,
    RENDER_MIGRATION_REVIEWED_DATABASE_FINGERPRINT: databaseFingerprint(identity),
    RENDER_GIT_COMMIT: 'a'.repeat(40),
    RENDER_MIGRATION_REVIEWED_COMMIT: 'a'.repeat(40),
  };
}

test('fingerprint is stable and changes when database identity changes', () => {
  assert.equal(databaseFingerprint(identity), databaseFingerprint({ ...identity }));
  assert.notEqual(databaseFingerprint(identity), databaseFingerprint({ ...identity, databaseUser: 'different' }));
  assert.throws(() => databaseFingerprint({ ...identity, schemaName: '' }), /incomplete/);
});

test('target validation fails closed for non-staging and wrong service contexts', () => {
  const env = approvedEnv();
  assert.equal(validateTargetEnvironment(env).reviewedFingerprint, databaseFingerprint(identity));
  for (const change of [
    { DEPLOYMENT_ENV: 'production' },
    { RENDER_SERVICE_ID: 'another-service' },
    { RENDER_GIT_BRANCH: 'preview-branch' },
    { IS_PULL_REQUEST: 'true' },
    { RENDER_MIGRATION_REVIEWED_DATABASE_FINGERPRINT: undefined },
  ]) {
    assert.ok(validateTargetEnvironment({ ...env, ...change }).code);
  }
});

test('commit review distinguishes missing, invalid, mismatched and exact values', () => {
  const env = approvedEnv();
  assert.equal(validateReviewedCommit(env).deployCommit, 'a'.repeat(40));
  assert.equal(validateReviewedCommit({ ...env, RENDER_MIGRATION_REVIEWED_COMMIT: undefined }).code, 'REVIEW_COMMIT_MISSING');
  assert.equal(validateReviewedCommit({ ...env, RENDER_MIGRATION_REVIEWED_COMMIT: 'short' }).code, 'REVIEW_COMMIT_INVALID');
  assert.equal(validateReviewedCommit({ ...env, RENDER_MIGRATION_REVIEWED_COMMIT: 'b'.repeat(40) }).code, 'REVIEW_COMMIT_MISMATCH');
});

test('migration status accepts only clean or explicitly named pending state', () => {
  assert.equal(classifyMigrationStatus(0, 'Database schema is up to date').state, 'up_to_date');
  assert.deepEqual(
    classifyMigrationStatus(1, 'Following migrations have not yet been applied:\n20261228180000_attendance_office_geofences'),
    { state: 'pending', names: ['20261228180000_attendance_office_geofences'] },
  );
  assert.equal(classifyMigrationStatus(1, 'No migration found in database').state, 'uninitialized');
  assert.equal(classifyMigrationStatus(1, 'A failed migration was detected').state, 'failed_or_divergent');
  assert.equal(classifyMigrationStatus(1, 'some unrecognized output').state, 'unrecognized');
});

test('Prisma failure details suppress raw output and connection strings', () => {
  const result = safePrismaRunFailure(1, 'Error P1001 at postgresql://user:secret@host/db');
  assert.match(result.message, /Prisma P1001/);
  assert.doesNotMatch(result.message, /secret|postgresql:\/\//);
});
