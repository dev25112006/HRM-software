import { CommerceService } from './commerce.service';

describe('verified Ally token payment credits', () => {
  function makeService(changedRows: number) {
    const transaction = {
      $executeRaw: jest.fn().mockResolvedValueOnce(changedRows).mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([{ balance: 1500 }]),
      auditLog: { create: jest.fn() },
    };
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'purchase-1', organizationId: 'org-1', userId: 'user-1', tokens: 1000, amountMinor: 2500, currency: 'INR', status: 'PENDING', providerPaymentId: 'pay-1' }]),
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    };
    const service = new CommerceService(prisma as never, {} as never);
    jest.spyOn(service as any, 'verifyPayuTransaction').mockResolvedValue({ status: 'SUCCEEDED' });
    return { service, transaction, prisma };
  }

  it('credits the tenant wallet and creates one purchase ledger entry after verified payment', async () => {
    const { service, transaction } = makeService(1);
    const result = await (service as any).processAiTokenPayuNotification({ udf1: 'ai-token:purchase-1', amount: '25.00' }, 'pay-1');
    expect(result).toEqual({ status: 'SUCCEEDED', transactionId: 'pay-1' });
    expect(transaction.$queryRaw).toHaveBeenCalledTimes(1);
    expect(transaction.$executeRaw).toHaveBeenCalledTimes(2);
    expect(transaction.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-1', action: 'ai.tokens.purchase.verified' }) }));
  });

  it('does not credit twice when a verified payment callback is repeated', async () => {
    const { service, transaction } = makeService(0);
    await (service as any).processAiTokenPayuNotification({ udf1: 'ai-token:purchase-1', amount: '25.00' }, 'pay-1');
    expect(transaction.$queryRaw).not.toHaveBeenCalled();
    expect(transaction.$executeRaw).toHaveBeenCalledTimes(1);
    expect(transaction.auditLog.create).not.toHaveBeenCalled();
  });
});
