import { z } from 'zod';

const optional = <T extends z.ZodType>(schema: T) => z.preprocess(
  (value) => typeof value === 'string' && value.trim() === '' ? undefined : value,
  schema.optional(),
);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DEPLOYMENT_ENV: optional(z.enum(['staging', 'production'])),
  API_PORT: z.coerce.number().int().positive().default(4000),
  PORT: z.coerce.number().int().positive().default(4000),
  API_HOST: z.string().default('0.0.0.0'),
  API_BEHIND_LOCAL_PROXY: optional(z.enum(['true', 'false'])),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  AUTH_COOKIE_SAME_SITE: optional(z.enum(['lax', 'strict', 'none'])),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required').refine((value) => {
    try {
      const url = new URL(value);
      return (url.protocol === 'postgres:' || url.protocol === 'postgresql:') && Boolean(url.hostname) && url.pathname.replace(/^\/+/, '').length > 0;
    } catch {
      return false;
    }
  }, 'must be a valid PostgreSQL connection URL'),
  DATABASE_CONNECT_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  DATABASE_CONNECT_RETRY_BASE_MS: z.coerce.number().int().min(100).max(30_000).default(1_000),
  READINESS_CACHE_TTL_MS: z.coerce.number().int().min(5_000).max(10_000).default(5_000),
  READINESS_DEPENDENCY_TIMEOUT_MS: z.coerce.number().int().min(100).max(5_000).default(1_500),
  ATTENDANCE_STALE_PUNCH_AUTO_CLOSE_ENABLED: z.enum(['true', 'false']).default('false'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  LOG_LEVEL: z.string().default('info'),
  PAYMENT_PROVIDER_MODE: z.enum(['sandbox', 'payu', 'disabled']).default('sandbox'),
  PAYU_ENV: z.enum(['test', 'production']).default('test'),
  PAYU_MERCHANT_KEY: optional(z.string().min(1)),
  PAYU_MERCHANT_SALT: optional(z.string().min(1)),
  PAYU_PAYMENT_URL: optional(z.string().url()),
  PAYU_VERIFY_PAYMENT_URL: optional(z.string().url()),
  PAYU_SUCCESS_URL: optional(z.string().url()),
  PAYU_FAILURE_URL: optional(z.string().url()),
  PAYU_WEBHOOK_URL: optional(z.string().url()),
  PAYMENT_WEBHOOK_SECRET: optional(z.string().min(32)),
  ORDER_ACCESS_SECRET: optional(z.string().min(32)),
  PUBLIC_APP_URL: optional(z.string().url()),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(500).max(60000).default(3000),
  PAYMENT_GRACE_PERIOD_DAYS: z.coerce.number().int().min(0).max(30).default(7),
  EMAIL_PROVIDER_URL: optional(z.string().url()),
  EMAIL_PROVIDER_API_KEY: optional(z.string().min(1)),
  APP_URL: optional(z.string().url()),
  SMTP_HOST: optional(z.string().min(1)),
  SMTP_PORT: optional(z.coerce.number().int().min(1).max(65535)),
  SMTP_SECURE: optional(z.enum(['true', 'false', '1', '0'])),
  SMTP_USER: optional(z.string().min(1)),
  SMTP_PASSWORD: optional(z.string().min(1)),
  SMTP_FROM_EMAIL: optional(z.string().email()),
  SMTP_FROM_NAME: optional(z.string().min(1).max(120)),
  FILE_STORAGE_ENCRYPTION_KEY: optional(z.string().regex(/^[a-fA-F0-9]{64}$/, 'must be 64 hex characters')),
  STORAGE_PROVIDER: z.enum(['postgres', 'r2', 'cloudinary']).default('postgres'),
  CLOUDINARY_CLOUD_NAME: optional(z.string().min(1)),
  CLOUDINARY_API_KEY: optional(z.string().min(1)),
  CLOUDINARY_API_SECRET: optional(z.string().min(1)),
  CLOUDINARY_SECURE: z.enum(['true', 'false']).default('true'),
  R2_ACCOUNT_ID: optional(z.string().min(1)),
  R2_ACCESS_KEY_ID: optional(z.string().min(1)),
  R2_SECRET_ACCESS_KEY: optional(z.string().min(1)),
  R2_BUCKET_NAME: optional(z.string().min(1)),
  R2_ENDPOINT: optional(z.string().url().refine((value) => new URL(value).protocol === 'https:', 'must use HTTPS')),
  R2_PUBLIC_BASE_URL: optional(z.string().url().refine((value) => new URL(value).protocol === 'https:', 'must use HTTPS')),
  STORAGE_REGION: z.string().default('auto'),
  DOCUMENT_MAX_FILE_SIZE_MB: z.coerce.number().int().min(1).max(50).default(5),
  FILE_UPLOAD_LIMITS_JSON: optional(z.string().refine((value) => {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) && Object.entries(parsed).every(([category, size]) => /^[a-z0-9-]{1,50}$/.test(category) && typeof size === 'number' && Number.isInteger(size) && size >= 1 && size <= 50);
    } catch { return false; }
  }, 'must be JSON mapping file categories to whole-number MB limits from 1 to 50')),
  AI_PROVIDER_URL: optional(z.string().url()),
  AI_PROVIDER_API_KEY: optional(z.string().min(1)),
  AI_PROVIDER_MODEL: optional(z.string().min(1)),
}).superRefine((env, context) => {
  const hasEmailProviderUrl = Boolean(env.EMAIL_PROVIDER_URL);
  const hasEmailProviderKey = Boolean(env.EMAIL_PROVIDER_API_KEY);
  const smtpParts = [env.SMTP_HOST, env.SMTP_PORT, env.SMTP_FROM_EMAIL].filter(Boolean).length;
  const hasSmtp = smtpParts === 3;
  if (smtpParts !== 0 && !hasSmtp) context.addIssue({ code: z.ZodIssueCode.custom, path: ['SMTP_HOST'], message: 'SMTP_HOST, SMTP_PORT, and SMTP_FROM_EMAIL must be configured together' });
  if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['SMTP_USER'], message: 'SMTP_USER and SMTP_PASSWORD must be configured together' });
  if (hasSmtp && (!env.SMTP_USER || !env.SMTP_PASSWORD)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['SMTP_USER'], message: 'SMTP_USER and SMTP_PASSWORD are required by the SMTP transport' });
  if (hasSmtp && env.SMTP_PORT === 25) context.addIssue({ code: z.ZodIssueCode.custom, path: ['SMTP_PORT'], message: 'port 25 is not supported; use a provider-supported submission port' });
  if (hasSmtp && env.SMTP_PORT === 465 && !['true', '1'].includes(env.SMTP_SECURE ?? 'false')) context.addIssue({ code: z.ZodIssueCode.custom, path: ['SMTP_SECURE'], message: 'must be true for SMTP port 465' });
  if (hasSmtp && env.SMTP_PORT === 587 && ['true', '1'].includes(env.SMTP_SECURE ?? 'false')) context.addIssue({ code: z.ZodIssueCode.custom, path: ['SMTP_SECURE'], message: 'must be false for STARTTLS SMTP port 587' });
  if (hasEmailProviderUrl !== hasEmailProviderKey) {
    const missingField = hasEmailProviderUrl ? 'EMAIL_PROVIDER_API_KEY' : 'EMAIL_PROVIDER_URL';
    context.addIssue({ code: z.ZodIssueCode.custom, path: [missingField], message: 'must be configured together with the other email provider setting' });
  }
  if (env.PAYU_ENV === 'production' && env.NODE_ENV !== 'production') {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['PAYU_ENV'], message: 'production PayU endpoints can only be used when NODE_ENV=production' });
  }
  if (env.DEPLOYMENT_ENV && env.NODE_ENV !== 'production') {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['DEPLOYMENT_ENV'], message: 'DEPLOYMENT_ENV can only be set when NODE_ENV=production' });
  }
  if (env.NODE_ENV === 'production') {
    // The live VPS needs this: nginx on the same server reaches the API on loopback,
    // so the API port stays closed to the internet (deploy/vps/install.sh).
    const loopbackAllowed = env.API_BEHIND_LOCAL_PROXY === 'true' && env.API_HOST === '127.0.0.1';
    if (env.API_HOST !== '0.0.0.0' && !loopbackAllowed) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['API_HOST'], message: 'must be 0.0.0.0 in production so Render can reach the API' });
    }
    if (!env.DEPLOYMENT_ENV) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['DEPLOYMENT_ENV'], message: 'must explicitly identify staging or production when NODE_ENV=production' });
    }
    if (!env.PAYMENT_PROVIDER_MODE || env.PAYMENT_PROVIDER_MODE === 'sandbox') {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['PAYMENT_PROVIDER_MODE'], message: 'must be explicitly set to payu or disabled in production; sandbox mode is not allowed' });
    }
    if (env.DEPLOYMENT_ENV === 'production' && env.PAYMENT_PROVIDER_MODE === 'payu' && env.PAYU_ENV !== 'production') {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['PAYU_ENV'], message: 'must be explicitly set to production for live PayU in the production deployment' });
    }
    if (env.DEPLOYMENT_ENV === 'staging' && env.PAYMENT_PROVIDER_MODE === 'payu' && env.PAYU_ENV !== 'test') {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['PAYU_ENV'], message: 'must be test for PayU in the staging deployment' });
    }
  }
  const r2Fields = [env.R2_ACCOUNT_ID, env.R2_ACCESS_KEY_ID, env.R2_SECRET_ACCESS_KEY, env.R2_BUCKET_NAME, env.R2_ENDPOINT];
  if (env.STORAGE_PROVIDER === 'r2' && r2Fields.some((value) => !value)) {
    for (const field of ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME', 'R2_ENDPOINT'] as const) {
      if (!env[field]) context.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: `is required when STORAGE_PROVIDER=r2` });
    }
  }
  if (env.NODE_ENV === 'production' && env.STORAGE_PROVIDER === 'cloudinary') {
    for (const field of ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'] as const) {
      if (!env[field]) context.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: 'is required in production when STORAGE_PROVIDER=cloudinary' });
    }
    if (env.CLOUDINARY_SECURE !== 'true') context.addIssue({ code: z.ZodIssueCode.custom, path: ['CLOUDINARY_SECURE'], message: 'must be true in production' });
  }
  const hasCompleteCloudinaryCredentials = Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);
  if (hasCompleteCloudinaryCredentials && env.STORAGE_PROVIDER !== 'cloudinary') {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['STORAGE_PROVIDER'], message: 'must be explicitly set to cloudinary when Cloudinary credentials are configured; refusing a silent PostgreSQL fallback' });
  }
  if (env.NODE_ENV === 'production') {
    if (!env.FILE_STORAGE_ENCRYPTION_KEY) context.addIssue({ code: z.ZodIssueCode.custom, path: ['FILE_STORAGE_ENCRYPTION_KEY'], message: 'is required in production for encrypted application data' });
  } else if (env.NODE_ENV !== 'test' && env.STORAGE_PROVIDER === 'postgres' && !env.FILE_STORAGE_ENCRYPTION_KEY) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['FILE_STORAGE_ENCRYPTION_KEY'], message: 'is required when STORAGE_PROVIDER=postgres for encrypted uploads' });
  }
  if (env.PAYMENT_PROVIDER_MODE === 'payu') {
    for (const field of ['PAYU_MERCHANT_KEY', 'PAYU_MERCHANT_SALT', 'PAYU_SUCCESS_URL', 'PAYU_FAILURE_URL', 'PUBLIC_APP_URL'] as const) {
      if (!env[field]) context.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: 'is required when PAYMENT_PROVIDER_MODE=payu' });
    }
  }
  const aiFields = [env.AI_PROVIDER_URL, env.AI_PROVIDER_API_KEY, env.AI_PROVIDER_MODEL].filter(Boolean).length;
  if (aiFields !== 0 && aiFields !== 3) context.addIssue({ code: z.ZodIssueCode.custom, path: ['AI_PROVIDER_URL'], message: 'AI_PROVIDER_URL, AI_PROVIDER_API_KEY, and AI_PROVIDER_MODEL must be configured together' });
});

export type Env = z.infer<typeof envSchema>;

/** A safe-to-log validation failure: includes field names and messages, never values. */
export class EnvValidationError extends Error {
  readonly issues: Array<{ variable: string; message: string }>;

  constructor(issues: Array<{ variable: string; message: string }>, safeMessage?: string) {
    super(safeMessage ?? `Invalid environment configuration: ${issues.map(({ variable, message }) => `${variable}: ${message}`).join('; ')}`);
    this.name = 'EnvValidationError';
    this.issues = issues;
  }
}

export function validateEnv(env: NodeJS.ProcessEnv): Env {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => ({
      variable: issue.path.join('.') || 'environment',
      // Zod's enum errors may include the supplied value. Keep diagnostics
      // actionable without ever echoing the configured value to logs.
      message: issue.code === 'invalid_value'
        ? `must be a valid value for ${issue.path.join('.')}`
        : issue.message,
    }));
    throw new EnvValidationError(issues);
  }
  if (result.data.NODE_ENV === 'production') {
    if (!env.CORS_ORIGIN?.trim()) {
      throw new EnvValidationError([{ variable: 'CORS_ORIGIN', message: 'must explicitly list trusted production frontend origins' }], 'Invalid environment configuration: CORS_ORIGIN must explicitly list trusted production frontend origins');
    }
    if (!env.AUTH_COOKIE_SAME_SITE) {
      throw new EnvValidationError([{ variable: 'AUTH_COOKIE_SAME_SITE', message: 'must be explicitly set to lax, strict, or none in production' }], 'Invalid environment configuration: AUTH_COOKIE_SAME_SITE must be explicitly set to lax, strict, or none in production');
    }
    const origins = result.data.CORS_ORIGIN.split(',').map((origin) => origin.trim());
    if (origins.some((origin) => {
      try {
        const parsed = new URL(origin);
        return parsed.protocol !== 'https:' || parsed.origin !== origin || parsed.username !== '' || parsed.password !== '';
      } catch {
        return true;
      }
    })) {
      throw new EnvValidationError([{ variable: 'CORS_ORIGIN', message: 'production CORS_ORIGIN values must be exact HTTPS origins without paths or wildcards' }], 'Invalid environment configuration: production CORS_ORIGIN values must be exact HTTPS origins without paths or wildcards');
    }
    for (const field of ['PUBLIC_APP_URL', 'APP_URL', 'EMAIL_PROVIDER_URL', 'PAYU_SUCCESS_URL', 'PAYU_FAILURE_URL'] as const) {
      const value = result.data[field];
      if (!value) continue;
      try {
        const parsed = new URL(value);
        if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') throw new Error();
      } catch {
        throw new EnvValidationError([{ variable: field, message: `${field} must use HTTPS and must not contain embedded credentials in production` }], `Invalid environment configuration: ${field} must use HTTPS and must not contain embedded credentials in production`);
      }
    }
  }
  return result.data;
}
