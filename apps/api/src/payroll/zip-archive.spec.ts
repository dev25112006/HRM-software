import { createZip } from './zip-archive';

describe('createZip', () => {
  it('creates a ZIP archive with successful generated files and metadata footer', () => {
    const zip = createZip([{ name: 'EMP-1-payslip.pdf', data: Buffer.from('%PDF-1.4') }, { name: 'generation-report.csv', data: Buffer.from('result\r\nsuccess') }]);
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    expect(zip.includes(Buffer.from('EMP-1-payslip.pdf'))).toBe(true);
    expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50);
  });
});
