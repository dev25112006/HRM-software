import 'reflect-metadata';
import { PERMISSIONS_KEY } from '../auth/decorators/permissions.decorator';
import { ReportsController } from './reports.controller';

describe('ReportsController import endpoints', () => {
  const response = { setHeader: jest.fn() };
  const reports = { exportReport: jest.fn() };
  const controller = new ReportsController(reports as never, {} as never);

  beforeEach(() => jest.clearAllMocks());

  it('protects template, preview and execute with employee creation permission', () => {
    for (const name of ['employeeTemplate', 'previewEmployeeImport', 'executeEmployeeImport']) {
      expect(Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype[name as keyof ReportsController])).toEqual(['employees.create']);
    }
  });

  it('returns a CSV template with the expected employee header row', () => {
    const result = controller.employeeTemplate('csv', response as never) as Buffer;
    expect(result.toString('utf8')).toContain('"firstName","lastName","middleName","workEmail"');
    expect(response.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
  });

  it('returns a valid XLSX template', () => {
    const result = controller.employeeTemplate('xlsx', response as never) as Buffer;
    expect(result.readUInt32LE(0)).toBe(0x04034b50);
    expect(response.setHeader).toHaveBeenCalledWith('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });

  it('streams PDF exports as binary PDF data', async () => {
    const pdf = Buffer.from('%PDF-1.4\n%%EOF', 'ascii');
    reports.exportReport.mockResolvedValue({ filename: 'attendance-report.pdf', contentType: 'application/pdf', body: pdf });
    const result = await controller.exportReport({ user: {} } as never, { format: 'pdf', section: 'attendance' } as never, response as never);
    expect(result).toBeInstanceOf((await import('@nestjs/common')).StreamableFile);
    expect((result as import('@nestjs/common').StreamableFile).getStream().read().toString('ascii')).toBe('%PDF-1.4\n%%EOF');
    expect(response.setHeader).toHaveBeenCalledWith('Content-Type', 'application/pdf');
  });
});
