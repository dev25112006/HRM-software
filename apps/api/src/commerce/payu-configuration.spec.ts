import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { CommerceService } from './commerce.service';

const envKeys = ['FILE_STORAGE_ENCRYPTION_KEY', 'PAYMENT_PROVIDER_MODE', 'PAYU_ENV', 'PAYU_MERCHANT_KEY', 'PAYU_MERCHANT_SALT', 'PAYU_SUCCESS_URL', 'PAYU_FAILURE_URL', 'PAYU_WEBHOOK_URL'] as const;
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

describe('PayU platform configuration', () => {
  let service: CommerceService;
  let stored: Record<string, unknown> | null;
  let prisma: any;
  const audits: unknown[] = [];

  beforeEach(() => {
    jest.clearAllMocks();
    for (const key of envKeys) delete process.env[key];
    process.env.FILE_STORAGE_ENCRYPTION_KEY = 'a'.repeat(64);
    stored = null;
    audits.length = 0;
    const upsert = jest.fn(async ({ create, update }: any) => {
      stored = (update?.value ?? create.value) as Record<string, unknown>;
      return { key: 'payments.payu', value: stored };
    });
    const auditCreate = jest.fn(async ({ data }: any) => { audits.push(data); return data; });
    prisma = {
      platformSetting: { findUnique: jest.fn(async () => stored ? { key: 'payments.payu', value: stored } : null) },
      commercePayment: { findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0) },
      $transaction: jest.fn(async (callback: (tx: any) => unknown) => callback({ platformSetting: { upsert }, auditLog: { create: auditCreate } })),
    };
    service = new CommerceService(prisma, {} as never);
  });

  afterAll(() => {
    for (const key of envKeys) {
      const value = originalEnv[key];
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });

  const validInput = () => ({
    merchantKey: 'merchant-key-test',
    merchantSalt: 'merchant-salt-test',
    environment: 'test' as const,
    successUrl: 'https://api.example.test/api/v1/payments/payu/return',
    failureUrl: 'https://api.example.test/api/v1/payments/payu/return',
    webhookUrl: 'https://api.example.test/api/v1/webhooks/payu',
    enabled: true,
  });

  it('encrypts merchant credentials at rest and never includes plaintext in status or audit responses', async () => {
    const input = validInput();
    const status = await service.updatePayuConfiguration(input, 'platform-admin');
    expect(stored?.encryptedMerchantKey).not.toBe(input.merchantKey);
    expect(stored?.encryptedMerchantSalt).not.toBe(input.merchantSalt);
    expect(stored?.encryptedMerchantKey).toEqual(expect.stringMatching(/^[^.]+\.[^.]+\.[^.]+$/));
    expect(status).toMatchObject({ enabled: true, configured: true, configurationStatus: 'ENABLED', merchantKeyConfigured: true, merchantSaltConfigured: true });
    expect(JSON.stringify(status)).not.toContain(input.merchantKey);
    expect(JSON.stringify(status)).not.toContain(input.merchantSalt);
    expect(JSON.stringify(audits)).not.toContain(input.merchantKey);
    expect(JSON.stringify(audits)).not.toContain(input.merchantSalt);
    expect((await (service as any).payuConfiguration()).merchantKey).toBe(input.merchantKey);
  });

  it('preserves saved credentials when secret inputs are blank and clears them only on explicit request', async () => {
    const input = validInput();
    await service.updatePayuConfiguration(input, 'platform-admin');
    const savedKey = stored?.encryptedMerchantKey;
    const savedSalt = stored?.encryptedMerchantSalt;

    await service.updatePayuConfiguration({ enabled: true, failureUrl: 'https://api.example.test/payu/failure' }, 'platform-admin');
    expect(stored?.encryptedMerchantKey).toBe(savedKey);
    expect(stored?.encryptedMerchantSalt).toBe(savedSalt);
    expect((await (service as any).payuConfiguration()).merchantSalt).toBe(input.merchantSalt);

    const status = await service.updatePayuConfiguration({ enabled: false, clearMerchantSalt: true }, 'platform-admin');
    expect(stored?.encryptedMerchantSalt).toBeUndefined();
    expect(status.merchantSaltConfigured).toBe(false);
    expect(stored?.encryptedMerchantKey).toBe(savedKey);
  });

  it('rejects enabling without both credentials and both callback URLs', async () => {
    await expect(service.updatePayuConfiguration({ enabled: true, environment: 'test' }, 'platform-admin'))
      .rejects.toThrow('PAYU_CREDENTIALS_AND_CALLBACK_URLS_REQUIRED_BEFORE_ENABLE');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    { successUrl: 'http://api.example.test/return' },
    { failureUrl: 'https://user:password@api.example.test/return' },
    { webhookUrl: 'https://api.example.test/webhook#fragment' },
  ])('rejects unsafe callback URL configuration', async (changes) => {
    await expect(service.updatePayuConfiguration({ ...validInput(), ...changes }, 'platform-admin')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects unsupported environment values and encrypted writes without the server encryption key', async () => {
    await expect(service.updatePayuConfiguration({ ...validInput(), environment: 'live' as never }, 'platform-admin')).rejects.toThrow('PAYU_ENVIRONMENT_INVALID');
    delete process.env.FILE_STORAGE_ENCRYPTION_KEY;
    await expect(service.updatePayuConfiguration(validInput(), 'platform-admin')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it.each([
    ['test', 'https://test.payu.in/_payment', 'https://test.payu.in/merchant/postservice.php?form=2'],
    ['production', 'https://secure.payu.in/_payment', 'https://info.payu.in/merchant/postservice.php?form=2'],
  ] as const)('uses the official PayU %s endpoints from persisted settings', async (environment, paymentUrl, verifyPaymentUrl) => {
    await service.updatePayuConfiguration({ ...validInput(), environment }, 'platform-admin');
    await expect((service as any).payuConfiguration()).resolves.toMatchObject({ environment, paymentUrl, verifyPaymentUrl });
    await expect(service.isAiTokenPaymentReady()).resolves.toBe(true);
  });
});
