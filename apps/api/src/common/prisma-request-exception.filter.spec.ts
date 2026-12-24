import { ArgumentsHost, BadRequestException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaRequestExceptionFilter } from './prisma-request-exception.filter';

describe('PrismaRequestExceptionFilter', () => {
  function setup() {
    const body: Record<string, unknown> = {};
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn((value: Record<string, unknown>) => Object.assign(body, value)),
    };
    const request = { requestId: 'request-123', method: 'POST', route: { path: '/auth/login' } };
    const host = {
      switchToHttp: () => ({ getResponse: () => response, getRequest: () => request }),
    } as unknown as ArgumentsHost;
    const logger = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    return { filter: new PrismaRequestExceptionFilter(), host, response, body, logger };
  }

  afterEach(() => jest.restoreAllMocks());

  it('returns sanitized service-unavailable diagnostics for missing schema', () => {
    const { filter, host, response, body, logger } = setup();
    const failure = new Prisma.PrismaClientKnownRequestError(
      'secret connection detail must not be returned',
      { code: 'P2021', clientVersion: '6.19.3', meta: { modelName: 'User' } },
    );

    filter.catch(failure, host);

    expect(response.status).toHaveBeenCalledWith(503);
    expect(body).toMatchObject({ code: 'DATABASE_SCHEMA_UNAVAILABLE' });
    expect(body.requestId).toBe('request-123');
    expect(JSON.stringify(body)).not.toContain('secret connection detail');
    expect(logger).toHaveBeenCalledWith(expect.stringContaining('DATABASE_SCHEMA_UNAVAILABLE'));
    expect(logger).not.toHaveBeenCalledWith(expect.stringContaining('secret connection detail'));
  });

  it('logs the safe missing column name for P2022 without exposing arbitrary metadata', () => {
    const { filter, host, logger, response } = setup();
    const failure = new Prisma.PrismaClientKnownRequestError(
      'column does not exist; secret connection detail must not be logged',
      { code: 'P2022', clientVersion: '6.19.3', meta: { modelName: 'User', column: 'User.mfaEnabledAt', detail: 'secret' } },
    );

    filter.catch(failure, host);

    expect(response.status).toHaveBeenCalledWith(503);
    expect(logger).toHaveBeenCalledWith(expect.stringContaining('"modelName":"User"'));
    expect(logger).toHaveBeenCalledWith(expect.stringContaining('"column":"User.mfaEnabledAt"'));
    expect(logger).not.toHaveBeenCalledWith(expect.stringContaining('secret'));
  });

  it('does not log malformed P2022 column metadata', () => {
    const { filter, host, logger } = setup();
    const failure = new Prisma.PrismaClientKnownRequestError(
      'column does not exist',
      { code: 'P2022', clientVersion: '6.19.3', meta: { modelName: 'User', column: 'User.passwordHash; DROP TABLE User' } },
    );

    filter.catch(failure, host);

    expect(logger).toHaveBeenCalledWith(expect.stringContaining('"modelName":"User"'));
    expect(logger).not.toHaveBeenCalledWith(expect.stringContaining('passwordHash'));
  });

  it('returns sanitized service-unavailable diagnostics for an unreachable database', () => {
    const { filter, host, response, body } = setup();
    const failure = new Prisma.PrismaClientInitializationError(
      'secret connection detail must not be returned',
      '6.19.3',
      'P1001',
    );

    filter.catch(failure, host);

    expect(response.status).toHaveBeenCalledWith(503);
    expect(body).toMatchObject({ code: 'DATABASE_UNAVAILABLE' });
    expect(JSON.stringify(body)).not.toContain('secret connection detail');
  });

  it('classifies P2028 acquisition failures without logging raw transaction metadata', () => {
    const { filter, host, logger } = setup();
    const failure = new Prisma.PrismaClientKnownRequestError(
      'Transaction API error: Unable to start a transaction in the given time.',
      { code: 'P2028', clientVersion: '6.19.3', meta: { error: 'Unable to start a transaction in the given time.', secret: 'private' } },
    );

    filter.catch(failure, host);

    expect(logger).toHaveBeenCalledWith(expect.stringContaining('"transactionFailure":"acquisition_timeout"'));
    expect(logger).toHaveBeenCalledWith(expect.stringContaining('"prismaCode":"P2028"'));
    expect(logger).not.toHaveBeenCalledWith(expect.stringContaining('private'));
    expect(logger).not.toHaveBeenCalledWith(expect.stringContaining('maxWait exceeded'));
  });

  it('classifies canonical expired-transaction P2028 messages without logging raw details', () => {
    const { filter, host, logger, response, body } = setup();
    const failure = new Prisma.PrismaClientKnownRequestError(
      'Transaction API error: Transaction already closed: A query cannot be executed on an expired transaction. The timeout for this transaction was 5000 ms, however 5001 ms passed since the start of the transaction. Consider increasing the interactive transaction timeout or doing less work in the transaction.',
      { code: 'P2028', clientVersion: '6.19.3', meta: { cause: 'A query cannot be executed on an expired transaction for employee@example.com; token=private' } },
    );

    filter.catch(failure, host);

    expect(logger).toHaveBeenCalledWith(expect.stringContaining('"transactionFailure":"transaction_expired"'));
    expect(logger).not.toHaveBeenCalledWith(expect.stringContaining('employee@example.com'));
    expect(logger).not.toHaveBeenCalledWith(expect.stringContaining('token=private'));
    expect(response.status).toHaveBeenCalledWith(500);
    expect(body).toMatchObject({ code: 'DATABASE_OPERATION_FAILED', requestId: 'request-123' });
    expect(JSON.stringify(body)).not.toContain('expired transaction');
  });

  it('classifies P2028 closed transactions from safe lifecycle text', () => {
    const { filter, host, logger } = setup();
    const failure = new Prisma.PrismaClientKnownRequestError(
      'Transaction API error: Transaction already closed: A query cannot be executed on a committed transaction.',
      { code: 'P2028', clientVersion: '6.19.3', meta: { cause: 'Transaction already closed' } },
    );

    filter.catch(failure, host);

    expect(logger).toHaveBeenCalledWith(expect.stringContaining('"transactionFailure":"transaction_closed"'));
  });

  it('preserves intentional HTTP exceptions without logging them as unexpected failures', () => {
    const { filter, host, response, body, logger } = setup();

    filter.catch(new BadRequestException('Invalid request'), host);

    expect(response.status).toHaveBeenCalledWith(400);
    expect(body).toMatchObject({ statusCode: 400, message: 'Invalid request' });
    expect(logger).not.toHaveBeenCalled();
  });

  it('logs useful route context for unexpected failures without exposing exception messages', () => {
    const { filter, host, response, body, logger } = setup();

    filter.catch(new Error('password=very-secret token=private'), host);

    expect(response.status).toHaveBeenCalledWith(500);
    expect(body).toMatchObject({ code: 'INTERNAL_SERVER_ERROR' });
    expect(JSON.stringify(body)).not.toContain('very-secret');
    expect(logger).toHaveBeenCalledWith(expect.stringContaining('POST'));
    expect(logger).toHaveBeenCalledWith(expect.stringContaining('/auth/login'));
    expect(logger).toHaveBeenCalledWith(expect.stringContaining('request-123'));
    expect(logger).not.toHaveBeenCalledWith(expect.stringContaining('very-secret'));
  });
});
