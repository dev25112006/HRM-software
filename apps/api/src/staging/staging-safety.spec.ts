import { assertBootstrapAuthorization, assertStagingTarget, hashBootstrapSecret, StagingSafetyError } from './staging-safety';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  currentCaCertificate,
  STAGING_TEST_DATABASE_HOST,
  STAGING_TEST_DATABASE_NAME,
  STAGING_TEST_DATABASE_PORT,
  STAGING_TEST_DATABASE_USER,
} from './staging-test-config';

const tempCaDir = mkdtempSync(join(tmpdir(), 'people-pilot-staging-ca-'));
const caPem = currentCaCertificate();
const caPath = join(tempCaDir, 'staging-ca.pem');
writeFileSync(caPath, caPem, { mode: 0o600 });
const testDbPassword = randomBytes(24).toString('hex');
const encodedStagingUsername = encodeURIComponent(STAGING_TEST_DATABASE_USER).replace(/\./g, '%2E');
const urlWith = (change: (url: URL) => void) => {
  const url = new URL(valid().DATABASE_URL);
  change(url);
  return url.toString();
};

afterAll(() => rmSync(tempCaDir, { recursive: true, force: true }));

const valid = () => ({
  NODE_ENV: 'production',
  DEPLOYMENT_ENV: 'staging',
  STAGING_DATABASE_HOST: STAGING_TEST_DATABASE_HOST,
  STAGING_DATABASE_PORT: STAGING_TEST_DATABASE_PORT,
  STAGING_DATABASE_USER: STAGING_TEST_DATABASE_USER,
  STAGING_DATABASE_CA_SHA256: createHash('sha256').update(caPem).digest('hex'),
  DATABASE_URL: `postgresql://${encodedStagingUsername}:${testDbPassword}@${STAGING_TEST_DATABASE_HOST}:${STAGING_TEST_DATABASE_PORT}/${STAGING_TEST_DATABASE_NAME}?sslmode=require&sslaccept=strict&sslcert=${encodeURIComponent(caPath)}`,
});

describe('staging command safety', () => {
  it('accepts only the named staging database at the pinned TLS host', () => {
    const target = assertStagingTarget(valid());
    expect(target.hostname).toBe(STAGING_TEST_DATABASE_HOST);
    expect(target.port).toBe(STAGING_TEST_DATABASE_PORT);
    expect(decodeURIComponent(target.pathname.slice(1))).toBe(STAGING_TEST_DATABASE_NAME);
    expect(decodeURIComponent(target.username)).toBe(STAGING_TEST_DATABASE_USER);
  });

  it('decodes percent-encoded username and password before validating staging identity', () => {
    const env = valid();
    const encodedPassword = encodeURIComponent('test:password@with/reserved%characters');
    env.DATABASE_URL = `postgresql://${encodedStagingUsername}:${encodedPassword}@${STAGING_TEST_DATABASE_HOST}:${STAGING_TEST_DATABASE_PORT}/${STAGING_TEST_DATABASE_NAME}?sslmode=require&sslaccept=strict&sslcert=${encodeURIComponent(caPath)}`;

    expect(assertStagingTarget(env).hostname).toBe(STAGING_TEST_DATABASE_HOST);
  });

  it('rejects malformed percent encoding in database credentials', () => {
    const env = valid();
    env.DATABASE_URL = env.DATABASE_URL.replace(
      `${encodedStagingUsername}:${testDbPassword}@`,
      `${encodedStagingUsername}:bad%ZZ@`,
    );

    expect(() => assertStagingTarget(env)).toThrow('invalidly encoded database credentials');
  });

  it.each([
    { NODE_ENV: 'production', DEPLOYMENT_ENV: 'production' },
    { STAGING_DATABASE_HOST: ` ${STAGING_TEST_DATABASE_HOST} ` },
    { STAGING_DATABASE_USER: 'wrong-user' },
    { DATABASE_URL: urlWith((url) => { url.username = 'postgres.otheruser'; }) },
    { DATABASE_URL: urlWith((url) => { url.port = ''; }) },
    { DATABASE_URL: urlWith((url) => { url.pathname = '/hrm_dev'; }) },
    { DATABASE_URL: urlWith((url) => { url.hostname = 'other-db.example.net'; }) },
    { DATABASE_URL: urlWith((url) => { url.searchParams.set('sslmode', 'verify-full'); }) },
    { DATABASE_URL: urlWith((url) => { url.searchParams.set('sslaccept', 'accept_invalid_certs'); }) },
    { DATABASE_URL: urlWith((url) => { url.searchParams.set('host', '/var/run/postgresql'); }) },
    { DATABASE_URL: urlWith((url) => { url.searchParams.append('sslaccept', 'accept_invalid_certs'); }) },
    { DATABASE_URL: urlWith((url) => { url.port = '5433'; }) },
    { DATABASE_URL: valid().DATABASE_URL.replace('/postgres?', '/%68rm_dev?') },
  ])('rejects an unsafe or unverified target', (override) => {
    expect(() => assertStagingTarget({ ...valid(), ...override })).toThrow(StagingSafetyError);
  });

  it('rejects a malformed CA file before constructing a database client', () => {
    const badCaPath = join(tempCaDir, 'not-a-ca.pem');
    writeFileSync(badCaPath, 'not a certificate');
    const url = new URL(valid().DATABASE_URL);
    url.searchParams.set('sslcert', badCaPath);
    expect(() => assertStagingTarget({ ...valid(), DATABASE_URL: url.toString() })).toThrow('readable CA certificate');
  });

  it('rejects a CA file that does not match the separately pinned certificate digest', () => {
    expect(() => assertStagingTarget({ ...valid(), STAGING_DATABASE_CA_SHA256: randomBytes(32).toString('hex') })).toThrow('readable CA certificate');
  });

  it('compares explicit bootstrap authorization in constant time', () => {
    const secret = randomBytes(48).toString('base64url');
    expect(() => assertBootstrapAuthorization({ STAGING_ADMIN_BOOTSTRAP_SECRET: secret, STAGING_ADMIN_BOOTSTRAP_SECRET_SHA256: hashBootstrapSecret(secret) })).not.toThrow();
    expect(() => assertBootstrapAuthorization({ STAGING_ADMIN_BOOTSTRAP_SECRET: secret, STAGING_ADMIN_BOOTSTRAP_SECRET_SHA256: hashBootstrapSecret('a-different-one-time-secret-value') })).toThrow(StagingSafetyError);
  });
});
