import { HealthService } from './health.service';

const readySchema = {
  authenticationSchemaReady: true,
  commerceSchemaReady: true,
  subscriptionPriceSchemaReady: true,
};

function transactionPrisma(schemaResult = readySchema) {
  const transaction = {
    $queryRaw: jest.fn()
      .mockResolvedValueOnce([{ statementTimeout: '1500ms' }])
      .mockResolvedValueOnce([schemaResult]),
  };
  const prisma = {
    $transaction: jest.fn(async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction)),
  };
  return { prisma, transaction };
}

describe('HealthService readiness', () => {
  it('configures statement_timeout before schema validation on the same transaction client', async () => {
    const { prisma, transaction } = transactionPrisma();
    const originalTimeout = process.env.READINESS_DEPENDENCY_TIMEOUT_MS;
    process.env.READINESS_DEPENDENCY_TIMEOUT_MS = '1200';
    try {
      const service = new HealthService(prisma as never);
      await expect(service.getReadiness()).resolves.toMatchObject({ ready: true });

      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), { maxWait: 1000, timeout: 1700 });
      expect(transaction.$queryRaw).toHaveBeenCalledTimes(2);
      const [timeoutQuery, schemaQuery] = transaction.$queryRaw.mock.calls;
      expect(timeoutQuery[0].join(' ')).toContain("set_config('statement_timeout'");
      expect(timeoutQuery[1]).toBe('1200ms');
      expect(schemaQuery[0].join(' ')).toContain('information_schema.columns');
      if (originalTimeout === undefined) delete process.env.READINESS_DEPENDENCY_TIMEOUT_MS;
      else process.env.READINESS_DEPENDENCY_TIMEOUT_MS = originalTimeout;
    } catch (error) {
      if (originalTimeout === undefined) delete process.env.READINESS_DEPENDENCY_TIMEOUT_MS;
      else process.env.READINESS_DEPENDENCY_TIMEOUT_MS = originalTimeout;
      throw error;
    }
  });

  it('reports not ready while the subscription price migration is pending', async () => {
    const { prisma, transaction } = transactionPrisma({ ...readySchema, subscriptionPriceSchemaReady: false });
    const service = new HealthService(prisma as never);

    await expect(service.getReadiness()).resolves.toMatchObject({
      ready: false,
      databaseConnected: true,
      authenticationSchemaReady: true,
      commerceSchemaReady: true,
      subscriptionPriceSchemaReady: false,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(transaction.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('reports not ready when the auth schema required by login/logout is incomplete', async () => {
    const { prisma } = transactionPrisma({ ...readySchema, authenticationSchemaReady: false });
    const service = new HealthService(prisma as never);

    await expect(service.getReadiness()).resolves.toMatchObject({
      ready: false,
      databaseConnected: true,
      authenticationSchemaReady: false,
    });
  });

  it.each([
    ['Prisma interactive transaction timeout', new Error('P2028 transaction timed out')],
    ['Prisma transaction acquisition failure', new Error('P2028 unable to acquire transaction')],
  ])('reports unhealthy on %s', async (_description, error) => {
    const prisma = { $transaction: jest.fn().mockRejectedValue(error) };
    const service = new HealthService(prisma as never);

    await expect(service.getReadiness()).resolves.toMatchObject({
      ready: false,
      databaseConnected: false,
      authenticationSchemaReady: false,
      commerceSchemaReady: false,
      subscriptionPriceSchemaReady: false,
    });
  });

  it('does not cache a failed database dependency as healthy', async () => {
    const { prisma } = transactionPrisma();
    prisma.$transaction
      .mockRejectedValueOnce(new Error('transaction timed out'))
      .mockImplementationOnce(async (callback) => callback({
        $queryRaw: jest.fn()
          .mockResolvedValueOnce([{ statementTimeout: '1500ms' }])
          .mockResolvedValueOnce([readySchema]),
      }));
    const service = new HealthService(prisma as never);

    await expect(service.getReadiness()).resolves.toMatchObject({ ready: false });
    await expect(service.getReadiness()).resolves.toMatchObject({ ready: true });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('reports not ready when the configured external storage health check fails', async () => {
    const originalStorageProvider = process.env.STORAGE_PROVIDER;
    const originalTimeout = process.env.READINESS_DEPENDENCY_TIMEOUT_MS;
    process.env.STORAGE_PROVIDER = 'cloudinary';
    process.env.READINESS_DEPENDENCY_TIMEOUT_MS = '1200';
    const { prisma } = transactionPrisma();
    const cloudinary = { healthCheck: jest.fn().mockResolvedValue(false) };
    try {
      const service = new HealthService(prisma as never, cloudinary as never);
      await expect(service.getReadiness()).resolves.toMatchObject({ ready: false, cloudinaryStorageReady: false });
      expect(cloudinary.healthCheck).toHaveBeenCalledWith(1200);
    } finally {
      if (originalStorageProvider === undefined) delete process.env.STORAGE_PROVIDER;
      else process.env.STORAGE_PROVIDER = originalStorageProvider;
      if (originalTimeout === undefined) delete process.env.READINESS_DEPENDENCY_TIMEOUT_MS;
      else process.env.READINESS_DEPENDENCY_TIMEOUT_MS = originalTimeout;
    }
  });

  it('caches successful readiness briefly and shares checks between concurrent requests', async () => {
    const { prisma, transaction } = transactionPrisma();
    const service = new HealthService(prisma as never);

    const [first, concurrent, cached] = await Promise.all([
      service.getReadiness(),
      service.getReadiness(),
      service.getReadiness(),
    ]);

    expect(first.ready).toBe(true);
    expect(concurrent.ready).toBe(true);
    expect(cached.ready).toBe(true);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(transaction.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('evicts a successful readiness result when an expired dependency check fails', async () => {
    const { prisma } = transactionPrisma();
    prisma.$transaction
      .mockImplementationOnce(async (callback) => callback({
        $queryRaw: jest.fn()
          .mockResolvedValueOnce([{ statementTimeout: '5000ms' }])
          .mockResolvedValueOnce([readySchema]),
      }))
      .mockRejectedValueOnce(new Error('database unavailable'));
    const service = new HealthService(prisma as never);
    const originalTtl = process.env.READINESS_CACHE_TTL_MS;
    const originalTimeout = process.env.READINESS_DEPENDENCY_TIMEOUT_MS;
    process.env.READINESS_CACHE_TTL_MS = '5000';
    process.env.READINESS_DEPENDENCY_TIMEOUT_MS = '5000';
    const originalNow = Date.now;
    let now = 10_000;
    Date.now = () => now;
    try {
      await expect(service.getReadiness()).resolves.toMatchObject({ ready: true });
      now += 5_001;
      await expect(service.getReadiness()).resolves.toMatchObject({ ready: false, databaseConnected: false });
      await expect(service.getReadiness()).resolves.toMatchObject({ ready: true, databaseConnected: true });
      await expect(service.getReadiness()).resolves.toMatchObject({ ready: true, databaseConnected: true });
      expect(prisma.$transaction).toHaveBeenCalledTimes(3);
    } finally {
      Date.now = originalNow;
      if (originalTtl === undefined) delete process.env.READINESS_CACHE_TTL_MS;
      else process.env.READINESS_CACHE_TTL_MS = originalTtl;
      if (originalTimeout === undefined) delete process.env.READINESS_DEPENDENCY_TIMEOUT_MS;
      else process.env.READINESS_DEPENDENCY_TIMEOUT_MS = originalTimeout;
    }
  });
});
