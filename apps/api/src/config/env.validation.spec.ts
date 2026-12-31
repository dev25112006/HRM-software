import { EnvValidationError, validateEnv } from './env.validation';

const productionEnv = {
  NODE_ENV: 'production',
  DEPLOYMENT_ENV: 'production',
  PAYMENT_PROVIDER_MODE: 'disabled',
  DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
  JWT_SECRET: 'test-only-secret-value-with-at-least-32-chars',
  FILE_STORAGE_ENCRYPTION_KEY: 'a'.repeat(64),
  CORS_ORIGIN: 'https://app.example.invalid',
  AUTH_COOKIE_SAME_SITE: 'lax',
  EMAIL_PROVIDER_URL: 'https://mailer.example.invalid/send',
  EMAIL_PROVIDER_API_KEY: 'test-only-provider-key',
};

describe('production environment security configuration', () => {
  it('requires a valid PostgreSQL DATABASE_URL and bounds startup retry settings', () => {
    expect(() => validateEnv({ NODE_ENV: 'test', JWT_SECRET: productionEnv.JWT_SECRET })).toThrow('DATABASE_URL:');
    expect(() => validateEnv({ NODE_ENV: 'test', JWT_SECRET: productionEnv.JWT_SECRET, DATABASE_URL: 'https://db.example.invalid/app' })).toThrow('must be a valid PostgreSQL connection URL');
    expect(validateEnv({ NODE_ENV: 'test', JWT_SECRET: productionEnv.JWT_SECRET, DATABASE_URL: productionEnv.DATABASE_URL })).toMatchObject({
      DATABASE_CONNECT_MAX_ATTEMPTS: 5,
      DATABASE_CONNECT_RETRY_BASE_MS: 1000,
      ATTENDANCE_STALE_PUNCH_AUTO_CLOSE_ENABLED: 'false',
    });
    expect(validateEnv({ NODE_ENV: 'test', JWT_SECRET: productionEnv.JWT_SECRET, DATABASE_URL: productionEnv.DATABASE_URL, ATTENDANCE_STALE_PUNCH_AUTO_CLOSE_ENABLED: 'true' }).ATTENDANCE_STALE_PUNCH_AUTO_CLOSE_ENABLED).toBe('true');
    expect(() => validateEnv({ NODE_ENV: 'test', JWT_SECRET: productionEnv.JWT_SECRET, DATABASE_URL: productionEnv.DATABASE_URL, ATTENDANCE_STALE_PUNCH_AUTO_CLOSE_ENABLED: 'yes' })).toThrow('ATTENDANCE_STALE_PUNCH_AUTO_CLOSE_ENABLED');
    expect(() => validateEnv({ NODE_ENV: 'test', JWT_SECRET: productionEnv.JWT_SECRET, DATABASE_URL: productionEnv.DATABASE_URL, DATABASE_CONNECT_MAX_ATTEMPTS: '11' })).toThrow('DATABASE_CONNECT_MAX_ATTEMPTS');
  });

  it('reports invalid variable names without echoing configured values', () => {
    const secretValue = 'do-not-log-this-value';
    try {
      validateEnv({
        ...productionEnv,
        PAYMENT_PROVIDER_MODE: secretValue,
      });
      throw new Error('Expected environment validation to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      expect((error as EnvValidationError).issues).toContainEqual({
        variable: 'PAYMENT_PROVIDER_MODE',
        message: 'must be a valid value for PAYMENT_PROVIDER_MODE',
      });
      expect((error as Error).message).toContain('PAYMENT_PROVIDER_MODE');
      expect((error as Error).message).not.toContain(secretValue);
    }
  });

  it('requires secure Cloudinary configuration in production but keeps missing development setup optional', () => {
    const development = { NODE_ENV: 'development', DATABASE_URL: productionEnv.DATABASE_URL, JWT_SECRET: productionEnv.JWT_SECRET, STORAGE_PROVIDER: 'cloudinary' };
    expect(() => validateEnv(development)).not.toThrow();
    const cloudinaryProduction = { ...productionEnv, STORAGE_PROVIDER: 'cloudinary' };
    expect(() => validateEnv(cloudinaryProduction)).toThrow('CLOUDINARY_CLOUD_NAME: is required in production');
    const configured = { ...cloudinaryProduction, CLOUDINARY_CLOUD_NAME: 'test-cloud', CLOUDINARY_API_KEY: 'test-key', CLOUDINARY_API_SECRET: 'test-secret', CLOUDINARY_SECURE: 'true' };
    expect(() => validateEnv(configured)).not.toThrow();
    expect(() => validateEnv({ ...configured, CLOUDINARY_SECURE: 'false' })).toThrow('CLOUDINARY_SECURE: must be true in production');
    expect(() => validateEnv({ NODE_ENV: 'development', DATABASE_URL: productionEnv.DATABASE_URL, JWT_SECRET: productionEnv.JWT_SECRET, CLOUDINARY_CLOUD_NAME: 'test-cloud', CLOUDINARY_API_KEY: 'test-key', CLOUDINARY_API_SECRET: 'test-secret' })).toThrow('STORAGE_PROVIDER: must be explicitly set to cloudinary');
  });

  it('requires complete private R2 configuration when R2 storage is selected', () => {
    const base = { NODE_ENV: 'development', DATABASE_URL: productionEnv.DATABASE_URL, JWT_SECRET: productionEnv.JWT_SECRET, STORAGE_PROVIDER: 'r2' };
    expect(() => validateEnv(base)).toThrow('R2_ACCOUNT_ID: is required when STORAGE_PROVIDER=r2');
    expect(() => validateEnv({ ...base, R2_ACCOUNT_ID: 'account', R2_ACCESS_KEY_ID: 'access', R2_SECRET_ACCESS_KEY: 'secret', R2_BUCKET_NAME: 'private-files', R2_ENDPOINT: 'https://account.r2.cloudflarestorage.com' })).not.toThrow();
    expect(() => validateEnv({ ...base, R2_ACCOUNT_ID: 'account', R2_ACCESS_KEY_ID: 'access', R2_SECRET_ACCESS_KEY: 'secret', R2_BUCKET_NAME: 'private-files', R2_ENDPOINT: 'http://account.r2.cloudflarestorage.com' })).toThrow('R2_ENDPOINT: must use HTTPS');
  });

  it('treats blank optional settings in copied env templates as unset', () => {
    expect(() => validateEnv({
      NODE_ENV: 'development',
      DATABASE_URL: productionEnv.DATABASE_URL,
      JWT_SECRET: productionEnv.JWT_SECRET,
      FILE_STORAGE_ENCRYPTION_KEY: productionEnv.FILE_STORAGE_ENCRYPTION_KEY,
      AUTH_COOKIE_SAME_SITE: '',
      EMAIL_PROVIDER_URL: '',
      EMAIL_PROVIDER_API_KEY: '',
      PAYU_MERCHANT_KEY: '',
      PAYU_MERCHANT_SALT: '',
      AI_PROVIDER_URL: '',
      AI_PROVIDER_API_KEY: '',
      AI_PROVIDER_MODEL: '',
    })).not.toThrow();
  });

  it('requires an explicit deployment stage and payment mode in production', () => {
    expect(() => validateEnv({ ...productionEnv, DEPLOYMENT_ENV: undefined })).toThrow('DEPLOYMENT_ENV: must explicitly identify staging or production');
    expect(() => validateEnv({ ...productionEnv, PAYMENT_PROVIDER_MODE: undefined })).toThrow('PAYMENT_PROVIDER_MODE: must be explicitly set to payu or disabled');
    expect(() => validateEnv({ ...productionEnv, PAYMENT_PROVIDER_MODE: 'sandbox' })).toThrow('sandbox mode is not allowed');
  });

  it('rejects loopback API binding in production', () => {
    expect(() => validateEnv({ ...productionEnv, API_HOST: '127.0.0.1' })).toThrow('API_HOST: must be 0.0.0.0 in production so Render can reach the API');
  });

  it('allows loopback API binding only when a local reverse proxy is declared', () => {
    expect(() => validateEnv({ ...productionEnv, API_HOST: '127.0.0.1', API_BEHIND_LOCAL_PROXY: 'true' })).not.toThrow();
    expect(() => validateEnv({ ...productionEnv, API_HOST: '10.0.0.5', API_BEHIND_LOCAL_PROXY: 'true' })).toThrow('API_HOST');
  });

  it('requires live PayU in production and test PayU in staging', () => {
    const livePayu = { ...productionEnv, PAYMENT_PROVIDER_MODE: 'payu', PAYU_ENV: 'test', PAYU_MERCHANT_KEY: 'key', PAYU_MERCHANT_SALT: 'salt', PAYU_SUCCESS_URL: 'https://api.example.invalid/return', PAYU_FAILURE_URL: 'https://api.example.invalid/return', PUBLIC_APP_URL: 'https://app.example.invalid' };
    expect(() => validateEnv(livePayu)).toThrow('PAYU_ENV: must be explicitly set to production for live PayU');
    expect(() => validateEnv({ ...livePayu, DEPLOYMENT_ENV: 'staging', PAYU_ENV: 'production' })).toThrow('PAYU_ENV: must be test for PayU in the staging deployment');
    expect(() => validateEnv({ ...livePayu, PAYU_ENV: 'production' })).not.toThrow();
    expect(() => validateEnv({ ...livePayu, DEPLOYMENT_ENV: 'staging' })).not.toThrow();
  });

  it('allows tenant Google App Password configuration without global SMTP credentials in production', () => {
    const { EMAIL_PROVIDER_URL: _url, EMAIL_PROVIDER_API_KEY: _key, ...tenantEmailEnv } = productionEnv;
    expect(() => validateEnv(tenantEmailEnv)).not.toThrow();
  });
  it('rejects a production PayU environment outside production', () => {
    expect(() => validateEnv({
      NODE_ENV: 'development',
      DATABASE_URL: productionEnv.DATABASE_URL,
      JWT_SECRET: productionEnv.JWT_SECRET,
      PAYU_ENV: 'production',
    })).toThrow('production PayU endpoints can only be used when NODE_ENV=production');
  });

  it('requires complete server-side PayU credentials and callback configuration when PayU mode is enabled', () => {
    const validPayuTest = {
      NODE_ENV: 'development',
      DATABASE_URL: productionEnv.DATABASE_URL,
      JWT_SECRET: productionEnv.JWT_SECRET,
      FILE_STORAGE_ENCRYPTION_KEY: productionEnv.FILE_STORAGE_ENCRYPTION_KEY,
      PAYMENT_PROVIDER_MODE: 'payu',
      PAYU_ENV: 'test',
      PAYU_MERCHANT_KEY: 'test-merchant-key',
      PAYU_MERCHANT_SALT: 'test-only-merchant-salt',
      PAYU_SUCCESS_URL: 'https://api.example.invalid/api/v1/payments/payu/return',
      PAYU_FAILURE_URL: 'https://api.example.invalid/api/v1/payments/payu/return',
      PUBLIC_APP_URL: 'https://app.example.invalid',
    };
    expect(() => validateEnv(validPayuTest)).not.toThrow();
    expect(() => validateEnv({ ...validPayuTest, PAYU_MERCHANT_KEY: undefined })).toThrow('PAYU_MERCHANT_KEY: is required when PAYMENT_PROVIDER_MODE=payu');
    expect(() => validateEnv({ ...validPayuTest, PAYU_MERCHANT_SALT: undefined })).toThrow('PAYU_MERCHANT_SALT: is required when PAYMENT_PROVIDER_MODE=payu');
    expect(() => validateEnv({ ...validPayuTest, PAYU_SUCCESS_URL: undefined })).toThrow('PAYU_SUCCESS_URL: is required when PAYMENT_PROVIDER_MODE=payu');
    expect(() => validateEnv({ ...validPayuTest, PAYU_FAILURE_URL: undefined })).toThrow('PAYU_FAILURE_URL: is required when PAYMENT_PROVIDER_MODE=payu');
    expect(() => validateEnv({ ...validPayuTest, PUBLIC_APP_URL: undefined })).toThrow('PUBLIC_APP_URL: is required when PAYMENT_PROVIDER_MODE=payu');
  });

  it('rejects partial email provider configuration', () => {
    expect(() => validateEnv({
      NODE_ENV: 'development',
      DATABASE_URL: productionEnv.DATABASE_URL,
      JWT_SECRET: productionEnv.JWT_SECRET,
      FILE_STORAGE_ENCRYPTION_KEY: productionEnv.FILE_STORAGE_ENCRYPTION_KEY,
      EMAIL_PROVIDER_URL: 'https://mailer.example.invalid/send',
    })).toThrow('EMAIL_PROVIDER_API_KEY: must be configured together');
  });

  it('validates complete authenticated SMTP environment settings and TLS port mode', () => {
    const smtp = { NODE_ENV: 'development', DATABASE_URL: productionEnv.DATABASE_URL, JWT_SECRET: productionEnv.JWT_SECRET, FILE_STORAGE_ENCRYPTION_KEY: productionEnv.FILE_STORAGE_ENCRYPTION_KEY, SMTP_HOST: 'smtp.example.invalid', SMTP_PORT: '587', SMTP_SECURE: 'false', SMTP_USER: 'mailer', SMTP_PASSWORD: 'test-placeholder', SMTP_FROM_EMAIL: 'mail@example.invalid' };
    expect(() => validateEnv(smtp)).not.toThrow();
    expect(() => validateEnv({ ...smtp, SMTP_PASSWORD: undefined })).toThrow('SMTP_USER and SMTP_PASSWORD must be configured together');
    expect(() => validateEnv({ ...smtp, SMTP_PORT: '25' })).toThrow('port 25 is not supported');
    expect(() => validateEnv({ ...smtp, SMTP_PORT: '465', SMTP_SECURE: 'false' })).toThrow('must be true for SMTP port 465');
  });

  it('requires an explicitly configured production CORS allowlist', () => {
    const withoutCors = { ...productionEnv };
    delete withoutCors.CORS_ORIGIN;
    expect(() => validateEnv(withoutCors)).toThrow('CORS_ORIGIN must explicitly list trusted production frontend origins');
  });

  it('requires an explicit cookie SameSite policy', () => {
    const withoutSameSite = { ...productionEnv };
    delete withoutSameSite.AUTH_COOKIE_SAME_SITE;
    expect(() => validateEnv(withoutSameSite)).toThrow('AUTH_COOKIE_SAME_SITE must be explicitly set');
  });

  it.each([
    'http://app.example.invalid',
    'https://app.example.invalid/path',
    '*',
  ])('rejects non-exact production origin %s', (origin) => {
    expect(() => validateEnv({ ...productionEnv, CORS_ORIGIN: origin })).toThrow('production CORS_ORIGIN values must be exact HTTPS origins');
  });

  it('accepts explicit HTTPS origins and a supported cookie policy', () => {
    const config = validateEnv({ ...productionEnv, CORS_ORIGIN: 'https://app.example.invalid,https://admin.example.invalid', AUTH_COOKIE_SAME_SITE: 'none' });
    expect(config.CORS_ORIGIN).toBe('https://app.example.invalid,https://admin.example.invalid');
    expect(config.AUTH_COOKIE_SAME_SITE).toBe('none');
  });

  it('requires a shared encryption key for file data in production', () => {
    expect(() => validateEnv({ ...productionEnv, FILE_STORAGE_ENCRYPTION_KEY: '' })).toThrow('FILE_STORAGE_ENCRYPTION_KEY');
  });

  it('requires the shared encryption key in production when Cloudinary is selected', () => {
    expect(() => validateEnv({
      ...productionEnv,
      STORAGE_PROVIDER: 'cloudinary',
      FILE_STORAGE_ENCRYPTION_KEY: '',
    })).toThrow('FILE_STORAGE_ENCRYPTION_KEY: is required in production for encrypted application data');
  });

  it('fails fast in development when PostgreSQL file storage has no encryption key', () => {
    const developmentEnv = { NODE_ENV: 'development', DATABASE_URL: productionEnv.DATABASE_URL, JWT_SECRET: productionEnv.JWT_SECRET };
    expect(() => validateEnv(developmentEnv)).toThrow('FILE_STORAGE_ENCRYPTION_KEY: is required when STORAGE_PROVIDER=postgres');
    expect(() => validateEnv({ ...developmentEnv, FILE_STORAGE_ENCRYPTION_KEY: 'a'.repeat(64) })).not.toThrow();
  });

  it.each(['PUBLIC_APP_URL', 'APP_URL', 'EMAIL_PROVIDER_URL', 'PAYU_SUCCESS_URL', 'PAYU_FAILURE_URL'] as const)(
    'requires %s to use HTTPS in production',
    (field) => {
      expect(() => validateEnv({ ...productionEnv, [field]: 'http://provider.example.invalid/path' })).toThrow(`${field} must use HTTPS`);
    },
  );

  it('rejects embedded credentials in a production provider URL', () => {
    expect(() => validateEnv({ ...productionEnv, EMAIL_PROVIDER_URL: 'https://user:password@mailer.example.invalid/api' })).toThrow('EMAIL_PROVIDER_URL must use HTTPS and must not contain embedded credentials');
  });
});
