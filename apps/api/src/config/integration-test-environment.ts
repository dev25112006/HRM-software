import { config } from 'dotenv';
import { existsSync } from 'node:fs';

const LOCAL_DATABASE_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export type IntegrationTestEnvironmentOptions = {
  env?: NodeJS.ProcessEnv;
  testEnvPath: string;
  fallbackEnvPath: string;
};

/** Load a dedicated test URL before any integration-test database preflight. */
export function loadIntegrationTestEnvironment({
  env = process.env,
  testEnvPath,
  fallbackEnvPath,
}: IntegrationTestEnvironmentOptions): void {
  // PowerShell can export an empty variable. dotenv treats that as already set
  // and will not fill it, so remove only the empty DB setting before loading.
  if (!env.DATABASE_URL?.trim()) delete env.DATABASE_URL;

  if (!env.DATABASE_URL && existsSync(testEnvPath)) {
    config({ path: testEnvPath, processEnv: env as Record<string, string> });
  }

  if (!env.DATABASE_URL) {
    throw new Error(
      'E2E preflight: DATABASE_URL is required. Set it in the repository .env.test or process environment to a dedicated local hrm_dev database; production URLs are refused.',
    );
  }

  // Keep existing project configuration available for non-DB settings. dotenv
  // does not override a test URL loaded above or an explicitly supplied value.
  if (existsSync(fallbackEnvPath)) {
    config({ path: fallbackEnvPath, processEnv: env as Record<string, string> });
  }

  let databaseUrl: URL;
  try {
    databaseUrl = new URL(env.DATABASE_URL);
  } catch {
    throw new Error('E2E preflight: DATABASE_URL must be a valid PostgreSQL URL for local hrm_dev.');
  }

  const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\/+/, ''));
  if (!LOCAL_DATABASE_HOSTS.has(databaseUrl.hostname) || databaseName !== 'hrm_dev') {
    throw new Error('E2E preflight: refusing non-local database access; integration tests require local hrm_dev.');
  }
}
