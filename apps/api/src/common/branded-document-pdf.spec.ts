import { hasCurrentDocumentBranding, renderBrandedDocumentPdf } from './branded-document-pdf';

describe('renderBrandedDocumentPdf', () => {
  it('renders organization identity, optional metadata, and page numbers', () => {
    const pdf = renderBrandedDocumentPdf({
      title: 'Attendance Report',
      branding: { organizationId: 'org-a', name: 'Acme', addressLines: ['1 Main Road'], email: 'hr@acme.test' },
      metadata: [['Generated at', '2026-12-08']],
      sections: [{ title: 'SUMMARY', headers: ['Metric', 'Value'], rows: [['Present', '42'], ['Absent', '3']] }],
    }).toString('ascii');
    expect(pdf).toContain('%PDF-1.4');
    expect(pdf).toContain('Acme');
    expect(pdf).toContain('PEOPLE PILOT HRM');
    expect(pdf).toContain('CONFIDENTIAL');
    expect(pdf).toContain('Generated 2026-12-08');
    expect(pdf).toContain('ATTENDANCE REPORT');
    expect(pdf).toContain('1 Main Road');
    expect(pdf).toContain('1 / 1');
    expect(pdf).toContain('%%EOF');
    expect(hasCurrentDocumentBranding(Buffer.from(pdf, 'ascii'), { organizationId: 'org-a', name: 'Acme', addressLines: ['1 Main Road'], email: 'hr@acme.test' })).toBe(true);
    expect(hasCurrentDocumentBranding(Buffer.from(pdf, 'ascii'), { organizationId: 'org-a', name: 'Acme Updated', addressLines: ['1 Main Road'], email: 'hr@acme.test' })).toBe(false);
  });

  it('repeats the shared header and produces a valid multipage document for long reports', () => {
    const rows = Array.from({ length: 140 }, (_, index) => [`Record ${index + 1}`, `Value ${index + 1}`]);
    const pdf = renderBrandedDocumentPdf({ title: 'Workforce Report', branding: { organizationId: 'org-b', name: 'Beta', addressLines: [] }, sections: [{ title: 'EMPLOYEES', headers: ['Employee', 'Department'], rows }] }).toString('ascii');
    expect(Number(/\/Count (\d+)/.exec(pdf)?.[1])).toBeGreaterThan(1);
    expect(pdf.match(/\(WORKFORCE REPORT\)/g)?.length).toBeGreaterThan(1);
    expect(pdf).toContain('Record 140');
  });

  it('renders wide report tables in landscape and repeats their table header across pages', () => {
    const headers = ['Employee ID', 'First Name', 'Last Name', 'Department', 'Designation', 'Date', 'Status', 'Late Minutes', 'Punch In', 'Punch Out', 'Invalid Record', 'Working Hours'];
    const rows = Array.from({ length: 120 }, (_, index) => [`EMP-${index + 1}`, 'Asha', 'Rao', 'People', 'HR', '26 Dec 2026', 'PRESENT', '0', '09:15 AM', '06:30 PM', 'false', '9h 15m']);
    const pdf = renderBrandedDocumentPdf({ title: 'Attendance Report', orientation: 'landscape', sections: [{ title: 'REPORT DATA', headers, rows }] }).toString('ascii');
    expect(pdf).toContain('/MediaBox [0 0 842 595]');
    expect(Number(/\/Count (\d+)/.exec(pdf)?.[1])).toBeGreaterThan(1);
    expect(pdf.match(/\(Employee ID\) Tj ET/g)?.length).toBeGreaterThan(1);
  });

  it('omits missing optional organization details without rendering placeholders', () => {
    const pdf = renderBrandedDocumentPdf({ title: 'Simple Report', branding: { organizationId: 'org-c', name: 'Gamma', addressLines: [] }, sections: [{ rows: [['Ready']] }] }).toString('ascii');
    expect(pdf).toContain('Gamma');
    expect(pdf).not.toContain('undefined');
    expect(pdf).not.toContain('null');
  });

  it('keeps the report empty-value dash visible in PDF cells', () => {
    const pdf = renderBrandedDocumentPdf({ title: 'Empty Cells', sections: [{ headers: ['Punch In'], rows: [['—']] }] }).toString('latin1');
    expect(pdf).toContain(String.fromCharCode(0x97));
  });

  it('aligns report brand, phone and email on one fixed header column', () => {
    const pdf = renderBrandedDocumentPdf({
      title: 'Workforce Report',
      branding: { organizationId: 'org-brand', name: 'MYR ADVANCE SOLUTION', addressLines: ['1 Main Road'], phone: '07408443341', email: 'contact@myradvancesolution.com' },
      sections: [{ rows: [['Employee', 'Asha Rao']] }],
    }).toString('ascii');
    const positionFor = (value: string) => {
      const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = new RegExp(`1 0 0 1 ([\\d.]+) ([\\d.]+) Tm \\(${escaped}\\) Tj ET`).exec(pdf);
      return match ? { x: match[1], y: match[2] } : null;
    };

    const brand = positionFor('PEOPLE PILOT HRM');
    const phone = positionFor('07408443341');
    const email = positionFor('contact@myradvancesolution.com');
    const organization = positionFor('MYR ADVANCE SOLUTION');
    const address = positionFor('1 Main Road');
    expect(brand).not.toBeNull();
    expect(phone?.x).toBe(brand?.x);
    expect(email?.x).toBe(brand?.x);
    expect(organization?.x).toBe(address?.x);
  });
});
