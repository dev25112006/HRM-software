import { EmailService } from './email.service';

const envKeys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_EMAIL', 'SMTP_FROM_NAME'] as const;
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

describe('server environment SMTP transport', () => {
  let service: EmailService;
  const platformSetting = { findUnique: jest.fn(), upsert: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
    for (const key of envKeys) delete process.env[key];
    service = new EmailService({ platformSetting } as any);
  });

  afterAll(() => {
    for (const key of envKeys) {
      const value = originalEnv[key];
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });

  it('loads SMTP details from server environment variables without database reads', async () => {
    Object.assign(process.env, { SMTP_HOST: 'smtp.example.test', SMTP_PORT: '587', SMTP_SECURE: 'false', SMTP_USER: 'mailer@example.test', SMTP_PASSWORD: 'test-only-password', SMTP_FROM_EMAIL: 'no-reply@example.test', SMTP_FROM_NAME: 'MYR HRM' });
    await expect((service as any).systemProviderConfig()).resolves.toMatchObject({ provider: 'SMTP', host: 'smtp.example.test', port: 587, secure: false, senderEmail: 'no-reply@example.test', auth: { user: 'mailer@example.test', pass: 'test-only-password' } });
    expect(platformSetting.findUnique).not.toHaveBeenCalled();
    expect(platformSetting.upsert).not.toHaveBeenCalled();
  });

  it('supports implicit TLS using environment settings', () => {
    Object.assign(process.env, { SMTP_HOST: 'smtp.example.test', SMTP_PORT: '465', SMTP_SECURE: 'true', SMTP_USER: 'mailer', SMTP_PASSWORD: 'test-only-password', SMTP_FROM_EMAIL: 'no-reply@example.test' });
    expect((service as any).environmentSmtpConfig()).toMatchObject({ provider: 'SMTP', secure: true, auth: { user: 'mailer' } });
  });

  it('fails closed for partial or invalid SMTP environment settings', () => {
    process.env.SMTP_HOST = 'smtp.example.test';
    expect(() => (service as any).environmentSmtpConfig()).toThrow('incomplete');
    Object.assign(process.env, { SMTP_PORT: '25', SMTP_USER: 'mailer', SMTP_PASSWORD: 'test-only-password', SMTP_FROM_EMAIL: 'no-reply@example.test' });
    expect(() => (service as any).environmentSmtpConfig()).toThrow('invalid');
  });

  it('keeps tenant transport separate from platform environment SMTP', async () => {
    Object.assign(process.env, { SMTP_HOST: 'smtp.example.test', SMTP_PORT: '587', SMTP_FROM_EMAIL: 'no-reply@example.test' });
    const tenant = { provider: 'SMTP', senderEmail: 'tenant@example.test' };
    jest.spyOn(service as any, 'tenantConfig').mockResolvedValue(tenant);
    await expect((service as any).organizationConfig('org-1')).resolves.toBe(tenant);
    expect(platformSetting.findUnique).not.toHaveBeenCalled();
  });
});
