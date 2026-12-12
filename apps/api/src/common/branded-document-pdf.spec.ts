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

  it('omits missing optional organization details without rendering placeholders', () => {
    const pdf = renderBrandedDocumentPdf({ title: 'Simple Report', branding: { organizationId: 'org-c', name: 'Gamma', addressLines: [] }, sections: [{ rows: [['Ready']] }] }).toString('ascii');
    expect(pdf).toContain('Gamma');
    expect(pdf).not.toContain('undefined');
    expect(pdf).not.toContain('null');
  });
});
