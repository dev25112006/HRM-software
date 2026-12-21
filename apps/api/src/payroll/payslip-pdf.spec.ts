import { renderPayslipPdf } from './payslip-pdf';
import { deflateSync } from 'node:zlib';
import type { OrganizationBranding } from '../documents/organization-branding.service';

const branding: OrganizationBranding = {
  organizationId: 'org-a', name: 'People Pilot Co', addressLines: ['12 Main Street, Pune'], email: 'payroll@example.test',
};

describe('renderPayslipPdf', () => {
  it('produces a valid branded PDF with payroll amounts and employee details', () => {
    const pdf = renderPayslipPdf({ branding, employee: 'Asha Rao', employeeId: 'EMP-1', period: 'November 2026', currency: 'USD', monthlyBaseSalary: '5000.00', earnings: [{ label: 'Base pay', amount: '5000.00' }, { label: 'Health allowance', amount: '250.00' }], deductions: [{ label: 'Tax', amount: '100.00' }], grossEarnings: '5250.00', totalDeductions: '100.00', workingDays: '30', paidDays: '29', unpaidDays: '1.00', netPay: '5150.00', status: 'FINALIZED' }).toString('ascii');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf).toContain('PEOPLE PILOT CO');
    expect(pdf).toContain('12 Main Street, Pune');
    expect(pdf).toContain('Asha Rao');
    expect(pdf).toContain('USD 5150.00');
    expect(pdf).toContain('EARNINGS');
    expect(pdf).toContain('DEDUCTIONS');
    expect(pdf).toContain('NET PAYABLE');
    expect(pdf).toContain('%PeoplePilotPayslipLayout:2');
    expect(pdf).toContain('%%EOF');
  });

  it('embeds an organization PNG logo and omits unavailable company details', () => {
    const chunk = (type: string, data: Buffer) => { const length = Buffer.alloc(4); length.writeUInt32BE(data.length); return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)]); };
    const header = Buffer.alloc(13); header.writeUInt32BE(1, 0); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
    const logo = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.from([0, 20, 40, 60, 255]))), chunk('IEND', Buffer.alloc(0))]);
    const pdf = renderPayslipPdf({ branding: { organizationId: 'org-b', name: 'Acme', addressLines: [], logo }, employee: 'Asha', employeeId: 'E-1', period: 'November 2026', currency: 'USD', monthlyBaseSalary: '1.00', earnings: [], deductions: [], grossEarnings: '1.00', totalDeductions: '0.00', workingDays: '30', unpaidDays: '0', netPay: '1.00', status: 'FINALIZED' }).toString('ascii');
    expect(pdf).toContain('/Subtype /Image');
    expect(pdf).toContain('/SMask');
    expect(pdf).not.toContain('undefined');
    expect(pdf).not.toContain('null');
  });

  it('keeps long organization and payroll labels in the generated PDF without truncating wrapped rows', () => {
    const companyName = 'MYR ADVANCE SOLUTION INTERNATIONAL HUMAN RESOURCES AND PAYROLL SERVICES PRIVATE LIMITED';
    const longEarning = 'Special regional operations and employee wellness allowance';
    const pdf = renderPayslipPdf({
      branding: { organizationId: 'org-long', name: companyName, addressLines: ['A long address for the synthetic payroll layout test'], email: 'payroll@example.test' },
      employee: 'Alexandria Employee With A Deliberately Long Synthetic Name', employeeId: 'SYNTHETIC-EMPLOYEE-00001',
      period: 'November 2026', currency: 'INR', monthlyBaseSalary: '99999999.99',
      earnings: [{ label: longEarning, amount: '99999999.99' }, { label: 'A second configured earning', amount: '25000000.00' }],
      deductions: [{ label: 'A deliberately lengthy employee deduction label', amount: '15000000.00' }, { label: 'Professional tax configured by test fixture', amount: '200.00' }],
      grossEarnings: '124999999.99', totalDeductions: '15000200.00', workingDays: '30', paidDays: '29', unpaidDays: '1.00', netPay: '109999799.99', status: 'FINALIZED',
    }).toString('ascii');
    const renderedText = [...pdf.matchAll(/\(([^()]*)\) Tj/g)].map((match) => match[1]).join(' ');

    expect(renderedText).toContain(companyName);
    expect(renderedText).toContain('Alexandria Employee With A Deliberately Long Synthetic Name');
    expect(renderedText).toContain(longEarning);
    expect(renderedText).toContain('A deliberately lengthy employee deduction label');
    expect(pdf).toContain('INR 109999799.99');
    expect(pdf).toContain('/Count 1');
  });

  it('creates continuation pages when synthetic earnings and deductions need more than one page', () => {
    const earnings = Array.from({ length: 24 }, (_, index) => ({ label: `Synthetic earning component ${index + 1} with an extended descriptive label`, amount: '125000.00' }));
    const deductions = Array.from({ length: 18 }, (_, index) => ({ label: `Synthetic employee deduction ${index + 1}`, amount: '25000.00' }));
    const pdf = renderPayslipPdf({ branding, employee: 'Synthetic Employee', employeeId: 'SYNTH-24', period: 'November 2026', currency: 'INR', monthlyBaseSalary: '3000000.00', earnings, deductions, grossEarnings: '6000000.00', totalDeductions: '450000.00', workingDays: '30', paidDays: '30', unpaidDays: '0.00', netPay: '5550000.00', status: 'FINALIZED' }).toString('ascii');

    expect(Number(/\/Count (\d+)/.exec(pdf)?.[1])).toBeGreaterThan(1);
    expect(pdf).toContain('Synthetic earning component 24');
    expect(pdf).toContain('Synthetic employee deduction 18');
  });
});
