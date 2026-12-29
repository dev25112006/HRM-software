import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadIntegrationTestEnvironment } from './integration-test-environment';

describe('loadIntegrationTestEnvironment', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'hrm-integration-env-'));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it('loads .env.test before validating DATABASE_URL when the process variable is empty', () => {
    const testEnvPath = join(directory, '.env.test');
    const fallbackEnvPath = join(directory, '.env');
    writeFileSync(testEnvPath, [
      'DATABASE_URL=postgresql://test_user:test_password@127.0.0.1:5432/hrm_dev?schema=public',
      'JWT_SECRET=test-only-secret',
    ].join('\n'));
    writeFileSync(fallbackEnvPath, [
      'DATABASE_URL=postgresql://fallback:must_not_replace@remote.example:5432/production',
      'JWT_SECRET=fallback-secret',
    ].join('\n'));
    const env: NodeJS.ProcessEnv = { DATABASE_URL: '' };

    expect(() => loadIntegrationTestEnvironment({ env, testEnvPath, fallbackEnvPath })).not.toThrow();
    expect(new URL(env.DATABASE_URL!).hostname).toBe('127.0.0.1');
    expect(env.JWT_SECRET).toBe('test-only-secret');
  });

  it('refuses a non-local process URL rather than replacing it with the test file', () => {
    const testEnvPath = join(directory, '.env.test');
    const fallbackEnvPath = join(directory, '.env');
    writeFileSync(testEnvPath, 'DATABASE_URL=postgresql://test:local@127.0.0.1:5432/hrm_dev');
    const env: NodeJS.ProcessEnv = {
      DATABASE_URL: 'postgresql://configured:secret@remote.example:5432/production',
    };

    expect(() => loadIntegrationTestEnvironment({ env, testEnvPath, fallbackEnvPath }))
      .toThrow('refusing non-local database access');
  });

  it('keeps the missing URL error actionable when .env.test is absent', () => {
    const env: NodeJS.ProcessEnv = { DATABASE_URL: '' };

    expect(() => loadIntegrationTestEnvironment({
      env,
      testEnvPath: join(directory, '.env.test'),
      fallbackEnvPath: join(directory, '.env'),
    })).toThrow('Set it in the repository .env.test or process environment');
  });
});
