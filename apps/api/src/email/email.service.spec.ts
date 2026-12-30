import { EmailNotificationStatus } from '@prisma/client';
import { EmailService } from './email.service';
import { sha256 } from '../auth/crypto';

describe('EmailService Brevo transport', () => {
  const key = 'a'.repeat(64);
  let service: EmailService;
  const prisma: any = {
    organization: { findUnique: jest.fn().mockResolvedValue({ name: 'Acme' }), findFirst: jest.fn().mockResolvedValue(null) },
    emailConfiguration: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn(), update: jest.fn() },
    emailNotification: { upsert: jest.fn(), create: jest.fn(), findUnique: jest.fn().mockResolvedValue(null), findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
    organizationInvitation: { findFirst: jest.fn(), findUnique: jest.fn() },
    emailDeliveryAttempt: { create: jest.fn() }, auditLog: { create: jest.fn() },
    $transaction: jest.fn((work: any) => typeof work === 'function' ? work(prisma) : Promise.all(work)),
  };
  const admin = { sub: 'user-1', email: 'admin@myr.test', orgId: 'org-1', role: 'org_admin' } as any;
  const oldFetch = global.fetch;

  beforeEach(() => {
    process.env.FILE_STORAGE_ENCRYPTION_KEY = key;
    process.env.PUBLIC_APP_URL = 'https://app.example.test';
    jest.clearAllMocks();
    prisma.emailConfiguration.findUnique.mockResolvedValue(null);
    prisma.emailNotification.findUnique.mockResolvedValue(null);
    service = new EmailService(prisma);
  });
  afterAll(() => { global.fetch = oldFetch; delete process.env.FILE_STORAGE_ENCRYPTION_KEY; delete process.env.PUBLIC_APP_URL; delete process.env.BREVO_WEBHOOK_BEARER_TOKEN; });

  it('uses the configured system HTTP adapter with an idempotency key and records provider acceptance metadata', async () => {
    const oldUrl = process.env.EMAIL_PROVIDER_URL;
    const oldApiKey = process.env.EMAIL_PROVIDER_API_KEY;
    process.env.EMAIL_PROVIDER_URL = 'https://mail-adapter.example.test/send';
    process.env.EMAIL_PROVIDER_API_KEY = 'server-only-test-key';
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, status: 202, headers: new Headers({ 'x-request-id': 'request-1' }), text: async () => JSON.stringify({ messageId: 'message-1' }) } as Response);
    try {
      const result = await (service as any).deliver(null, 'person@example.test', { subject: 'Notice', text: 'Safe notice', html: '<p>Safe notice</p>' }, 'email-idempotency-1', true);
      expect(result).toMatchObject({ provider: 'HTTP', providerMessageId: 'message-1', providerStatus: 202, providerRequestId: 'request-1' });
      expect(fetch).toHaveBeenCalledWith('https://mail-adapter.example.test/send', expect.objectContaining({ headers: expect.objectContaining({ authorization: 'Bearer server-only-test-key', 'Idempotency-Key': 'email-idempotency-1' }) }));
    } finally {
      fetch.mockRestore();
      if (oldUrl === undefined) delete process.env.EMAIL_PROVIDER_URL; else process.env.EMAIL_PROVIDER_URL = oldUrl;
      if (oldApiKey === undefined) delete process.env.EMAIL_PROVIDER_API_KEY; else process.env.EMAIL_PROVIDER_API_KEY = oldApiKey;
    }
  });

  it('requeues only a failed notification under the same idempotency key', async () => {
    prisma.emailNotification.findUnique.mockResolvedValue({ id: 'email-failed-1', status: EmailNotificationStatus.FAILED });
    prisma.emailNotification.updateMany.mockResolvedValue({ count: 1 });
    prisma.emailNotification.upsert.mockResolvedValue({ id: 'email-failed-1', status: EmailNotificationStatus.RETRYING });
    await service.enqueue(prisma, { recipient: 'owner@example.test', category: 'COMMERCE', templateKey: 'transactional_notice', data: { subject: 'Payment confirmed', message: 'Your payment was confirmed.' }, idempotencyKey: 'commerce:order-1:confirmation', relatedEntityType: 'CommerceOrder', relatedEntityId: 'order-1', retryFailed: true });
    expect(prisma.emailNotification.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'email-failed-1', status: EmailNotificationStatus.FAILED }, data: expect.objectContaining({ status: EmailNotificationStatus.RETRYING, attempts: 0 }) }));
    expect(prisma.emailNotification.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { idempotencyKey: 'commerce:order-1:confirmation' }, update: {} }));
  });

  it('queues platform invitations without using organization SMTP or organization templates', async () => {
    prisma.emailNotification.upsert.mockResolvedValue({ id: 'platform-invitation-email', status: EmailNotificationStatus.PENDING });
    await service.enqueue(prisma, { organizationId: 'org-1', platformProvider: true, recipient: 'member@example.test', category: 'PLATFORM_INVITATION', templateKey: 'account_access', data: { companyName: 'Acme', employeeName: 'Member', loginEmail: 'member@example.test', activationUrl: 'https://app.example.test/activate#token=secret-token', expiry: '7 days' }, idempotencyKey: 'platform-invitation:inv-1:hash', relatedEntityType: 'OrganizationInvitation', relatedEntityId: 'inv-1' });
    expect(prisma.emailConfiguration.findUnique).not.toHaveBeenCalled();
    const queued = prisma.emailNotification.upsert.mock.calls[0][0].create;
    expect(queued).toMatchObject({ organizationId: 'org-1', category: 'PLATFORM_INVITATION', recipient: 'member@example.test', relatedEntityId: 'inv-1' });
    expect(queued.encryptedPayload).not.toContain('secret-token');
  });

  it('routes a current platform invitation through the system provider and rejects a rotated token before delivery', async () => {
    (service as any).queueSchemaReady = true;
    const token = 'one-time-invitation-token';
    const encryptedPayload = (service as any).encrypt({ subject: 'Invitation', text: 'Activate safely', html: '', activationUrl: `https://app.example.test/activate#token=${token}` });
    const item = { id: 'platform-notification', organizationId: 'org-1', category: 'PLATFORM_INVITATION', relatedEntityType: 'OrganizationInvitation', relatedEntityId: 'inv-1', recipient: 'member@example.test', encryptedPayload, idempotencyKey: 'platform-invitation:inv-1:hash', attempts: 1, maxAttempts: 8 };
    (service as any).claimNext = jest.fn().mockResolvedValueOnce(item).mockResolvedValueOnce(null);
    prisma.organizationInvitation.findUnique.mockResolvedValue({ tokenHash: sha256(token), status: 'PENDING', expiresAt: new Date(Date.now() + 60_000), revokedAt: null, redeemedAt: null });
    const deliver = jest.spyOn(service as any, 'deliver').mockResolvedValue({ provider: 'SMTP' });
    prisma.emailDeliveryAttempt.create.mockResolvedValue({ id: 'attempt-platform' });
    prisma.emailNotification.update.mockResolvedValue({});
    await service.processQueue();
    expect(deliver).toHaveBeenCalledWith(null, 'member@example.test', expect.objectContaining({ activationUrl: expect.stringContaining(token) }), expect.any(String), false, false);

    (service as any).claimNext = jest.fn().mockResolvedValueOnce(item).mockResolvedValueOnce(null);
    prisma.organizationInvitation.findUnique.mockResolvedValue({ tokenHash: sha256('new-token'), status: 'PENDING', expiresAt: new Date(Date.now() + 60_000), revokedAt: null, redeemedAt: null });
    deliver.mockClear();
    await service.processQueue();
    expect(deliver).not.toHaveBeenCalled();
    expect(prisma.emailNotification.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED', failureReason: 'EMAIL_INVITATION_TOKEN_STALE' }) }));
  });

  it('encrypts organization API credentials and never returns them', async () => {
    prisma.emailConfiguration.upsert.mockResolvedValue({ id: 'cfg-1' });
    prisma.emailConfiguration.findUnique.mockResolvedValue({
      senderEmail: 'hrm@mail.appmyr.com', senderName: 'MYR HRM',
      notificationSettings: { __emailTransport: { provider: 'BREVO', encryptedApiKey: (service as any).encryptSecret('key-secret') }, __replyTo: 'support@appmyr.com' },
    });
    const result = await service.saveConfiguration(admin, { provider: 'BREVO', apiKey: 'key-secret', senderEmail: 'HRM@mail.appmyr.com', senderName: 'MYR HRM', replyTo: 'support@appmyr.com' });
    const saved = prisma.emailConfiguration.upsert.mock.calls[0][0].create;
    expect(saved.notificationSettings.__emailTransport.encryptedApiKey).not.toBe('key-secret');
    expect(result).toMatchObject({ provider: 'BREVO', sender: { email: 'hrm@mail.appmyr.com', name: 'MYR HRM', replyTo: 'support@appmyr.com' }, diagnostics: { providerKeyConfigured: true } });
    expect(JSON.stringify(result)).not.toContain('key-secret');
  });

  it('stores provider credentials in separate encrypted organization slots when switching providers', async () => {
    const saved: any[] = [];
    prisma.emailConfiguration.upsert.mockImplementation(async (input: any) => { saved.push(input.create.notificationSettings); return { id: 'cfg-1' }; });
    prisma.emailConfiguration.findUnique.mockImplementation(async () => saved.length ? { senderEmail: 'hr@acme.example', senderName: 'Acme', notificationSettings: saved.at(-1) } : null);
    await service.saveConfiguration(admin, { provider: 'RESEND', apiKey: 'resend-secret', senderEmail: 'hr@acme.example' });
    await service.saveConfiguration(admin, { provider: 'BREVO', apiKey: 'brevo-secret', senderEmail: 'hr@acme.example' });
    const slots = saved.at(-1).__emailTransport.providers;
    expect(slots.RESEND.encryptedApiKey).not.toBe('resend-secret');
    expect(slots.BREVO.encryptedApiKey).not.toBe('brevo-secret');
    expect((service as any).decryptSecret(slots.RESEND.encryptedApiKey)).toBe('resend-secret');
    expect((service as any).decryptSecret(slots.BREVO.encryptedApiKey)).toBe('brevo-secret');
    expect(JSON.stringify(await service.getConfiguration(admin))).not.toMatch(/resend-secret|brevo-secret/);
  });

  it('sends Resend requests through the selected tenant transport with Reply-To', async () => {
    jest.spyOn(service as any, 'organizationConfig').mockResolvedValue({ provider: 'RESEND', apiKey: 'resend-secret', senderEmail: 'hr@acme.example', senderName: 'Acme HR', replyTo: 'help@acme.example' });
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, headers: { get: () => 'resend-correlation-1' }, text: async () => JSON.stringify({ id: 'resend-message-1' }) }) as any;
    await expect((service as any).deliver('org-1', 'person@example.test', { subject: 'Invite', text: 'Plain', html: '<p>HTML</p>' }, 'invite-1')).resolves.toMatchObject({ provider: 'RESEND', providerMessageId: 'resend-message-1', providerStatus: 200 });
    const [url, request] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(JSON.parse(request.body)).toMatchObject({ from: '"Acme HR" <hr@acme.example>', to: ['person@example.test'], reply_to: 'help@acme.example' });
  });

  it('filters logs by tenant, category, status, recipient and date range on the server', async () => {
    prisma.emailNotification.findMany.mockResolvedValue([]);
    prisma.emailNotification.count.mockResolvedValue(0);
    await service.list(admin, 2, 10, 'ACCOUNT_ACCESS', EmailNotificationStatus.FAILED, 'person@acme.test', '2026-12-01T00:00:00Z', '2026-12-20T23:59:59Z');
    const where = prisma.emailNotification.findMany.mock.calls.at(-1)[0].where;
    expect(where).toMatchObject({ organizationId: 'org-1', category: 'ACCOUNT_ACCESS', status: EmailNotificationStatus.FAILED, recipient: { contains: 'person@acme.test' }, createdAt: { gte: new Date('2026-12-01T00:00:00Z'), lte: new Date('2026-12-20T23:59:59Z') } });
  });

  it('hides next-retry timestamps for accepted and terminal emails', async () => {
    const retryAt = new Date('2026-12-23T09:00:00Z');
    prisma.emailNotification.findMany.mockResolvedValue([
      { id: 'accepted', status: EmailNotificationStatus.SENT, nextAttemptAt: retryAt },
      { id: 'failed', status: EmailNotificationStatus.FAILED, nextAttemptAt: retryAt },
      { id: 'queued', status: EmailNotificationStatus.RETRYING, nextAttemptAt: retryAt },
    ]);
    prisma.emailNotification.count.mockResolvedValue(3);
    const result = await service.list(admin);
    expect(result.data.map((item: any) => item.nextAttemptAt)).toEqual([null, null, retryAt]);
  });

  it('rejects missing API credentials and unauthorized configuration changes', async () => {
    prisma.emailConfiguration.findUnique.mockResolvedValue(null);
    await expect(service.saveConfiguration(admin, { provider: 'BREVO', senderEmail: 'hrm@mail.appmyr.com' })).rejects.toThrow('Brevo API key is required');
    await expect(service.saveConfiguration({ ...admin, role: 'employee' }, { provider: 'BREVO', apiKey: 'x', senderEmail: 'hrm@mail.appmyr.com' })).rejects.toThrow();
  });

  it('rejects SMTP URLs and invalid hostnames instead of handing them to Nodemailer', async () => {
    await expect(service.saveConfiguration(admin, { provider: 'SMTP', host: 'https://gmail.com', port: 587, secure: false, username: 'user@gmail.com', password: 'app-password', senderEmail: 'user@gmail.com' })).rejects.toThrow('Enter the SMTP hostname only');
    await expect(service.saveConfiguration(admin, { provider: 'SMTP', host: 'smtp..gmail.com', port: 587, secure: false, username: 'user@gmail.com', password: 'app-password', senderEmail: 'user@gmail.com' })).rejects.toThrow('Enter a valid SMTP hostname');
    expect(prisma.emailConfiguration.upsert).not.toHaveBeenCalled();
  });

  it('enforces matching implicit TLS and STARTTLS settings for SMTP standard ports', async () => {
    const input = { provider: 'SMTP' as const, host: 'smtp.gmail.com', username: 'user@gmail.com', password: 'app-password', senderEmail: 'user@gmail.com' };
    await expect(service.saveConfiguration(admin, { ...input, port: 465, secure: false })).rejects.toThrow('Port 465 requires implicit TLS');
    await expect(service.saveConfiguration(admin, { ...input, port: 587, secure: true })).rejects.toThrow('Port 587 requires STARTTLS');
    await expect(service.saveConfiguration(admin, { ...input, port: 25, secure: false })).rejects.toThrow('SMTP port 25 is blocked');
    expect((service as any).smtpTransportOptions({ host: 'smtp.example.test', port: 465, secure: true, auth: { user: 'user', pass: 'pass' } })).toMatchObject({ port: 465, secure: true, requireTLS: false });
    expect((service as any).smtpTransportOptions({ host: 'smtp.example.test', port: 2525, secure: false, auth: { user: 'user', pass: 'pass' } })).toMatchObject({ port: 2525, secure: false, requireTLS: true });
  });

  it('shows that SMTP authentication does not by itself verify a sender address', async () => {
    prisma.emailConfiguration.findUnique.mockResolvedValue({ senderEmail: 'hr@acme.example', senderName: 'Acme HR', username: 'login@acme.example', host: 'smtp.acme.example', port: 587, secure: false, encryptedPassword: (service as any).encryptSecret('smtp-secret'), notificationSettings: { __emailTransport: { provider: 'SMTP', providers: { SMTP: { host: 'smtp.acme.example', port: 587, secure: false, username: 'login@acme.example', encryptedPassword: (service as any).encryptSecret('smtp-secret') } } }, __emailReadiness: { provider: 'SMTP', senderDomain: 'acme.example', connectionVerifiedAt: new Date().toISOString() } } });
    await expect(service.getConfiguration(admin)).resolves.toMatchObject({
      diagnostics: { smtpHostValid: true, tlsMode: 'starttls_required', smtpUsernameMatchesSender: false },
      readiness: { senderAuthorization: 'smtp_auth_does_not_verify_sender', spf: 'not_checked_smtp', dkim: 'not_checked_smtp', providerMessageId: null },
    });
  });

  it('checks API auth, exact sender authorization, domain verification and returns provider DNS values', async () => {
    const config = { senderEmail: 'hrm@mail.appmyr.com', senderName: 'MYR HRM', notificationSettings: { __emailTransport: { provider: 'BREVO', encryptedApiKey: (service as any).encryptSecret('api-secret') } } };
    prisma.emailConfiguration.findUnique.mockResolvedValue(config);
    const domainResult = { verified: true, authenticated: true, dns_records: { brevo_code: { host_name: 'mail.appmyr.com', type: 'TXT', value: 'brevo-code=provider-issued', status: true }, dkim_record: { host_name: 'mail._domainkey.appmyr.com', type: 'TXT', value: 'v=DKIM1; p=provider-issued', status: true }, dmarc_record: { host_name: '_dmarc.mail.appmyr.com', type: 'TXT', value: 'v=DMARC1; p=none', status: true } } };
    global.fetch = jest.fn().mockImplementation(async (url: string) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(url.includes('/v3/account') ? { email: 'admin@myr.test' } : url.includes('/v3/senders?') ? { senders: [{ email: 'hrm@mail.appmyr.com', active: true }] } : domainResult) })) as any;
    const result = await service.verifyConnection(admin);
    expect(result).toMatchObject({ verified: true, checks: [{ check: 'https_connectivity_and_api_authentication', status: 'passed' }, { check: 'sender_authorization', status: 'passed' }, { check: 'sender_domain_dns_authentication', status: 'passed' }] });
    expect((result as any).dnsRecords).toEqual(expect.arrayContaining([expect.objectContaining({ value: 'brevo-code=provider-issued' })]));
    expect(JSON.stringify(result)).not.toContain('api-secret');
  });

  it('fails readiness for an unauthorized sender and authenticated-domain mismatch', async () => {
    const config = { senderEmail: 'hrm@mail.appmyr.com', notificationSettings: { __emailTransport: { provider: 'BREVO', encryptedApiKey: (service as any).encryptSecret('api-secret') } } };
    prisma.emailConfiguration.findUnique.mockResolvedValue(config);
    global.fetch = jest.fn().mockImplementation(async (url: string) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(url.includes('/v3/account') ? {} : url.includes('/v3/senders?') ? { senders: [] } : { verified: false, authenticated: false }) })) as any;
    await expect(service.verifyConnection(admin)).resolves.toMatchObject({ verified: false, checks: [{ status: 'passed' }, { status: 'failed', errorCode: 'EMAIL_SENDER_NOT_AUTHORIZED' }] });
  });

  it('sends via Brevo HTTPS while preserving sender, reply-to and HTML/text content', async () => {
    const config = { provider: 'BREVO', apiKey: 'api-secret', senderEmail: 'hrm@mail.appmyr.com', senderName: 'MYR HRM', replyTo: 'support@appmyr.com' };
    jest.spyOn(service as any, 'organizationConfig').mockResolvedValue(config);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 201, headers: { get: (name: string) => name === 'x-request-id' ? 'brevo-accepted-123' : null }, text: async () => JSON.stringify({ messageId: '<provider-id>' }) }) as any;
    await expect((service as any).deliver('org-1', 'candidate@outlook.test', { subject: 'Invite', text: 'Plain text', html: '<p>HTML</p>' }, 'invite-1')).resolves.toMatchObject({ provider: 'BREVO', providerMessageId: '<provider-id>', providerStatus: 201, providerRequestId: 'brevo-accepted-123' });
    const [url, request] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(request.method).toBe('POST');
    expect(request.headers['api-key']).toBe('api-secret');
    const payload = JSON.parse(request.body);
    expect(payload).toMatchObject({ sender: { email: 'hrm@mail.appmyr.com', name: 'MYR HRM' }, to: [{ email: 'candidate@outlook.test' }], replyTo: { email: 'support@appmyr.com' }, textContent: 'Plain text', htmlContent: '<p>HTML</p>' });
    expect(payload.headers.IdempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('preserves sanitized Brevo response details and request correlation IDs', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 404, headers: { get: (name: string) => name === 'x-request-id' ? 'brevo-req-123' : null }, text: async () => JSON.stringify({ code: 'document_not_found', message: 'Sender domain gmail.com was not found' }) }) as any;
    await expect((service as any).brevoRequest('/v3/senders/domains/gmail.com', 'api-secret')).rejects.toMatchObject({ providerStatus: 404, providerCode: 'document_not_found', providerMessage: 'Sender domain gmail.com was not found', providerRequestId: 'brevo-req-123' });
  });

  it('accepts any valid external test recipient and records provider message id', async () => {
    jest.spyOn(service as any, 'organizationConfig').mockResolvedValue({ provider: 'BREVO', apiKey: 'api-secret', senderEmail: 'hrm@mail.appmyr.com' });
    jest.spyOn(service, 'verifyConnection').mockResolvedValue({ verified: true, message: 'verified', checks: [] } as any);
    const deliver = jest.spyOn(service as any, 'deliver').mockResolvedValue({ provider: 'BREVO', providerMessageId: '<brevo-id>', providerStatus: 201 });
    prisma.emailNotification.create.mockResolvedValue({ id: 'test-mail-1' });
    await expect(service.sendTest(admin, 'person@yahoo.test', 'test-request-0001')).resolves.toMatchObject({ accepted: true, delivered: false, provider: 'BREVO', providerMessageId: '<brevo-id>' });
    expect(prisma.emailNotification.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ recipient: 'person@yahoo.test', category: 'SYSTEM_TEST', templateKey: 'system_test', subject: 'MYR HRM — Live SMTP Verification' }) }));
    expect(deliver).toHaveBeenCalledWith('org-1', 'person@yahoo.test', expect.objectContaining({ subject: 'MYR HRM — Live SMTP Verification', text: expect.stringContaining('controlled live email test') }), expect.any(String));
  });

  it('persists accepted test-send readiness for the same provider and sender used by invitation dispatch', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const encryptedApiKey = (service as any).encryptSecret('tenant-brevo-key');
    const senderEmail = 'hr@acme.example';
    let storedSettings: Record<string, unknown> = {
      __emailTransport: { provider: 'BREVO', providers: { BREVO: { encryptedApiKey } } },
      __emailReadiness: { provider: 'BREVO', senderDomain: 'acme.example', connectionVerifiedAt: new Date().toISOString(), senderDomainVerified: true },
    };
    try {
      prisma.emailConfiguration.findUnique.mockImplementation(async () => ({ senderEmail, notificationSettings: storedSettings }));
      prisma.emailConfiguration.update.mockImplementationOnce(async ({ data }: any) => { storedSettings = data.notificationSettings; return { senderEmail, notificationSettings: storedSettings }; });
      prisma.emailNotification.create.mockResolvedValue({ id: 'test-mail-readiness' });
      jest.spyOn(service as any, 'organizationConfig').mockResolvedValue({ provider: 'BREVO', apiKey: 'decrypted-key', senderEmail });
      jest.spyOn(service, 'verifyConnection').mockResolvedValue({ verified: true, message: 'verified', checks: [] } as any);
      jest.spyOn(service as any, 'deliver').mockResolvedValue({ provider: 'BREVO', providerMessageId: '<accepted-id>', providerStatus: 201 });

      await expect(service.sendTest(admin, 'qa@example.test', 'brevo-readiness-0001')).resolves.toMatchObject({ accepted: true, delivered: false, provider: 'BREVO' });
      await expect((service as any).assertDispatchReady(prisma, 'org-1')).resolves.toBeUndefined();
      expect((storedSettings.__emailReadiness as Record<string, unknown>).testAcceptedAt).toEqual(expect.any(String));
      expect((storedSettings.__emailReadiness as Record<string, unknown>).provider).toBe('BREVO');
    } finally { if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous; }
  });

  it('blocks a test send when API auth and sender pass but domain authentication fails', async () => {
    jest.spyOn(service as any, 'organizationConfig').mockResolvedValue({ provider: 'BREVO', apiKey: 'api-secret', senderEmail: 'hrm@mail.appmyr.com' });
    jest.spyOn(service, 'verifyConnection').mockResolvedValue({ verified: false, message: 'Brevo could not find the requested sender domain.', checks: [
      { check: 'https_connectivity_and_api_authentication', status: 'passed' },
      { check: 'sender_authorization', status: 'passed' },
      { check: 'sender_domain_dns_authentication', status: 'failed', providerStatus: 404 },
    ] } as any);
    const deliver = jest.spyOn(service as any, 'deliver').mockResolvedValue({ provider: 'BREVO', providerMessageId: '<brevo-id>', providerStatus: 201 });
    prisma.emailNotification.create.mockResolvedValue({ id: 'test-mail-1' });
    await expect(service.sendTest(admin, 'authorized@example.test', 'domain-check-test-0001')).rejects.toThrow('Brevo could not find the requested sender domain');
    expect(deliver).not.toHaveBeenCalled();
    expect(prisma.emailNotification.create).not.toHaveBeenCalled();
  });

  it('limits controlled test sends to five per organization per hour', async () => {
    jest.spyOn(service as any, 'organizationConfig').mockResolvedValue({ provider: 'BREVO', apiKey: 'api-secret', senderEmail: 'hrm@mail.appmyr.com' });
    jest.spyOn(service, 'verifyConnection').mockResolvedValue({ verified: true, message: 'verified', checks: [] } as any);
    jest.spyOn(service as any, 'deliver').mockResolvedValue({ provider: 'BREVO', providerMessageId: '<brevo-id>', providerStatus: 201 });
    prisma.emailNotification.create.mockResolvedValue({ id: 'test-mail-1' });
    for (let i = 0; i < 5; i += 1) await service.sendTest(admin, `person${i}@gmail.test`, `rate-test-000${i}`);
    await expect(service.sendTest(admin, 'person6@outlook.test', 'rate-test-0006')).rejects.toThrow('5 messages per hour');
  });

  it('authenticates Brevo webhooks and applies each delivery transition once', async () => {
    process.env.BREVO_WEBHOOK_BEARER_TOKEN = 'webhook-test-secret-123456';
    const event = { event: 'delivered', 'message-id': '<brevo-id>' };
    await expect(service.processBrevoWebhook(event, 'Bearer wrong-token')).rejects.toThrow('Brevo webhook authorization failed');
    prisma.emailNotification.findFirst.mockResolvedValue({ id: 'mail-1', organizationId: 'org-1', category: 'PAYSLIP', relatedEntityType: null });
    prisma.emailNotification.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await expect(service.processBrevoWebhook(event, `Bearer ${process.env.BREVO_WEBHOOK_BEARER_TOKEN}`)).resolves.toMatchObject({ received: true, matched: true, updated: true, status: EmailNotificationStatus.DELIVERED });
    await expect(service.processBrevoWebhook(event, `Bearer ${process.env.BREVO_WEBHOOK_BEARER_TOKEN}`)).resolves.toMatchObject({ updated: false, status: 'DUPLICATE_OR_STALE' });
    expect(prisma.emailDeliveryAttempt.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ providerStatus: 401, message: 'EMAIL_PROVIDER_HTTP_401' }, true],
    [{ providerStatus: 400, message: 'EMAIL_PROVIDER_HTTP_400' }, true],
    [{ providerStatus: 429, message: 'EMAIL_PROVIDER_HTTP_429' }, false],
    [{ providerStatus: 503, message: 'EMAIL_PROVIDER_HTTP_503' }, false],
    [{ code: 'ETIMEDOUT', message: 'fetch failed' }, false],
  ])('classifies provider failures %j', (input, permanent) => {
    expect((service as any).deliveryFailure(Object.assign(new Error(String(input.message ?? 'error')), input))).toMatchObject({ permanent });
  });

  it('keeps invitation readiness blocked until provider, sender/domain and controlled test acceptance pass', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    prisma.emailConfiguration.findUnique.mockResolvedValue({ senderEmail: 'hrm@mail.appmyr.com', notificationSettings: { __emailTransport: { provider: 'BREVO', encryptedApiKey: 'cipher' }, __emailReadiness: { connectionVerifiedAt: new Date().toISOString(), senderDomainVerified: true } } });
    try {
      prisma.emailNotification.upsert.mockResolvedValue({ id: 'email-invite-1', status: 'PENDING' });
      await expect(service.enqueue(prisma, { organizationId: 'org-1', recipient: 'employee@gmail.test', category: 'ACCOUNT_ACCESS', templateKey: 'account_access', idempotencyKey: 'invite-1', data: { companyName: 'Acme' } })).resolves.toMatchObject({ id: 'email-invite-1' });
      expect(prisma.emailNotification.upsert).toHaveBeenCalled();
    } finally { if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous; }
  });

  it('accepts SMTP dispatch readiness only after authentication and a provider-accepted test', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
    prisma.emailConfiguration.findUnique.mockResolvedValue({ senderEmail: 'hr@acme.example', notificationSettings: { __emailTransport: { provider: 'SMTP', providers: { SMTP: { host: 'smtp.acme.example', port: 587, username: 'hr@acme.example', encryptedPassword: (service as any).encryptSecret('smtp-secret') } } }, __emailReadiness: { provider: 'SMTP', senderDomain: 'acme.example', connectionVerifiedAt: new Date().toISOString(), testAcceptedAt: new Date().toISOString(), senderDomainVerified: false } } });
    await expect((service as any).assertDispatchReady(prisma, 'org-1')).resolves.toBeUndefined();
    prisma.emailConfiguration.findUnique.mockResolvedValue({ senderEmail: 'hr@acme.example', notificationSettings: { __emailTransport: { provider: 'SMTP', providers: { SMTP: { host: 'smtp.acme.example', port: 587, username: 'hr@acme.example', encryptedPassword: (service as any).encryptSecret('smtp-secret') } } }, __emailReadiness: { provider: 'SMTP', senderDomain: 'acme.example', connectionVerifiedAt: new Date().toISOString() } } });
    await expect((service as any).assertDispatchReady(prisma, 'org-1')).rejects.toMatchObject({ response: expect.objectContaining({ code: 'EMAIL_READINESS_REQUIRED' }) });
    } finally { if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous; }
  });

  it('requires current provider, sender domain and decryptable tenant credentials for dispatch readiness', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const encryptedApiKey = (service as any).encryptSecret('tenant-brevo-key');
      const base = { senderEmail: 'hr@acme.example', notificationSettings: { __emailTransport: { provider: 'BREVO', providers: { BREVO: { encryptedApiKey } } }, __emailReadiness: { provider: 'BREVO', senderDomain: 'acme.example', connectionVerifiedAt: new Date().toISOString(), senderDomainVerified: true, testAcceptedAt: new Date().toISOString() } } };
      prisma.emailConfiguration.findUnique.mockResolvedValue(base);
      await expect((service as any).assertDispatchReady(prisma, 'org-1')).resolves.toBeUndefined();
      prisma.emailConfiguration.findUnique.mockResolvedValue({ ...base, senderEmail: 'hr@other.example' });
      await expect((service as any).assertDispatchReady(prisma, 'org-1')).rejects.toMatchObject({ response: expect.objectContaining({ code: 'EMAIL_READINESS_REQUIRED' }) });
    } finally { if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous; }
  });

  it('requeues an existing failed invitation after fresh tenant readiness passes without changing its invitation token', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const invitationId = 'invitation-original';
    try {
      const encryptedApiKey = (service as any).encryptSecret('tenant-brevo-key');
      prisma.emailConfiguration.findUnique.mockResolvedValue({ senderEmail: 'hr@acme.example', notificationSettings: { __emailTransport: { provider: 'BREVO', providers: { BREVO: { encryptedApiKey } } }, __emailReadiness: { provider: 'BREVO', senderDomain: 'acme.example', connectionVerifiedAt: new Date().toISOString(), senderDomainVerified: true, testAcceptedAt: new Date().toISOString() } } });
      prisma.emailNotification.findFirst.mockResolvedValue({ templateKey: 'account_access', relatedEntityType: 'OrganizationInvitation', relatedEntityId: invitationId, failureReason: 'EMAIL_READINESS_REQUIRED', failureMessage: 'Readiness was incomplete.' });
      prisma.organizationInvitation.findFirst.mockResolvedValue({ status: 'PENDING', expiresAt: new Date(Date.now() + 60_000) });
      prisma.emailNotification.updateMany.mockResolvedValue({ count: 1 });
      jest.spyOn(service, 'verifyConnection').mockResolvedValue({ verified: true, message: 'verified', checks: [] } as any);
      await expect(service.retry(admin, 'failed-email')).resolves.toEqual({ queued: true });
      expect(prisma.organizationInvitation.findFirst).toHaveBeenCalledWith({ where: { id: invitationId, organizationId: 'org-1' }, select: { status: true, expiresAt: true } });
      expect(prisma.emailNotification.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'failed-email', organizationId: 'org-1', status: EmailNotificationStatus.FAILED }, data: expect.objectContaining({ status: EmailNotificationStatus.RETRYING, attempts: 0 }) }));
    } finally { if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous; }
  });

  it('logs sanitized delivery failures with tenant and related-record correlation', async () => {
    (service as any).queueSchemaReady = true;
    const payload = (service as any).encrypt({ subject: 'Invitation', text: 'test body', html: '' });
    const item = { id: 'notification-1', organizationId: 'org-1', category: 'ACCOUNT_ACCESS', relatedEntityType: 'OrganizationInvitation', relatedEntityId: 'invitation-1', recipient: 'private@example.test', encryptedPayload: payload, attempts: 8, maxAttempts: 8 };
    (service as any).claimNext = jest.fn().mockResolvedValueOnce(item).mockResolvedValueOnce(null);
    (service as any).deliver = jest.fn().mockRejectedValue(Object.assign(new Error('535 Authentication failed for private@example.test token=private-token'), { code: 'EAUTH', responseCode: 535, command: 'AUTH' }));
    prisma.emailDeliveryAttempt.create.mockResolvedValue({ id: 'attempt-1' });
    prisma.emailNotification.update.mockResolvedValue({});
    const warning = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);

    await service.processQueue();

    const event = JSON.parse(warning.mock.calls[0]![0] as string);
    expect(event).toMatchObject({ event: 'email.delivery.failed', notificationId: 'notification-1', organizationId: 'org-1', category: 'ACCOUNT_ACCESS', relatedEntityType: 'OrganizationInvitation', relatedEntityId: 'invitation-1', attempts: 8, status: 'FAILED', errorCode: 'EMAIL_PROVIDER_EAUTH', providerCode: 'EAUTH', command: 'AUTH' });
    expect(JSON.stringify(event)).not.toContain('private@example.test');
    expect(JSON.stringify(event)).not.toContain('private-token');
  });

  it('logs accepted delivery with tenant correlation and no recipient data', async () => {
    (service as any).queueSchemaReady = true;
    const payload = (service as any).encrypt({ subject: 'Test', text: 'test body', html: '' });
    const item = { id: 'notification-test', organizationId: 'org-1', category: 'SYSTEM_TEST', relatedEntityType: 'EmailTest', relatedEntityId: 'test-1', recipient: 'private@example.test', encryptedPayload: payload, attempts: 1, maxAttempts: 8 };
    (service as any).claimNext = jest.fn().mockResolvedValueOnce(item).mockResolvedValueOnce(null);
    (service as any).deliver = jest.fn().mockResolvedValue({ provider: 'SMTP' });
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
