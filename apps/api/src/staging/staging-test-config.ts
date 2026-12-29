import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rootCertificates } from 'node:tls';

export const STAGING_TEST_DATABASE_HOST = 'aws-0-eu-central-1.pooler.supabase.com';
export const STAGING_TEST_DATABASE_PORT = '5432';
export const STAGING_TEST_DATABASE_NAME = 'postgres';
export const STAGING_TEST_DATABASE_USER = 'postgres.txcgqchklkwcxrrkmyyu';

export function makeStagingTestEnvironment() {
  const directory = mkdtempSync(join(tmpdir(), 'people-pilot-staging-test-'));
  const ca = currentCaCertificate();
  const caPath = join(directory, 'staging-ca.pem');
  writeFileSync(caPath, ca, { mode: 0o600 });
  const encodedUsername = encodeURIComponent(STAGING_TEST_DATABASE_USER).replace(/\./g, '%2E');
  const encodedPassword = encodeURIComponent(randomBytes(24).toString('hex'));
  const env = {
    NODE_ENV: 'production',
    DEPLOYMENT_ENV: 'staging',
    STAGING_DATABASE_HOST: STAGING_TEST_DATABASE_HOST,
    STAGING_DATABASE_PORT: STAGING_TEST_DATABASE_PORT,
    STAGING_DATABASE_USER: STAGING_TEST_DATABASE_USER,
    STAGING_DATABASE_CA_SHA256: createHash('sha256').update(ca).digest('hex'),
    DATABASE_URL: `postgresql://${encodedUsername}:${encodedPassword}@${STAGING_TEST_DATABASE_HOST}:${STAGING_TEST_DATABASE_PORT}/${STAGING_TEST_DATABASE_NAME}?sslmode=require&sslaccept=strict&sslcert=${encodeURIComponent(caPath)}`,
  };
  return { env, cleanup: () => rmSync(directory, { recursive: true, force: true }) };
}

export function currentCaCertificate(): string {
  const now = Date.now();
  const ca = rootCertificates.find((certificate) => {
    try {
      const parsed = new X509Certificate(certificate);
      return parsed.ca && Date.parse(parsed.validFrom) <= now && Date.parse(parsed.validTo) > now;
    } catch { return false; }
  });
  if (!ca) throw new Error('No trusted CA available for staging configuration tests');
  return ca;
}
