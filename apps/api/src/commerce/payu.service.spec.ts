import { BadGatewayException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CommerceService } from './commerce.service';
import { payuResponseHash } from './payu-hash';

const environmentKeys = ['PAYMENT_PROVIDER_MODE', 'PAYU_ENV', 'PAYU_MERCHANT_KEY', 'PAYU_MERCHANT_SALT', 'PAYU_SUCCESS_URL', 'PAYU_FAILURE_URL', 'PUBLIC_APP_URL'] as const;
const originalEnvironment = Object.fromEntries(environmentKeys.map((key) => [key, process.env[key]]));

describe('PayU payment verification', () => {
  let prisma: any;
  let service: CommerceService;

  beforeEach(() => {
    process.env.PAYMENT_PROVIDER_MODE = 'payu';
    process.env.PAYU_ENV = 'test';
    process.env.PAYU_MERCHANT_KEY = 'test-merchant-key';
    process.env.PAYU_MERCHANT_SALT = 'test-merchant-salt';
    process.env.PAYU_SUCCESS_URL = 'https://api.example.test/api/v1/payments/payu/return';
    process.env.PAYU_FAILURE_URL = 'https://api.example.test/api/v1/payments/payu/return';
    process.env.PUBLIC_APP_URL = 'https://app.example.test';
    prisma = { commercePayment: { findUnique: jest.fn() }, $transaction: jest.fn() };
    service = new CommerceService(prisma, {} as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const key of environmentKeys) {
      const value = originalEnvironment[key];
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });

  function callback(status = 'success') {
    const fields: Record<string, string> = {
      key: 'test-merchant-key', txnid: '0123456789abcdef01234567', amount: '125.00',
      productinfo: 'People Pilot Acme', firstname: 'Dev', lastname: 'User', email: 'dev@example.test',
      status, udf1: 'order-1', udf2: '', udf3: '', udf4: '', udf5: '',
    };
    fields.hash = payuResponseHash(fields, 'test-merchant-salt');
    return fields;
  }

  function payment() {
    return { id: 'payment-1', provider: 'payu', providerPaymentId: '0123456789abcdef01234567', orderId: 'order-1', amountMinor: 12500, currency: 'INR', status: 'PENDING', order: { id: 'order-1', amountMinor: 12500, currency: 'INR', organizationName: 'Acme' } };
  }

  function verification(status = 'success', amount = '125.00', unmappedstatus = status === 'success' ? 'captured' : status) {
    return { status: 1, transaction_details: { '0123456789abcdef01234567': { txnid: '0123456789abcdef01234567', amount, status, unmappedstatus, mihpayid: 'payu-ref-1' } } };
  }

  it('rejects a forged callback before database lookup or verification', async () => {
    const fields = { ...callback(), hash: '0'.repeat(128) };
    await expect(service.processPayuNotification(fields)).rejects.toThrow(UnauthorizedException);
    expect(prisma.commercePayment.findUnique).not.toHaveBeenCalled();
  });

  it('does not activate the order when the provider amount does not match', async () => {
    prisma.commercePayment.findUnique.mockResolvedValue(payment());
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => verification('success', '1.00') } as Response);
    await expect(service.processPayuNotification(callback())).rejects.toThrow(BadGatewayException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('activates only a captured payment returned by Verify Payment and enqueues provisioning once', async () => {
    prisma.commercePayment.findUnique.mockResolvedValue(payment());
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => verification() } as Response);
    const tx = {
      paymentWebhookEvent: { create: jest.fn().mockResolvedValue({ id: 'event-1' }), update: jest.fn() },
      commercePayment: { findUnique: jest.fn().mockResolvedValue({ status: 'PENDING' }), update: jest.fn() },
      commerceInvoice: { upsert: jest.fn() },
      commerceOrder: { updateMany: jest.fn() },
      commerceOutbox: { createMany: jest.fn() },
    };
    prisma.$transaction.mockImplementation((fn: (value: unknown) => unknown) => fn(tx));
    await expect(service.processPayuNotification(callback())).resolves.toMatchObject({ accepted: true, duplicate: false, status: 'SUCCEEDED' });
    expect(tx.commercePayment.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'SUCCEEDED', verifiedAt: expect.any(Date) }) }));
    expect(tx.commerceOrder.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'PAID' } }));
    expect(tx.commerceOutbox.createMany).toHaveBeenCalledWith({ data: [{ orderId: 'order-1', eventType: 'PAID_ORDER_PROVISIONING' }], skipDuplicates: true });
  });

  it('leaves a successful but uncaptured authorization pending', async () => {
    prisma.commercePayment.findUnique.mockResolvedValue(payment());
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => verification('success', '125.00', 'auth') } as Response);
    const tx = {
      paymentWebhookEvent: { create: jest.fn().mockResolvedValue({ id: 'event-1' }), update: jest.fn() },
      commercePayment: { findUnique: jest.fn().mockResolvedValue({ status: 'PENDING' }), update: jest.fn() },
      commerceOrder: { updateMany: jest.fn() }, commerceOutbox: { createMany: jest.fn() },
    };
    prisma.$transaction.mockImplementation((fn: (value: unknown) => unknown) => fn(tx));
    const result = await service.processPayuNotification(callback());
    expect(result.status).toBe('PENDING');
    expect(tx.commercePayment.update).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'PENDING', verifiedAt: null } }));
    expect(tx.commerceOutbox.createMany).not.toHaveBeenCalled();
  });

  it('deduplicates an already processed provider event', async () => {
    prisma.commercePayment.findUnique.mockResolvedValue(payment());
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => verification() } as Response);
    prisma.$transaction.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('unique constraint', { code: 'P2002', clientVersion: '6.19.3' }));
    await expect(service.processPayuNotification(callback())).resolves.toMatchObject({ accepted: true, duplicate: true, status: 'SUCCEEDED' });
  });
});
