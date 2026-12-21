import { createHash, timingSafeEqual, X509Certificate } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { isIP } from 'node:net';

export const STAGING_DATABASE_NAME = 'postgres';
export const PLATFORM_BOOTSTRAP_MARKER = 'staging.platform-admin-bootstrap.v1';

export class StagingSafetyError extends Error {}

export function assertStagingTarget(env: NodeJS.ProcessEnv): URL {
  if (env.NODE_ENV !== 'production' || env.DEPLOYMENT_ENV !== 'staging') {
    throw new StagingSafetyError('Staging commands require NODE_ENV=production and DEPLOYMENT_ENV=staging.');
  }
  const configuredHost = env.STAGING_DATABASE_HOST;
  const expectedHost = configuredHost?.toLowerCase();
  if (!configuredHost || configuredHost !== configuredHost.trim() || !expectedHost) throw new StagingSafetyError('STAGING_DATABASE_HOST must match the verified new staging database host.');
  if (!env.DATABASE_URL || env.DATABASE_URL !== env.DATABASE_URL.trim() || /[\u0000-\u0020\u007f\\]/.test(env.DATABASE_URL) || env.DATABASE_URL.includes('#')) {
    throw new StagingSafetyError('DATABASE_URL is required and must use a canonical encoded URI without whitespace, controls, backslashes, or fragments.');
  }
  let target: URL;
  try {
    target = new URL(env.DATABASE_URL);
  } catch {
    throw new StagingSafetyError('DATABASE_URL is invalid.');
  }
  let databaseName: string;
  try {
    databaseName = decodeURIComponent(target.pathname.replace(/^\/+/, ''));
  } catch {
    throw new StagingSafetyError('DATABASE_URL contains an invalid encoded database name.');
  }
  if (!['postgres:', 'postgresql:'].includes(target.protocol)) throw new StagingSafetyError('Staging commands require PostgreSQL.');
  if (target.hash) throw new StagingSafetyError('DATABASE_URL must not contain a fragment.');
  const rawAuthority = env.DATABASE_URL.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i)?.[1];
  const rawHostPort = rawAuthority?.slice((rawAuthority.lastIndexOf('@') + 1));
  const validDnsHost = (host: string) => host.length <= 253 && host.includes('.') && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(host) && isIP(host) === 0;
  const parsedHostPort = `${target.hostname}${target.port ? `:${target.port}` : ''}`;
  if (!rawHostPort || rawHostPort.includes('%') || rawHostPort.includes(',') || rawHostPort.includes('[') || rawHostPort.includes('\\') || rawHostPort.toLowerCase() !== parsedHostPort.toLowerCase() || !validDnsHost(target.hostname)) {
    throw new StagingSafetyError('DATABASE_URL must use one unescaped DNS hostname, not an IP, socket, or host list.');
  }
  if (!validDnsHost(expectedHost) || expectedHost.endsWith('.') || target.hostname.toLowerCase() !== expectedHost) {
    throw new StagingSafetyError('DATABASE_URL host does not match the pinned staging DNS hostname.');
  }
  if (/(^|[-.])prod(uction)?($|[-.])/i.test(target.hostname)) throw new StagingSafetyError('Staging commands reject production-like database hosts.');
  let actualUser: string;
  let decodedPassword: string;
  try {
    actualUser = decodeURIComponent(target.username);
    decodedPassword = decodeURIComponent(target.password);
  } catch {
    throw new StagingSafetyError('DATABASE_URL contains invalidly encoded database credentials.');
  }
  if (!actualUser || !decodedPassword) throw new StagingSafetyError('DATABASE_URL must contain the unique staging database credentials.');
  const expectedUser = env.STAGING_DATABASE_USER ?? '';
  if (!expectedUser || actualUser !== expectedUser) {
    throw new StagingSafetyError('DATABASE_URL username does not match the pinned staging database user.');
  }
  const portSetting = env.STAGING_DATABASE_PORT ?? '';
  const expectedPort = Number(portSetting);
  const actualPort = Number(target.port);
  if (!/^[1-9][0-9]{0,4}$/.test(portSetting) || !target.port || !Number.isInteger(expectedPort) || expectedPort > 65535 || actualPort !== expectedPort) {
    throw new StagingSafetyError('DATABASE_URL port does not match the pinned STAGING_DATABASE_PORT.');
  }
  if (/prod|production|hrm_dev/i.test(databaseName)) throw new StagingSafetyError('Staging commands reject production-like or development database targets.');
  if (databaseName !== STAGING_DATABASE_NAME) throw new StagingSafetyError(`Database name must be exactly ${STAGING_DATABASE_NAME}.`);
  const query = new URLSearchParams(target.search);
  const allowedParameters = new Set(['sslmode', 'sslaccept', 'sslcert', 'schema', 'connect_timeout', 'pool_timeout', 'connection_limit']);
  const seenParameters = new Set<string>();
  for (const key of query.keys()) {
    if (!allowedParameters.has(key)) throw new StagingSafetyError(`DATABASE_URL contains an unsupported connection parameter: ${key}.`);
    if (seenParameters.has(key)) throw new StagingSafetyError(`DATABASE_URL contains a duplicate connection parameter: ${key}.`);
    seenParameters.add(key);
  }
  const oneValue = (key: string) => {
    const values = query.getAll(key);
    if (values.length !== 1 || !values[0]) throw new StagingSafetyError(`DATABASE_URL must contain exactly one ${key} parameter.`);
    return values[0];
  };
  if (oneValue('sslmode').toLowerCase() !== 'require' || oneValue('sslaccept').toLowerCase() !== 'strict') {
    throw new StagingSafetyError('Prisma 6 requires sslmode=require and sslaccept=strict for verified PostgreSQL TLS.');
  }
  const schemaValues = query.getAll('schema');
  if (schemaValues.length > 1 || (schemaValues.length === 1 && schemaValues[0] !== 'public')) {
    throw new StagingSafetyError('Staging commands require the public PostgreSQL schema.');
  }
  const certificatePath = oneValue('sslcert');
  if (!isAbsolute(certificatePath)) throw new StagingSafetyError('DATABASE_URL sslcert must be an absolute path to the staging database CA certificate.');
  const expectedCaHash = env.STAGING_DATABASE_CA_SHA256 ?? '';
  if (!/^[a-f0-9]{64}$/i.test(expectedCaHash)) throw new StagingSafetyError('STAGING_DATABASE_CA_SHA256 must pin the verified provider CA certificate.');
  try {
    if (!statSync(certificatePath).isFile()) throw new Error();
    const certBytes = readFileSync(certificatePath);
    const actualCaHash = createHash('sha256').update(certBytes).digest();
    const expected = Buffer.from(expectedCaHash, 'hex');
    if (!timingSafeEqual(actualCaHash, expected)) throw new Error();
    const cert = new X509Certificate(certBytes);
    const now = Date.now();
    if (!cert.ca || Date.parse(cert.validFrom) > now || Date.parse(cert.validTo) <= now) throw new Error();
  } catch {
    throw new StagingSafetyError('DATABASE_URL sslcert must identify a readable CA certificate file.');
  }
  return target;
}

export function assertBootstrapAuthorization(env: NodeJS.ProcessEnv): void {
  const supplied = env.STAGING_ADMIN_BOOTSTRAP_SECRET ?? '';
  const expectedHash = env.STAGING_ADMIN_BOOTSTRAP_SECRET_SHA256 ?? '';
  if (Buffer.byteLength(supplied, 'utf8') < 32 || supplied.length < 43 || !/^[a-f0-9]{64}$/i.test(expectedHash)) {
    throw new StagingSafetyError('A 32-byte random one-time bootstrap secret and its preconfigured SHA-256 digest are required.');
  }
  const actual = createHash('sha256').update(supplied).digest();
  const expected = Buffer.from(expectedHash, 'hex');
  if (!timingSafeEqual(actual, expected)) throw new StagingSafetyError('Bootstrap authorization is invalid.');
}

export function hashBootstrapSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export function assertDemoAuthorization(env: NodeJS.ProcessEnv): void {
  if (env.STAGING_DEMO_PROVISIONING_ENABLED !== 'YES') {
    throw new StagingSafetyError('Set STAGING_DEMO_PROVISIONING_ENABLED=YES only for the approved staging run.');
  }
}

export function assertSafeBootstrapEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (normalized.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new StagingSafetyError('STAGING_ADMIN_EMAIL must be a valid email address.');
  }
  return normalized;
}
