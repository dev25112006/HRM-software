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
    const request = { method: 'POST', route: { path: '/auth/login' } };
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
    expect(JSON.stringify(body)).not.toContain('secret connection detail');
    expect(logger).toHaveBeenCalledWith(expect.stringContaining('DATABASE_SCHEMA_UNAVAILABLE'));
    expect(logger).not.toHaveBeenCalledWith(expect.stringContaining('secret connection detail'));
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
    expect(logger).not.toHaveBeenCalledWith(expect.stringContaining('very-secret'));
  });
});
