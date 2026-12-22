import { ForbiddenException } from '@nestjs/common';
import { EmailNotificationStatus, Prisma } from '@prisma/client';
import { createHmac } from 'node:crypto';
import { EmailService } from './email.service';

describe('EmailService', () => {
  const key = 'a'.repeat(64);
  let service: EmailService;
  const prisma: any = {
    organization: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn() },
    emailConfiguration: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn(), update: jest.fn() },
    emailNotification: { upsert: jest.fn(), create: jest.fn(), findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn(), findFirst: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
    organizationInvitation: { findFirst: jest.fn() },
    emailDeliveryAttempt: { create: jest.fn() },
    auditLog: { create: jest.fn() },
    $queryRaw: jest.fn().mockResolvedValue([{ ready: true }]),
    $transaction: jest.fn((work: (client: unknown) => unknown) => typeof work === 'function' ? work(prisma) : Promise.all(work as unknown as Promise<unknown>[])),
  };
  const admin = { sub: 'user-1', email: 'controlled@example.test', orgId: 'org-1', role: 'org_admin' } as any;
  beforeEach(() => {
    process.env.FILE_STORAGE_ENCRYPTION_KEY = key;
    process.env.PUBLIC_APP_URL = 'https://app.example.test';
    jest.clearAllMocks();
    prisma.$queryRaw.mockResolvedValue([{ ready: true }]);
    service = new EmailService(prisma);
  });
  afterAll(() => { delete process.env.FILE_STORAGE_ENCRYPTION_KEY; delete process.env.PUBLIC_APP_URL; });

  it('stores rendered invitation payload encrypted and keeps idempotency in the outbox', async () => {
    const client: any = { organization: { findFirst: jest.fn().mockResolvedValue(null) }, emailConfiguration: { findUnique: jest.fn().mockResolvedValue(null) }, emailNotification: { upsert: jest.fn().mockResolvedValue({ id: 'mail-1' }) } };
    await service.enqueue(client, { organizationId: 'org-1', recipient: 'person@example.test', category: 'EMPLOYEE_WELCOME', templateKey: 'employee_welcome', idempotencyKey: 'employee-welcome:invite-1', data: { companyName: 'Acme', employeeName: 'Alex', employeeId: 'EMP-1', loginEmail: 'person@example.test', activationUrl: 'https://app.example.test/activate#token=highly-secret-token' } });
    const saved = client.emailNotification.upsert.mock.calls[0][0];
    expect(saved.where.idempotencyKey).toBe('employee-welcome:invite-1');
    expect(saved.create.encryptedPayload).not.toContain('highly-secret-token');
    expect(saved.create.encryptedPayload).not.toContain('person@example.test');
  });

  it('renders account invitation and welcome as separate branded messages', () => {
    const data = { companyName: 'Acme', employeeName: 'Alex Morgan', employeeId: 'EMP-1', loginEmail: 'person@example.test', activationUrl: 'https://app.example.test/activate#token=secret-token', loginUrl: 'https://app.example.test/login', expiry: '30 days' };
    const invitation = (service as any).render('account_access', data);
    const welcome = (service as any).render('employee_welcome', data);

    expect(invitation.subject).toBe('Your Acme HRM Account Invitation');
    expect(invitation.text).toContain('single-use link');
    expect(invitation.text).toContain(data.activationUrl);
    expect(invitation.html).toContain('Activate account');
    expect(welcome.subject).toBe('Welcome to Acme!');
    expect(welcome.text).toContain('employee account has been created successfully');
    expect(welcome.text).toContain(data.loginUrl);
    expect(welcome.text).not.toContain(data.activationUrl);
    expect(welcome.html).toContain('Open employee portal');
  });

  it('sends existing-account access instructions without inventing an activation token', () => {
    const invitation = (service as any).render('account_access', { companyName: 'Acme', employeeName: 'Alex', employeeId: 'EMP-2', loginEmail: 'person@example.test', loginUrl: 'https://app.example.test/login' });
    expect(invitation.text).toContain('Sign in with your existing password');
    expect(invitation.text).toContain('https://app.example.test/login');
    expect(invitation.text).not.toContain('single-use link');
    expect(invitation.html).not.toContain('href=""');
  });

  it('reports email configuration presence without exposing host, username, or credentials', async () => {
    const keys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_EMAIL', 'SMTP_FROM_NAME'] as const;
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    try {
      process.env.SMTP_HOST = 'smtp.example.test';
      process.env.SMTP_PORT = '587';
      process.env.SMTP_SECURE = 'false';
      process.env.SMTP_USER = 'smtp-user-secret';
      process.env.SMTP_PASSWORD = 'smtp-password-secret';
      process.env.SMTP_FROM_EMAIL = 'sender@example.test';
      process.env.SMTP_FROM_NAME = 'Example sender';

      const result = await service.getConfiguration(admin);
      expect(result).toMatchObject({
        source: 'UNCONFIGURED',
        provider: 'UNCONFIGURED',
        configured: false,
        diagnostics: {
          smtpHostConfigured: false,
          smtpPortConfigured: false,
          usernameConfigured: false,
          passwordConfigured: false,
          senderConfigured: false,
          tlsMode: 'not_configured',
        },
      });
      expect(JSON.stringify(result)).not.toContain('smtp-password-secret');
      expect(JSON.stringify(result)).not.toContain('smtp-user-secret');
      expect(JSON.stringify(result)).not.toContain('smtp.example.test');
    } finally {
      for (const key of keys) {
        const value = previous[key];
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  });

  it('does not claim an SMTP handshake for an HTTP provider and explains the required test', async () => {
    const keys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_FROM_EMAIL', 'EMAIL_PROVIDER_URL', 'EMAIL_PROVIDER_API_KEY'] as const;
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    try {
      for (const key of keys) delete process.env[key];
      process.env.EMAIL_PROVIDER_URL = 'https://mailer.example.test/send';
      process.env.EMAIL_PROVIDER_API_KEY = 'provider-secret';

      await expect(service.verifyConnection(admin)).resolves.toMatchObject({
        verified: false,
        diagnostic: {
          code: 'HTTP_PROVIDER_HANDSHAKE_UNSUPPORTED',
          message: expect.stringContaining('controlled test message'),
        },
      });
    } finally {
      for (const key of keys) {
        const value = previous[key];
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  });

  it('uses tenant email-template overrides with escaped variables and preserves queued-message encryption', async () => {
    const client: any = {
      organization: { findFirst: jest.fn().mockResolvedValue({ settings: { emailTemplates: { employee_welcome: { subject: 'Welcome {{employeeName}}', body: 'Hello {{employeeName}}\n{{activationUrl}}', enabled: true } } } }) },
      emailConfiguration: { findUnique: jest.fn().mockResolvedValue(null) },
      emailNotification: { upsert: jest.fn().mockResolvedValue({ id: 'mail-custom' }) },
    };
    await service.enqueue(client, { organizationId: 'org-1', recipient: 'alex@example.test', category: 'EMPLOYEE_WELCOME', templateKey: 'employee_welcome', idempotencyKey: 'custom-template:1', data: { companyName: 'Acme', employeeName: '<Alex>', activationUrl: 'https://example.test/activate' } });
    const saved = client.emailNotification.upsert.mock.calls[0][0].create;
    expect(saved.subject).toBe('Welcome <Alex>');
    const rendered = (service as any).decrypt(saved.encryptedPayload);
    expect(rendered.text).toContain('Hello <Alex>');
    expect(rendered.html).toContain('&lt;Alex&gt;');
    expect(rendered.html).not.toContain('<Alex>');
  });

  it('reuses locked organization settings and selects only notification preferences during enqueue', async () => {
    const client: any = {
      organization: { findFirst: jest.fn() },
      emailConfiguration: { findUnique: jest.fn().mockResolvedValue({ notificationSettings: {} }) },
      emailNotification: { upsert: jest.fn().mockResolvedValue({ id: 'mail-locked-org' }) },
    };

    await service.enqueue(client, { organizationId: 'org-1', organizationSettings: { emailTemplates: { employee_welcome: { subject: 'Welcome {{employeeName}}', body: 'Hello {{employeeName}}', enabled: true } } }, recipient: 'alex@example.test', category: 'EMPLOYEE_WELCOME', templateKey: 'employee_welcome', idempotencyKey: 'locked-org:1', data: { employeeName: 'Alex' } });

    expect(client.organization.findFirst).not.toHaveBeenCalled();
    expect(client.emailConfiguration.findUnique).toHaveBeenCalledWith({ where: { organizationId: 'org-1' }, select: { notificationSettings: true } });
    expect(client.emailNotification.upsert).toHaveBeenCalled();
  });

  it('sends the test message immediately and records provider acceptance', async () => {
    prisma.organization.findUnique = jest.fn().mockResolvedValue({ name: 'Acme' });
    prisma.emailNotification.create.mockResolvedValue({ id: 'test-mail-1' });
    jest.spyOn(service as any, 'organizationConfig').mockResolvedValue({ provider: 'RESEND', apiKey: 'test-key', from: 'HR <hr@example.test>', senderEmail: 'hr@example.test' });
    jest.spyOn(service, 'verifyConnection').mockResolvedValue({ verified: true, message: 'verified' } as any);
    jest.spyOn(service as any, 'deliver').mockResolvedValue({ provider: 'RESEND', providerMessageId: 're-msg-1' });

    await expect(service.sendTest(admin, 'controlled@example.test', 'test-request-0001')).resolves.toMatchObject({ accepted: true, delivered: false, status: 'ACCEPTED', providerMessageId: 're-msg-1' });

    expect(prisma.emailNotification.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ category: 'SYSTEM_TEST', recipient: 'controlled@example.test', status: 'PROCESSING' }),
    }));
    expect(prisma.emailNotification.update).toHaveBeenCalledWith(expect.objectContaining({ where: { idempotencyKey: expect.stringMatching(/^email-test:/) }, data: expect.objectContaining({ status: 'SENT', providerMessageId: 're-msg-1' }) }));
    expect(prisma.emailDeliveryAttempt.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ emailNotificationId: 'test-mail-1', providerMessageId: 're-msg-1' }) }));
  });

  it('does not send a test email to an unapproved recipient', async () => {
    await expect(service.sendTest(admin, 'other@example.test', 'test-request-0002')).rejects.toThrow('explicitly authorized QA mailbox');
    expect(prisma.emailNotification.create).not.toHaveBeenCalled();
  });

  it('blocks customer invitation enqueue until production email readiness passes', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    prisma.emailConfiguration.findUnique.mockResolvedValue({ notificationSettings: { __emailReadiness: { connectionVerifiedAt: null, testAcceptedAt: null } } });
    try {
      await expect(service.enqueue(prisma, { organizationId: 'org-1', recipient: 'employee@example.test', category: 'ACCOUNT_ACCESS', templateKey: 'account_access', idempotencyKey: 'invite-readiness:1', data: { companyName: 'Acme' } })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'EMAIL_READINESS_REQUIRED' }) });
      expect(prisma.emailNotification.upsert).not.toHaveBeenCalled();
    } finally { if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous; }
  });

  it('blocks password-reset delivery without a verified organization configuration', async () => {
    await expect(service.enqueue(prisma, { recipient: 'controlled@example.test', category: 'ACCOUNT_ACCESS', templateKey: 'password_reset', idempotencyKey: 'password-reset:global-1', data: { employeeName: 'Employee', loginEmail: 'controlled@example.test', resetUrl: 'https://app.example.test/reset' } })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'EMAIL_READINESS_REQUIRED' }) });
    expect(prisma.emailNotification.upsert).not.toHaveBeenCalled();
  });

  it('never returns the SMTP password and encrypts it when configuration is saved', async () => {
    const configuration = { id: 'config-1', notificationSettings: {} };
    prisma.emailConfiguration.upsert.mockResolvedValue(configuration);
    prisma.auditLog.create.mockResolvedValue({});
    prisma.emailConfiguration.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...configuration, host: 'smtp.example.test', port: 587, secure: false, username: 'smtp-user', encryptedPassword: 'ciphertext', senderEmail: 'hr@example.test', senderName: 'HR' });
    const result = await service.saveConfiguration(admin, { host: 'smtp.example.test', port: 587, secure: false, username: 'smtp-user', password: 'secret-password', senderEmail: 'hr@example.test', senderName: 'HR' });
    const input = prisma.emailConfiguration.upsert.mock.calls[0][0].create;
    expect(input.encryptedPassword).not.toBe('secret-password');
    expect(result.smtp).not.toHaveProperty('password');
    expect(JSON.stringify(result)).not.toContain('secret-password');
    expect(prisma.auditLog.create).toHaveBeenCalled();
  });

  it('rejects personal Gmail sender identities in production', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await expect(service.saveConfiguration(admin, { provider: 'RESEND', resendApiKey: 'test-key', senderEmail: 'person@gmail.com' })).rejects.toThrow('Personal mailbox senders are not permitted');
      expect(prisma.emailConfiguration.upsert).not.toHaveBeenCalled();
    } finally { if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous; }
  });

  it('verifies and idempotently records a Resend delivered webhook', async () => {
    const secret = Buffer.from('webhook-signing-secret-for-tests').toString('base64');
    process.env.RESEND_WEBHOOK_SECRET = `whsec_${secret}`;
    const eventId = 'evt-email-delivered-1';
    const timestamp = String(Math.floor(Date.now() / 1000));
    const rawBody = Buffer.from(JSON.stringify({ type: 'email.delivered', data: { email_id: 're-msg-1' } }));
    const signature = `v1,${createHmac('sha256', Buffer.from(secret, 'base64')).update(eventId).update('.').update(timestamp).update('.').update(rawBody).digest('base64')}`;
    prisma.emailNotification.findFirst.mockResolvedValue({ id: 'notification-1', organizationId: 'org-1', category: 'SYSTEM_TEST', relatedEntityType: 'EmailTest' });
    prisma.emailNotification.updateMany.mockResolvedValue({ count: 1 });

    await expect(service.processResendWebhook(rawBody, eventId, timestamp, signature)).resolves.toMatchObject({ received: true, matched: true, updated: true, status: EmailNotificationStatus.DELIVERED });
    expect(prisma.emailNotification.findFirst).toHaveBeenCalledWith({ where: { provider: 'RESEND', providerMessageId: 're-msg-1' }, select: { id: true, organizationId: true, category: true, relatedEntityType: true } });
    expect(prisma.emailDeliveryAttempt.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: EmailNotificationStatus.DELIVERED, providerCode: 'email.delivered' }) }));
  });

  it('rejects invalid Resend webhook signatures before database writes', async () => {
    const secret = Buffer.from('webhook-signing-secret-for-tests').toString('base64');
    process.env.RESEND_WEBHOOK_SECRET = `whsec_${secret}`;
    const timestamp = String(Math.floor(Date.now() / 1000));
    await expect(service.processResendWebhook(Buffer.from('{"type":"email.delivered","data":{"email_id":"re-msg-1"}}'), 'evt-invalid', timestamp, 'v1,invalid')).rejects.toThrow('Email webhook signature is invalid');
    expect(prisma.emailNotification.findFirst).not.toHaveBeenCalled();
  });

  it('configures Google SMTP from the sender email and App Password without exposing transport fields', async () => {
    const configuration = { id: 'config-google', notificationSettings: {} };
    prisma.emailConfiguration.upsert.mockResolvedValue(configuration);
    prisma.emailConfiguration.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      ...configuration, host: 'smtp.gmail.com', port: 587, secure: false, username: 'team@example.test',
      encryptedPassword: 'encrypted', senderEmail: 'team@example.test', senderName: 'People Team',
    });

    const result = await service.saveConfiguration(admin, {
      senderEmail: 'TEAM@example.test', appPassword: 'abcd efgh ijkl mnop', senderName: 'People Team',
    });

    const saved = prisma.emailConfiguration.upsert.mock.calls[0][0].create;
    expect(saved).toMatchObject({ host: 'smtp.gmail.com', port: 587, secure: false, username: 'team@example.test', senderEmail: 'team@example.test' });
    expect((service as any).decryptSecret(saved.encryptedPassword)).toBe('abcdefghijklmnop');
    expect(result.smtp).toEqual({ fromEmail: 'team@example.test', fromName: 'People Team', passwordConfigured: true });
    expect(JSON.stringify(result)).not.toContain('smtp.gmail.com');
    expect(result.diagnostics).toMatchObject({ usernameConfigured: true, passwordConfigured: true, senderConfigured: true });
    expect(JSON.stringify(result)).not.toContain('abcdefghijklmnop');
  });

  it('encrypts organization Resend API keys and never includes them in configuration responses', async () => {
    prisma.emailConfiguration.upsert.mockResolvedValue({ id: 'config-resend' });
    prisma.auditLog.create.mockResolvedValue({});
    prisma.emailConfiguration.findUnique.mockResolvedValueOnce({ notificationSettings: { accountAccess: false } }).mockResolvedValueOnce({
      id: 'config-resend', host: 'smtp.gmail.com', port: 587, secure: false, username: 'people@example.test', encryptedPassword: null,
      senderEmail: 'people@example.test', senderName: 'People Team', notificationSettings: { accountAccess: false, __emailTransport: { provider: 'RESEND', encryptedApiKey: 'ciphertext' } },
    });

    const result = await service.saveConfiguration(admin, { provider: 'RESEND', senderEmail: 'People@Example.test', senderName: 'People Team', resendApiKey: 'resend-api-secret' });
    const savedSettings = prisma.emailConfiguration.upsert.mock.calls[0][0].create.notificationSettings;

    expect(savedSettings.accountAccess).toBe(false);
    expect(savedSettings.__emailTransport.provider).toBe('RESEND');
    expect(savedSettings.__emailTransport.encryptedApiKey).not.toBe('resend-api-secret');
    expect((service as any).decryptSecret(savedSettings.__emailTransport.encryptedApiKey)).toBe('resend-api-secret');
    expect(result).toMatchObject({ provider: 'RESEND', configured: true, resend: { apiKeyConfigured: true } });
    expect(result.notificationSettings.accountAccess).toBe(false);
    expect(JSON.stringify(result)).not.toContain('resend-api-secret');
    expect(JSON.stringify(result)).not.toContain(savedSettings.__emailTransport.encryptedApiKey);
  });

  it('uses tenant Resend HTTPS configuration for queued delivery without falling back to SMTP', async () => {
    const apiKey = 'resend-tenant-secret';
    const encryptedApiKey = (service as any).encryptSecret(apiKey);
    prisma.emailConfiguration.findUnique.mockResolvedValue({
      host: 'smtp.gmail.com', port: 587, secure: false, username: 'people@example.test', encryptedPassword: 'unused-smtp-secret',
      senderEmail: 'people@example.test', senderName: 'People Team',
      notificationSettings: { __emailTransport: { provider: 'RESEND', encryptedApiKey } },
    });
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ id: 're_accepted_1' }), { status: 200 }));
    try {
      const accepted = await (service as any).deliver('org-1', 'recipient@example.test', { subject: 'Invitation', text: 'Account invitation', html: '<p>Invite</p>' }, 'invitation:org-1:user-1');
      expect(accepted).toEqual({ provider: 'RESEND', providerMessageId: 're_accepted_1' });
      expect(fetchSpy).toHaveBeenCalledWith('https://api.resend.com/emails', expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ authorization: `Bearer ${apiKey}`, 'Idempotency-Key': 'invitation:org-1:user-1' }),
        body: JSON.stringify({ from: '"People Team" <people@example.test>', to: ['recipient@example.test'], subject: 'Invitation', text: 'Account invitation', html: '<p>Invite</p>' }),
      }));
      expect(JSON.stringify(fetchSpy.mock.calls)).not.toContain('unused-smtp-secret');
    } finally { fetchSpy.mockRestore(); }
  });

  it('uses only the explicit system Resend sender for reset mail without an eligible tenant', async () => {
    const keys = ['SYSTEM_RESEND_API_KEY', 'SYSTEM_RESEND_FROM_EMAIL', 'SYSTEM_RESEND_FROM_NAME', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_EMAIL'] as const;
    const previous = Object.fromEntries(keys.map((name) => [name, process.env[name]]));
    process.env.SYSTEM_RESEND_API_KEY = 'system-resend-secret';
    process.env.SYSTEM_RESEND_FROM_EMAIL = 'accounts@example.test';
    process.env.SYSTEM_RESEND_FROM_NAME = 'Example Accounts';
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_USER = 'personal@gmail.com';
    process.env.SMTP_PASSWORD = 'smtp-secret';
    process.env.SMTP_FROM_EMAIL = 'personal@gmail.com';
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ id: 're_system_1' }), { status: 200 }));
    try {
      const accepted = await (service as any).deliver(null, 'recipient@example.test', { subject: 'Reset', text: 'reset', html: '' }, 'password-reset:test', true);
      expect(accepted).toEqual({ provider: 'RESEND', providerMessageId: 're_system_1' });
      expect(fetchSpy).toHaveBeenCalledWith('https://api.resend.com/emails', expect.objectContaining({
        headers: expect.objectContaining({ authorization: 'Bearer system-resend-secret', 'Idempotency-Key': 'password-reset:test' }),
      }));
      expect(JSON.parse(fetchSpy.mock.calls[0]![1]!.body as string)).toMatchObject({ from: '"Example Accounts" <accounts@example.test>', to: ['recipient@example.test'] });
      expect(JSON.stringify(fetchSpy.mock.calls)).not.toContain('personal@gmail.com');
    } finally {
      fetchSpy.mockRestore();
      for (const name of keys) {
        if (previous[name] === undefined) delete process.env[name];
        else process.env[name] = previous[name];
      }
    }
  });

  it('does not fall back to global SMTP or HTTP for a reset when the system sender is missing or personal', async () => {
    const keys = ['SYSTEM_RESEND_API_KEY', 'SYSTEM_RESEND_FROM_EMAIL', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_EMAIL', 'EMAIL_PROVIDER_URL', 'EMAIL_PROVIDER_API_KEY'] as const;
    const previous = Object.fromEntries(keys.map((name) => [name, process.env[name]]));
    process.env.SMTP_HOST = 'smtp.gmail.com'; process.env.SMTP_USER = 'personal@gmail.com'; process.env.SMTP_PASSWORD = 'smtp-secret'; process.env.SMTP_FROM_EMAIL = 'personal@gmail.com';
    process.env.EMAIL_PROVIDER_URL = 'https://mailer.example.test/send'; process.env.EMAIL_PROVIDER_API_KEY = 'global-http-secret';
    delete process.env.SYSTEM_RESEND_API_KEY; delete process.env.SYSTEM_RESEND_FROM_EMAIL;
    try {
      await expect((service as any).deliver(null, 'recipient@example.test', { subject: 'Reset', text: 'reset', html: '' }, 'password-reset:no-sender', true)).rejects.toThrow('EMAIL_SYSTEM_RESET_SENDER_NOT_CONFIGURED');
      process.env.SYSTEM_RESEND_API_KEY = 'system-resend-secret'; process.env.SYSTEM_RESEND_FROM_EMAIL = 'personal@gmail.com';
      await expect((service as any).deliver(null, 'recipient@example.test', { subject: 'Reset', text: 'reset', html: '' }, 'password-reset:invalid-sender', true)).rejects.toThrow('EMAIL_SYSTEM_RESET_SENDER_INVALID');
    } finally {
      for (const name of keys) {
        if (previous[name] === undefined) delete process.env[name];
        else process.env[name] = previous[name];
      }
    }
  });

  it('does not use a global personal sender for a tenant invitation whose organization has no email configuration', async () => {
    const keys = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_EMAIL', 'EMAIL_PROVIDER_URL', 'EMAIL_PROVIDER_API_KEY'] as const;
    const previous = Object.fromEntries(keys.map((name) => [name, process.env[name]]));
    process.env.SMTP_HOST = 'smtp.gmail.com'; process.env.SMTP_USER = 'personal@gmail.com'; process.env.SMTP_PASSWORD = 'smtp-secret'; process.env.SMTP_FROM_EMAIL = 'personal@gmail.com';
    process.env.EMAIL_PROVIDER_URL = 'https://mailer.example.test/send'; process.env.EMAIL_PROVIDER_API_KEY = 'global-http-secret';
    prisma.emailConfiguration.findUnique.mockResolvedValue(null);
    const fetchSpy = jest.spyOn(global, 'fetch');
    try {
      await expect((service as any).deliver('org-1', 'employee@example.test', { subject: 'Invite', text: 'invite', html: '' }, 'invite:no-tenant-config')).rejects.toThrow('EMAIL_TRANSPORT_NOT_CONFIGURED');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      for (const name of keys) {
        if (previous[name] === undefined) delete process.env[name];
        else process.env[name] = previous[name];
      }
    }
  });

  it('verifies the same organization Resend API key and sender domain used for delivery', async () => {
    const apiKey = 'resend-tenant-secret';
    const encryptedApiKey = (service as any).encryptSecret(apiKey);
    prisma.emailConfiguration.findUnique.mockResolvedValue({ senderEmail: 'people@example.test', senderName: 'People Team', notificationSettings: { __emailTransport: { provider: 'RESEND', encryptedApiKey } } });
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: [{ name: 'example.test', status: 'verified', capabilities: { sending: 'enabled' }, records: [{ record: 'SPF', status: 'verified' }, { record: 'DKIM', status: 'verified' }] }] }), { status: 200 }));
    jest.spyOn(service as any, 'checkDmarc').mockResolvedValue('record_found');
    try {
      await expect(service.verifyConnection(admin)).resolves.toMatchObject({ verified: true });
      expect(fetchSpy).toHaveBeenCalledWith('https://api.resend.com/domains?limit=100', expect.objectContaining({ headers: { authorization: `Bearer ${apiKey}` } }));
    } finally { fetchSpy.mockRestore(); }
  });

  it('reports an unverified Resend sender domain without sending a message', async () => {
    const encryptedApiKey = (service as any).encryptSecret('resend-tenant-secret');
    prisma.emailConfiguration.findUnique.mockResolvedValue({ senderEmail: 'people@example.test', notificationSettings: { __emailTransport: { provider: 'RESEND', encryptedApiKey } } });
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: [{ name: 'example.test', status: 'not_started', capabilities: { sending: 'disabled' } }] }), { status: 200 }));
    try {
      await expect(service.verifyConnection(admin)).resolves.toMatchObject({ verified: false, diagnostic: { code: 'RESEND_SENDER_DOMAIN_UNVERIFIED' } });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally { fetchSpy.mockRestore(); }
  });

  it('does not queue a Resend test message when API authentication or sender verification fails', async () => {
    jest.spyOn(service as any, 'organizationConfig').mockResolvedValue({ provider: 'RESEND', apiKey: 'resend-key', from: 'People <people@example.test>', senderEmail: 'people@example.test' });
    jest.spyOn(service, 'verifyConnection').mockResolvedValue({ verified: false, diagnostic: { code: 'RESEND_SENDER_DOMAIN_UNVERIFIED', message: 'Verify sender domain.' } } as any);

    await expect(service.sendTest(admin, 'controlled@example.test', 'test-request-0003')).rejects.toThrow('Verify sender domain.');
    expect(prisma.emailNotification.upsert).not.toHaveBeenCalled();
  });

  it.each([
    [401, { name: 'invalid_api_key', message: 'Invalid API key' }, true, 'Resend API authentication failed.'],
    [403, { name: 'validation_error', message: 'Sandbox mode only allows the verified account recipient.' }, true, 'Sandbox mode only allows the verified account recipient.'],
    [422, { name: 'validation_error', message: 'Invalid recipient email' }, true, 'Resend rejected the recipient address.'],
    [429, { name: 'rate_limit_exceeded', message: 'Rate limit reached' }, false, 'Resend rate limit reached.'],
    [503, { name: 'application_error', message: 'Temporarily unavailable' }, false, 'Resend is temporarily unavailable.'],
  ])('classifies Resend HTTP %s as permanent=%s and produces a safe actionable message', async (status, body, permanent, message) => {
    const details = await (service as any).resendFailure(new Response(JSON.stringify(body), { status }));
    expect(details.permanent).toBe(permanent);
    expect((service as any).providerMessage(details)).toContain(message);
    expect(JSON.stringify(details)).not.toContain('resend-key');
  });

  it('rejects email administration for employee users', async () => {
    await expect(service.getConfiguration({ sub: 'employee', orgId: 'org-1', role: 'employee' } as any)).rejects.toThrow(ForbiddenException);
  });

  it('retries failed email only inside the administrator organization and resets its bounded attempt window', async () => {
    prisma.emailNotification.findFirst.mockResolvedValue({ templateKey: 'employee_welcome', relatedEntityType: 'EmployeeProfile', relatedEntityId: 'profile-1' });
    prisma.emailNotification.updateMany.mockResolvedValue({ count: 1 });
    prisma.auditLog.create.mockResolvedValue({});

    await expect(service.retry(admin, 'mail-1')).resolves.toEqual({ queued: true });
    expect(prisma.emailNotification.updateMany).toHaveBeenCalledWith({
      where: { id: 'mail-1', organizationId: 'org-1', status: 'FAILED' },
      data: expect.objectContaining({ status: 'RETRYING', attempts: 0, lockedAt: null }),
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-1', entityId: 'mail-1' }) }));
  });

  it('does not retry an expired invitation link', async () => {
    prisma.emailNotification.findFirst.mockResolvedValue({ templateKey: 'account_access', relatedEntityType: 'OrganizationInvitation', relatedEntityId: 'invite-1' });
    prisma.organizationInvitation.findFirst.mockResolvedValue({ status: 'PENDING', expiresAt: new Date(Date.now() - 1000) });
    await expect(service.retry(admin, 'mail-invite')).rejects.toThrow('invitation is no longer valid');
    expect(prisma.organizationInvitation.findFirst).toHaveBeenCalledWith({ where: { id: 'invite-1', organizationId: 'org-1' }, select: { status: true, expiresAt: true } });
    expect(prisma.emailNotification.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: 'EAUTH', responseCode: 535, command: 'AUTH', response: '535 Authentication failed for person@example.test' }, { errorCode: 'SMTP_EAUTH_535', permanent: true, smtpResponseCode: 535, command: 'AUTH' }],
    [{ code: 'ESOCKET', responseCode: 421, command: 'CONN', response: '421 temporary connection failure' }, { errorCode: 'SMTP_ESOCKET_421', permanent: false, smtpResponseCode: 421, command: 'CONN' }],
    [{ code: 'ESOCKET', response: 'TLS certificate verification failed for person@example.test' }, { errorCode: 'EMAIL_SMTP_TLS_FAILURE_ESOCKET', permanent: true }],
    [{ name: 'TypeError', message: 'fetch failed', cause: { code: 'ENOTFOUND' } }, { errorCode: 'EMAIL_PROVIDER_NETWORK_ENOTFOUND', permanent: false }],
    [{ code: 'EENVELOPE', responseCode: 550, command: 'RCPT', response: '550 rejected person@example.test' }, { errorCode: 'SMTP_EENVELOPE_550', permanent: true, smtpResponseCode: 550, command: 'RCPT' }],
    [{ message: 'EMAIL_PROVIDER_HTTP_401', providerStatus: 401, providerCode: 'invalid_api_key', providerMessage: 'token=verysecret' }, { errorCode: 'EMAIL_PROVIDER_HTTP_401', permanent: true, providerStatus: 401 }],
    [{ message: 'EMAIL_PROVIDER_HTTP_429', providerStatus: 429 }, { errorCode: 'EMAIL_PROVIDER_HTTP_429', permanent: false, providerStatus: 429 }],
    [{ message: 'EMAIL_PROVIDER_HTTP_503', providerStatus: 503 }, { errorCode: 'EMAIL_PROVIDER_HTTP_503', permanent: false, providerStatus: 503 }],
  ])('classifies provider failures without retaining addresses or credentials', (input, expected) => {
    const failure = input as Record<string, unknown>;
    const error = failure.name === 'TypeError'
      ? new TypeError(String(failure.message ?? 'provider network failure'), { cause: failure.cause })
      : Object.assign(new Error(String(failure.message ?? 'SMTP failure')), failure);
    const details = (service as any).deliveryFailure(error);
    expect(details).toMatchObject(expected);
    expect(details.responseText).not.toContain('person@example.test');
    expect(details.responseText).not.toContain('verysecret');
  });

  it('captures HTTP provider error code and sanitized message without logging the response body', async () => {
    process.env.EMAIL_PROVIDER_URL = 'https://mailer.example.test/send';
    process.env.EMAIL_PROVIDER_API_KEY = 'provider-secret';
    prisma.emailConfiguration.findUnique.mockResolvedValue(null);
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ code: 'sender_rejected', message: 'sender sender@example.test was rejected; token=secret-value' }), { status: 401 }));
    try {
      await expect((service as any).deliver(null, 'recipient@example.test', { subject: 'test', text: 'test', html: '' })).rejects.toMatchObject({ providerStatus: 401, providerCode: 'sender_rejected' });
      const details = (service as any).deliveryFailure(new Error('EMAIL_PROVIDER_HTTP_401'));
      expect(details.errorCode).toBe('EMAIL_PROVIDER_HTTP_401');
      const enriched = (service as any).deliveryFailure(Object.assign(new Error('EMAIL_PROVIDER_HTTP_401'), { providerStatus: 401, providerCode: 'sender_rejected', providerMessage: 'sender sender@example.test rejected; token=secret-value' }));
      expect(enriched.responseText).not.toContain('sender@example.test');
      expect(enriched.responseText).not.toContain('secret-value');
    } finally {
      fetchSpy.mockRestore();
      delete process.env.EMAIL_PROVIDER_URL;
      delete process.env.EMAIL_PROVIDER_API_KEY;
    }
  });

  it('returns generic SQLSTATE diagnostics without logging recipient, message, or database credentials', () => {
    const error = new Prisma.PrismaClientKnownRequestError('Raw query failed', {
      code: 'P2010', clientVersion: '6.19.3',
      meta: { code: '42P01', message: 'relation "EmailNotification" does not exist; user@example.test https://db.example.test/?password=secret' },
    });
    const details = (service as any).queueErrorDetails(error);

    expect(details).toMatchObject({ code: 'P2010', sqlState: '42P01' });
    expect(details.message).toBe('A required database table is unavailable.');
    expect(details.message).not.toContain('user@example.test');
    expect(details.message).not.toContain('password=secret');
  });

  it('keeps notification enqueue available when the optional email configuration table is not migrated', async () => {
    const client: any = {
      organization: { findFirst: jest.fn().mockResolvedValue(null) },
      emailConfiguration: { findUnique: jest.fn().mockRejectedValue(new Prisma.PrismaClientKnownRequestError('sensitive SQL details', { code: 'P2021', clientVersion: '6.19.3', meta: { modelName: 'EmailConfiguration' } })) },
      emailNotification: { upsert: jest.fn().mockResolvedValue({ id: 'mail-1' }) },
    };
    const warning = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);

    await expect(service.enqueue(client, { organizationId: 'org-1', recipient: 'person@example.test', category: 'EMPLOYEE_WELCOME', templateKey: 'employee_welcome', idempotencyKey: 'schema-fallback:1', data: { employeeName: 'Alex' } })).resolves.toEqual({ id: 'mail-1' });

    expect(warning).toHaveBeenCalledWith(expect.stringContaining('20261212170000_email_configuration'));
  });

  it('checks queue schema before polling and backs off with an actionable migration warning when tables are absent', async () => {
    prisma.$queryRaw.mockResolvedValue([{ ready: false }]);
    const schedule = jest.spyOn(service as any, 'schedule').mockImplementation(() => undefined);
    const warning = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);

    await service.processQueue();

    expect(prisma.emailNotification.findMany).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('20261212160000_email_notifications'));
    expect(schedule).toHaveBeenCalledWith(expect.any(Number));
    expect((service as any).consecutiveQueueFailures).toBe(1);
  });

  it('claims a due queue item with a tenant-scoped compare-and-set update', async () => {
    const item = { id: 'mail-1', organizationId: 'org-1', status: 'PROCESSING', attempts: 1, maxAttempts: 8, recipient: 'person@example.test', encryptedPayload: 'ciphertext' };
    prisma.emailNotification.findMany.mockResolvedValue([{ id: item.id, organizationId: 'org-1', status: 'PENDING', attempts: 0, maxAttempts: 8 }]);
    prisma.emailNotification.updateMany.mockResolvedValue({ count: 1 });
    prisma.emailNotification.findFirst.mockResolvedValue(item);

    await expect((service as any).claimNext()).resolves.toEqual(item);
    expect(prisma.emailNotification.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'mail-1', organizationId: 'org-1', attempts: 0, maxAttempts: 8, status: 'PENDING' }),
      data: expect.objectContaining({ status: 'PROCESSING', attempts: { increment: 1 } }),
    }));
    expect(prisma.emailNotification.findFirst).toHaveBeenCalledWith({ where: { id: 'mail-1', organizationId: 'org-1', status: 'PROCESSING' } });
  });

  it('does not process an item claimed concurrently by another worker', async () => {
    prisma.emailNotification.findMany.mockResolvedValue([{ id: 'mail-1', organizationId: 'org-1', status: 'PENDING', attempts: 0, maxAttempts: 8 }]);
    prisma.emailNotification.updateMany.mockResolvedValue({ count: 0 });

    await expect((service as any).claimNext()).resolves.toBeNull();
    expect(prisma.emailNotification.findFirst).not.toHaveBeenCalled();
  });

  it('moves stale exhausted items to FAILED with a durable attempt record', async () => {
    prisma.emailNotification.findMany.mockResolvedValue([{ id: 'mail-1', organizationId: 'org-1', status: 'PROCESSING', attempts: 8, maxAttempts: 8 }]);
    prisma.emailNotification.updateMany.mockResolvedValue({ count: 1 });
    prisma.emailDeliveryAttempt.create.mockResolvedValue({ id: 'attempt-1' });

    await expect((service as any).claimNext()).resolves.toBeNull();
    expect(prisma.emailNotification.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED', failureReason: 'MAX_ATTEMPTS_EXCEEDED' }) }));
    expect(prisma.emailDeliveryAttempt.create).toHaveBeenCalledWith({ data: { emailNotificationId: 'mail-1', status: 'FAILED', errorCode: 'MAX_ATTEMPTS_EXCEEDED' } });
  });

  it('makes transport-not-configured failures recoverable without repeated automatic retries', async () => {
    const payload = (service as any).encrypt({ subject: 'Test', text: 'test body', html: '' });
    const item = { id: 'mail-1', organizationId: 'org-1', recipient: 'person@example.test', encryptedPayload: payload, attempts: 1, maxAttempts: 8 };
    (service as any).claimNext = jest.fn().mockResolvedValueOnce(item).mockResolvedValueOnce(null);
    (service as any).deliver = jest.fn().mockRejectedValue(new Error('EMAIL_TRANSPORT_NOT_CONFIGURED'));
    prisma.emailDeliveryAttempt.create.mockResolvedValue({ id: 'attempt-1' });
    prisma.emailNotification.update.mockResolvedValue({});

    await service.processQueue();

    expect(prisma.emailNotification.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'mail-1' }, data: expect.objectContaining({ status: 'FAILED', failureReason: 'EMAIL_TRANSPORT_NOT_CONFIGURED' }) }));
    expect(prisma.emailDeliveryAttempt.create).toHaveBeenCalledWith({ data: expect.objectContaining({ emailNotificationId: 'mail-1', status: 'FAILED', errorCode: 'EMAIL_TRANSPORT_NOT_CONFIGURED', provider: 'ORGANIZATION', failureMessage: 'No organization email provider is configured. Save verified sender settings and provider credentials.' }) });
    expect(prisma.emailNotification.update.mock.calls[0][0].data.encryptedPayload).toBeUndefined();
  });

  it('logs tenant and related-record correlation for a sanitized delivery failure', async () => {
    const payload = (service as any).encrypt({ subject: 'Invitation', text: 'test body', html: '' });
    const item = { id: 'notification-1', organizationId: 'org-1', category: 'ACCOUNT_ACCESS', relatedEntityType: 'OrganizationInvitation', relatedEntityId: 'invitation-1', recipient: 'private@example.test', encryptedPayload: payload, attempts: 1, maxAttempts: 8 };
    (service as any).claimNext = jest.fn().mockResolvedValueOnce(item).mockResolvedValueOnce(null);
    (service as any).deliver = jest.fn().mockRejectedValue(Object.assign(new Error('535 Authentication failed for private@example.test token=private-token'), { code: 'EAUTH', responseCode: 535, command: 'AUTH' }));
    prisma.emailDeliveryAttempt.create.mockResolvedValue({ id: 'attempt-1' });
    prisma.emailNotification.update.mockResolvedValue({});
    const warning = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);

    await service.processQueue();

    const event = JSON.parse(warning.mock.calls[0]![0] as string);
    expect(event).toMatchObject({ event: 'email.delivery.failed', notificationId: 'notification-1', organizationId: 'org-1', category: 'ACCOUNT_ACCESS', relatedEntityType: 'OrganizationInvitation', relatedEntityId: 'invitation-1', attempts: 1, status: 'FAILED', errorCode: 'SMTP_EAUTH_535', smtpResponseCode: 535, command: 'AUTH' });
    expect(JSON.stringify(event)).not.toContain('private@example.test');
    expect(JSON.stringify(event)).not.toContain('private-token');
  });

  it('logs accepted delivery with tenant correlation but no recipient data', async () => {
    const payload = (service as any).encrypt({ subject: 'Test', text: 'test body', html: '' });
    const item = { id: 'notification-test', organizationId: 'org-1', category: 'SYSTEM_TEST', relatedEntityType: 'EmailTest', relatedEntityId: 'test-1', recipient: 'private@example.test', encryptedPayload: payload, attempts: 1, maxAttempts: 8 };
    (service as any).claimNext = jest.fn().mockResolvedValueOnce(item).mockResolvedValueOnce(null);
    (service as any).deliver = jest.fn().mockResolvedValue(undefined);
    prisma.emailDeliveryAttempt.create.mockResolvedValue({ id: 'attempt-1' });
    prisma.emailNotification.update.mockResolvedValue({});
    const log = jest.spyOn((service as any).logger, 'log').mockImplementation(() => undefined);

    await service.processQueue();

    const event = JSON.parse(log.mock.calls[0]![0] as string);
    expect(event).toMatchObject({ event: 'email.delivery.accepted', notificationId: 'notification-test', organizationId: 'org-1', category: 'SYSTEM_TEST', relatedEntityType: 'EmailTest', relatedEntityId: 'test-1', attempts: 1, providerAccepted: true });
    expect(JSON.stringify(event)).not.toContain('private@example.test');
    expect(prisma.emailNotification.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'SENT' }) }));
  });
});
