import { CommerceService } from './commerce.service';

const envKeys = ['PAYMENT_PROVIDER_MODE', 'PAYU_ENV', 'PAYU_MERCHANT_KEY', 'PAYU_MERCHANT_SALT', 'PAYU_PAYMENT_URL', 'PAYU_VERIFY_PAYMENT_URL', 'PAYU_SUCCESS_URL', 'PAYU_FAILURE_URL', 'PAYU_WEBHOOK_URL'] as const;
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

describe('PayU environment configuration', () => {
  let service: CommerceService;
  const platformSetting = { findUnique: jest.fn(), upsert: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
    for (const key of envKeys) delete process.env[key];
    platformSetting.findUnique.mockResolvedValue({ value: { managedByPlatform: true, encryptedMerchantSalt: 'ignored' } });
    const prisma: any = { platformSetting, commercePayment: { findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0) } };
    service = new CommerceService(prisma, {} as never);
  });

  afterAll(() => {
    for (const key of envKeys) {
      const value = originalEnv[key];
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });

  const configure = () => Object.assign(process.env, {
    PAYMENT_PROVIDER_MODE: 'payu', PAYU_ENV: 'test', PAYU_MERCHANT_KEY: 'test-merchant-key', PAYU_MERCHANT_SALT: 'test-merchant-salt',
    PAYU_SUCCESS_URL: 'https://api.example.test/api/v1/payments/payu/return', PAYU_FAILURE_URL: 'https://api.example.test/api/v1/payments/payu/return',
    PAYU_WEBHOOK_URL: 'https://api.example.test/api/v1/webhooks/payu',
  });

  it('loads merchant credentials and official endpoints from API environment variables only', async () => {
    configure();
    await expect((service as any).payuConfiguration()).resolves.toMatchObject({
      environment: 'test', merchantKey: 'test-merchant-key', merchantSalt: 'test-merchant-salt',
      paymentUrl: 'https://test.payu.in/_payment', verifyPaymentUrl: 'https://test.payu.in/merchant/postservice.php?form=2',
    });
    expect(platformSetting.findUnique).not.toHaveBeenCalled();
    expect(platformSetting.upsert).not.toHaveBeenCalled();
  });

  it('keeps payment readiness false when environment credentials or callback URLs are missing', async () => {
    process.env.PAYMENT_PROVIDER_MODE = 'payu';
    await expect(service.isAiTokenPaymentReady()).resolves.toBe(false);
    configure();
    delete process.env.PAYU_FAILURE_URL;
    await expect(service.isAiTokenPaymentReady()).resolves.toBe(false);
  });

  it.each([
    ['production', 'https://secure.payu.in/_payment', 'https://info.payu.in/merchant/postservice.php?form=2'],
    ['test', 'https://test.payu.in/_payment', 'https://test.payu.in/merchant/postservice.php?form=2'],
  ] as const)('selects the %s official payment endpoints', async (environment, paymentUrl, verifyPaymentUrl) => {
    configure(); process.env.PAYU_ENV = environment;
    await expect((service as any).payuConfiguration()).resolves.toMatchObject({ environment, paymentUrl, verifyPaymentUrl });
  });

  it('reports only safe configuration booleans and ignores persisted platform credentials', async () => {
    configure();
    const status = await service.payuConfigurationStatus();
    expect(status).toMatchObject({ configured: true, enabled: true, merchantKeyConfigured: true, merchantSaltConfigured: true, callbackUrlsConfigured: true, webhookUrlConfigured: true });
    expect(JSON.stringify(status)).not.toContain('test-merchant-key');
    expect(JSON.stringify(status)).not.toContain('test-merchant-salt');
    expect(platformSetting.findUnique).not.toHaveBeenCalled();
  });
});
