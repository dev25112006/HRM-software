import { renderPayslipDocumentPdf } from '../common/branded-document-pdf';
import type { OrganizationBranding } from '../documents/organization-branding.service';

type PayslipLine = { label: string; amount: string };

export function renderPayslipPdf(input: {
  branding: OrganizationBranding;
  employee: string;
  employeeId: string;
  department?: string;
  designation?: string;
  period: string;
  currency: string;
  monthlyBaseSalary: string;
  grossEarnings: string;
  totalDeductions: string;
  earnings: PayslipLine[];
  deductions: PayslipLine[];
  workingDays: string;
  paidDays?: string;
  unpaidDays: string;
  netPay: string;
  status: string;
  calculationNotes?: string[];
}) {
  return renderPayslipDocumentPdf({
    branding: input.branding,
    employee: input.employee,
    employeeId: input.employeeId,
    department: input.department,
    designation: input.designation,
    period: input.period,
    currency: input.currency,
    monthlyBaseSalary: input.monthlyBaseSalary,
    earnings: input.earnings,
    deductions: input.deductions,
    grossEarnings: input.grossEarnings,
    totalDeductions: input.totalDeductions,
    workingDays: input.workingDays,
    paidDays: input.paidDays,
    unpaidDays: input.unpaidDays,
    netPay: input.netPay,
    status: input.status,
    calculationNotes: input.calculationNotes,
  });
}
