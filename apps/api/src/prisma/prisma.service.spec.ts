import { Logger } from '@nestjs/common';
import { PrismaService } from './prisma.service';

describe('PrismaService startup readiness', () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalMaxAttempts = process.env.DATABASE_CONNECT_MAX_ATTEMPTS;
  const originalRetryBase = process.env.DATABASE_CONNECT_RETRY_BASE_MS;

  afterEach(() => {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalMaxAttempts === undefined) delete process.env.DATABASE_CONNECT_MAX_ATTEMPTS;
    else process.env.DATABASE_CONNECT_MAX_ATTEMPTS = originalMaxAttempts;
    if (originalRetryBase === undefined) delete process.env.DATABASE_CONNECT_RETRY_BASE_MS;
    else process.env.DATABASE_CONNECT_RETRY_BASE_MS = originalRetryBase;
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('does not report successful startup until the database and schema probes complete', async () => {
    process.env.DATABASE_URL = 'postgresql://user:password@db.example.invalid:5432/peoplepilot?schema=public';
    const service = new PrismaService();
    const connect = jest.spyOn(service, '$connect').mockResolvedValue(undefined);
    const query = jest.spyOn(service, '$queryRaw')
      .mockResolvedValueOnce([{ database: 'peoplepilot', schema: 'public', databaseUser: 'postgres.txcgqchklkwcxrrkmyyu' }])
      .mockResolvedValueOnce([{ migrationName: '20261224150000_overtime_approvals', started: true, finished: false, rolledBack: false }])
      .mockResolvedValueOnce([{
        overtimeTable: false,
        overtimeStatusEnum: false,
        overtimeConstraints: [],
        overtimeIndexes: [],
        statutoryApplicabilityColumn: false,
        statutoryApplicabilityEnum: false,
      }])
      .mockResolvedValueOnce([{ ready: true }]);
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    await expect(service.onModuleInit()).resolves.toBeUndefined();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledTimes(4);
    const loggedText = log.mock.calls.join('\n');
    expect(loggedText).toContain('"supabaseProjectRef":"txcgqchklkwcxrrkmyyu"');
    expect(loggedText).toContain('20261224150000_overtime_approvals');
    expect(loggedText).not.toContain('postgres.txcgqchklkwcxrrkmyyu');
  });

  it('starts all independent schema diagnostics concurrently after the connection probe', async () => {
    process.env.DATABASE_URL = 'postgresql://user:password@localhost:5432/hrm_perf_startup?schema=public';
    const service = new PrismaService();
    jest.spyOn(service, '$connect').mockResolvedValue(undefined);
    const pending: Array<(value: unknown) => void> = [];
    const query = jest.spyOn(service, '$queryRaw').mockImplementation(((strings: TemplateStringsArray) => {
      const sql = strings.join('');
      if (sql.includes('current_database')) return Promise.resolve([{ database: 'hrm_perf_startup', schema: 'public', databaseUser: 'postgres' }]) as never;
      return new Promise((resolve) => pending.push(resolve)) as never;
    }) as never);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const startup = service.onModuleInit();
    for (let attempt = 0; attempt < 5 && pending.length < 3; attempt += 1) await Promise.resolve();
    expect(pending).toHaveLength(3);
    expect(query).toHaveBeenCalledTimes(4);
    pending.forEach((resolve) => resolve([]));
    await expect(startup).resolves.toBeUndefined();
  });

  it('bounds unavailable database retries and logs only sanitized connection diagnostics', async () => {
    process.env.DATABASE_URL = 'postgresql://private-user:private-password@db.example.invalid:5432/peoplepilot?schema=public';
    process.env.DATABASE_CONNECT_MAX_ATTEMPTS = '2';
    process.env.DATABASE_CONNECT_RETRY_BASE_MS = '100';
    jest.useFakeTimers();
    const service = new PrismaService();
    const connect = jest.spyOn(service, '$connect').mockRejectedValue(Object.assign(new Error('password/private detail'), { code: 'P1001' }));
    const logger = (service as any).logger;
    const error = jest.spyOn(logger, 'error').mockImplementation(() => undefined);
    jest.spyOn(logger, 'warn').mockImplementation(() => undefined);

    const startup = service.onModuleInit();
    const rejection = expect(startup).rejects.toThrow('password/private detail');
    await jest.advanceTimersByTimeAsync(100);
    await rejection;
    expect(connect).toHaveBeenCalledTimes(2);
    const loggedText = error.mock.calls.map((call: unknown[]) => String(call[0])).join('\n');
    expect(loggedText).toContain('db.example.invalid:5432/peoplepilot');
    expect(loggedText).not.toContain('private-user');
    expect(loggedText).not.toContain('private-password');
    expect(loggedText).not.toContain('password/private detail');
  });
});
