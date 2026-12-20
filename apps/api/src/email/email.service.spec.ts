import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { EmailService } from './email.service';

describe('EmailService', () => {
  const key = 'a'.repeat(64);
  let service: EmailService;
  const prisma: any = {
    organization: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn() },
    emailConfiguration: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn(), update: jest.fn() },
    emailNotification: { upsert: jest.fn(), findMany: jest.fn(), findFirst: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
    emailDeliveryAttempt: { create: jest.fn() },
    auditLog: { create: jest.fn() },
    $queryRaw: jest.fn().mockResolvedValue([{ ready: true }]),
    $transaction: jest.fn((work: (client: unknown) => unknown) => typeof work === 'function' ? work(prisma) : Promise.all(work as unknown as Promise<unknown>[])),
  };
  const admin = { sub: 'user-1', orgId: 'org-1', role: 'org_admin' } as any;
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
    expect(JSON.stringify(result)).not.toContain('username');
  });

  it('rejects email administration for employee users', async () => {
    await expect(service.getConfiguration({ sub: 'employee', orgId: 'org-1', role: 'employee' } as any)).rejects.toThrow(ForbiddenException);
  });

  it('retries failed email only inside the administrator organization and resets its bounded attempt window', async () => {
    prisma.emailNotification.updateMany.mockResolvedValue({ count: 1 });
    prisma.auditLog.create.mockResolvedValue({});

    await expect(service.retry(admin, 'mail-1')).resolves.toEqual({ queued: true });
    expect(prisma.emailNotification.updateMany).toHaveBeenCalledWith({
      where: { id: 'mail-1', organizationId: 'org-1', status: 'FAILED' },
      data: expect.objectContaining({ status: 'RETRYING', attempts: 0, failureReason: null, lockedAt: null }),
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-1', entityId: 'mail-1' }) }));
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
    expect(prisma.emailDeliveryAttempt.create).toHaveBeenCalledWith({ data: { emailNotificationId: 'mail-1', status: 'FAILED', errorCode: 'EMAIL_TRANSPORT_NOT_CONFIGURED' } });
    expect(prisma.emailNotification.update.mock.calls[0][0].data.encryptedPayload).toBeUndefined();
  });
});
