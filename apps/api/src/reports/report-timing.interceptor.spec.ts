import { lastValueFrom, of, throwError } from 'rxjs';
import { ReportTimingInterceptor } from './report-timing.interceptor';

describe('ReportTimingInterceptor', () => {
  it('sets a server timing header after a report handler completes', async () => {
    const response = { headersSent: false, setHeader: jest.fn() };
    const context = { switchToHttp: () => ({ getResponse: () => response }) };
    const interceptor = new ReportTimingInterceptor();

    await lastValueFrom(interceptor.intercept(context as never, { handle: () => of({ rows: [] }) }));

    expect(response.setHeader).toHaveBeenCalledWith('Server-Timing', expect.stringMatching(/^reports-api;dur=\d+\.\d$/));
  });

  it('records timing for failed report handlers as well', async () => {
    const response = { headersSent: false, setHeader: jest.fn() };
    const context = { switchToHttp: () => ({ getResponse: () => response }) };
    const interceptor = new ReportTimingInterceptor();

    await expect(lastValueFrom(interceptor.intercept(context as never, { handle: () => throwError(() => new Error('report failed')) }))).rejects.toThrow('report failed');

    expect(response.setHeader).toHaveBeenCalledWith('Server-Timing', expect.stringMatching(/^reports-api;dur=\d+\.\d$/));
  });
});
