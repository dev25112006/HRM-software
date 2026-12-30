import { EmailService } from './email.service';
import { PlatformEmailController } from './platform-email.controller';
import { PLATFORM_PERMISSIONS_KEY } from '../platform/platform.decorator';

describe('platform SMTP configuration', () => {
  const originalKey = process.env.FILE_STORAGE_ENCRYPTION_KEY;
  let value: any;
  let prisma: any;
  let service: EmailService;
  const actor: any = { sub: 'platform-1', role: 'platform_admin', orgId: null };
  const input = { enabled: true, host: 'smtp.example.test', port: 587, encryption: 'TLS' as const, username: 'mailer@example.test', senderEmail: 'no-reply@example.test', senderName: 'People Pilot', password: 'app-secret-value' };

  beforeEach(() => {
    process.env.FILE_STORAGE_ENCRYPTION_KEY = 'a'.repeat(64);
    value = null;
    const platformSetting = {
      findUnique: jest.fn(async () => value ? { value } : null),
      upsert: jest.fn(async ({ create, update }: any) => { value = update.value ?? create.value; return { key: 'email.platform.smtp', value }; }),
    };
    prisma = {
      platformSetting,
      auditLog: { create: jest.fn() },
      organization: { findUnique: jest.fn() },
      emailConfiguration: { findUnique: jest.fn() },
      $transaction: jest.fn(async (callback: any) => callback({ platformSetting, auditLog: prisma.auditLog })),
    };
    service = new EmailService(prisma);
  });

  afterAll(() => { process.env.FILE_STORAGE_ENCRYPTION_KEY = originalKey; });

  it('encrypts SMTP secret at rest and masks it in normal reads', async () => {
    const response = await service.savePlatformSmtpConfiguration(actor, input);
    expect(value.encryptedPassword).not.toContain(input.password);
    expect(value.encryptedPassword).toMatch(/^[^.]+\.[^.]+\.[^.]+$/);
    expect(response).toMatchObject({ enabled: true, passwordConfigured: true, senderEmail: input.senderEmail });
    expect(response).not.toHaveProperty('password');
    expect(JSON.stringify(response)).not.toContain(input.password);
    expect(prisma.auditLog.create.mock.calls[0][0].data.newValues).not.toHaveProperty('password');
  });

  it('preserves a saved password when a blank replacement is submitted', async () => {
    await service.savePlatformSmtpConfiguration(actor, input);
    const encrypted = value.encryptedPassword;
    await service.savePlatformSmtpConfiguration(actor, { ...input, host: 'smtp.changed.test', password: '' });
    expect(value.encryptedPassword).toBe(encrypted);
  });

  it.each([
    [{ ...input, host: 'https://smtp.example.test' }, 'hostname only'],
    [{ ...input, host: 'bad..example.test' }, 'valid SMTP hostname'],
    [{ ...input, port: 25 }, 'port 25 is blocked'],
    [{ ...input, port: 465, encryption: 'TLS' as const }, 'Port 465 requires implicit TLS'],
    [{ ...input, port: 587, encryption: 'SSL' as const }, 'Port 587 requires STARTTLS'],
    [{ ...input, senderEmail: 'invalid' }, 'Sender email is invalid'],
  ])('rejects unsafe SMTP setting %#', async (candidate, message) => {
    await expect(service.savePlatformSmtpConfiguration(actor, candidate as any)).rejects.toThrow(message);
    expect(prisma.platformSetting.upsert).not.toHaveBeenCalled();
  });

  it('requires a secret before enabling SMTP and allows a disabled partial draft', async () => {
    await expect(service.savePlatformSmtpConfiguration(actor, { ...input, password: '' })).rejects.toThrow('password is required');
    await expect(service.savePlatformSmtpConfiguration(actor, { ...input, enabled: false, password: '' })).resolves.toMatchObject({ enabled: false, passwordConfigured: false });
  });

  it('uses certificate verified STARTTLS and implicit TLS transport settings', () => {
    expect((service as any).smtpTransportOptions({ host: input.host, port: 587, secure: false, auth: { user: 'u', pass: 'p' } })).toMatchObject({ secure: false, requireTLS: true, tls: { minVersion: 'TLSv1.2' } });
    expect((service as any).smtpTransportOptions({ host: input.host, port: 465, secure: true, auth: { user: 'u', pass: 'p' } })).toMatchObject({ secure: true, requireTLS: false, tls: { minVersion: 'TLSv1.2' } });
  });

  it('selects platform SMTP for platform mail while preserving organization provider isolation', async () => {
    await service.savePlatformSmtpConfiguration(actor, input);
    await expect((service as any).systemProviderConfig()).resolves.toMatchObject({ provider: 'SMTP', senderEmail: input.senderEmail, auth: { pass: input.password } });
    const tenant = { provider: 'SMTP', senderEmail: 'tenant@example.test' };
    jest.spyOn(service as any, 'tenantConfig').mockResolvedValue(tenant);
    await expect((service as any).organizationConfig('org-1')).resolves.toBe(tenant);
  });

  it('returns failure on SMTP authentication rejection and success only after provider acceptance', async () => {
    await service.savePlatformSmtpConfiguration(actor, input);
    const deliver = jest.spyOn(service as any, 'deliver');
    deliver.mockRejectedValueOnce(Object.assign(new Error('EAUTH'), { code: 'EAUTH' }));
    await expect(service.sendPlatformSmtpTest(actor, 'admin@example.test')).resolves.toMatchObject({ success: false });
    deliver.mockResolvedValueOnce({ provider: 'SMTP', providerMessageId: '<accepted>' });
    await expect(service.sendPlatformSmtpTest(actor, 'admin@example.test')).resolves.toMatchObject({ success: true, message: 'The SMTP server accepted the test email.' });
    await expect(service.sendPlatformSmtpTest(actor, 'not-an-email')).rejects.toThrow('Test recipient email is invalid');
  });

  it('protects platform configuration and test endpoints with view/manage permission', () => {
    expect(Reflect.getMetadata(PLATFORM_PERMISSIONS_KEY, PlatformEmailController.prototype.configuration)).toEqual(['platform.tenants.view']);
    expect(Reflect.getMetadata(PLATFORM_PERMISSIONS_KEY, PlatformEmailController.prototype.save)).toEqual(['platform.tenants.manage']);
    expect(Reflect.getMetadata(PLATFORM_PERMISSIONS_KEY, PlatformEmailController.prototype.test)).toEqual(['platform.tenants.manage']);
  });
});
