import { BadRequestException } from '@nestjs/common';
import { parseCsv, parseXlsx, renderCsv, renderPdf, renderXlsx, Table } from './tabular-files';

describe('tabular report files', () => {
  const table: Table = { headers: ['Employee', 'Amount'], rows: [['Asha, "A"', '100'], ['=cmd()', '0']] };

  it('renders escaped CSV and neutralizes spreadsheet formulas', () => {
    const csv = renderCsv(table).toString('utf8');
    expect(parseCsv(csv).rows[0]).toEqual(['Asha, "A"', '100']);
    expect(csv).toContain("'=cmd()");
  });

  it('round-trips commas, quotes, line breaks and numeric negatives without changing cell count', () => {
    const input = { headers: ['Department', 'Note', 'Amount'], rows: [['People, HR', 'Says "approved"\nwith notes', -12] as (string | number)[]] };
    const parsed = parseCsv(renderCsv(input).toString('utf8'));
    expect(parsed.headers).toEqual(input.headers);
    expect(parsed.rows).toEqual([['People, HR', 'Says "approved"\nwith notes', '-12']]);
    expect(parsed.rows[0]).toHaveLength(input.headers.length);
  });

  it('writes a valid XLSX container that can be parsed back', () => {
    const xlsx = renderXlsx(table);
    expect(xlsx.readUInt32LE(0)).toBe(0x04034b50);
    expect(parseXlsx(xlsx)).toEqual(table);
  });

  it('produces a PDF document with a valid header, xref and empty data support', () => {
    const pdf = renderPdf({ headers: ['Metric', 'Value'], rows: [] }, 'Empty report').toString('latin1');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf).toContain('Empty report');
    expect(pdf).toContain('xref');
    expect(pdf.endsWith('%%EOF')).toBe(true);
  });

  it('rejects non-workbook bytes as XLSX', () => {
    expect(() => parseXlsx(Buffer.from('not xlsx'))).toThrow(BadRequestException);
  });
});
