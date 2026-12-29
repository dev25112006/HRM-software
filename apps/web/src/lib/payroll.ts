import { apiFetch } from '@/lib/http';

export interface SalaryStructure {
  id: string;
  name: string;
  currency: string;
  monthlyBaseSalary: string;
}

export interface SalaryAssignment {
  id: string;
  salaryStructureId: string;
  salaryType: 'MONTHLY' | 'ANNUAL' | 'HOURLY';
  salaryAmount: string | null;
  monthlyBaseSalaryOverride: string | null;
  annualCtc: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  salaryStructure: SalaryStructure & {
    components?: Array<{
      amount: string;
      salaryComponent: { code: string; name: string; type: 'EARNING' | 'DEDUCTION'; calculation: string };
    }>;
  };
}

export interface PayrollPrivateDetails {
  accountHolderName?: string | null;
  bankName?: string | null;
  accountNumber?: string | null;
  ifscCode?: string | null;
  uan?: string | null;
  pfMembershipStatus?: 'UNVERIFIED' | 'VERIFIED_MEMBER' | 'VERIFIED_NOT_COVERED';
  pfMembershipReason?: string | null;
  esiCoverageStatus?: 'UNVERIFIED' | 'VERIFIED_MEMBER' | 'VERIFIED_NOT_COVERED';
  esiInsuranceNumber?: string | null;
  esiCoverageReason?: string | null;
  pan?: string | null;
  taxRegime?: 'OLD' | 'NEW' | null;
  annualProjectedTaxableIncome?: string | null;
}

export interface EmployeePayrollProfile {
  assignments: SalaryAssignment[];
  privateDetails: PayrollPrivateDetails;
  latestFinalizedPayroll: {
    currency: string;
    grossEarnings: string;
    totalDeductions: string;
    netPay: string;
    payrollPeriod: { startDate: string; endDate: string };
  } | null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      message = Array.isArray(body?.message) ? body.message.join(', ') : body?.message ?? message;
    } catch {
      // The response body may not be JSON.
    }
    throw new Error(message);
  }
  return response.json() as Promise<T>;
}

export function fetchSalaryStructures(): Promise<SalaryStructure[]> {
  return request('/payroll/salary-structures');
}

export function fetchSalaryAssignments(employeeProfileId: string): Promise<SalaryAssignment[]> {
  return request(`/payroll/salary-assignments?employeeProfileId=${encodeURIComponent(employeeProfileId)}`);
}

export function assignSalaryStructure(payload: {
  employeeProfileId: string;
  salaryStructureId: string;
  effectiveFrom: string;
  salaryType: SalaryAssignment['salaryType'];
  salaryAmount?: string;
  monthlyEquivalent?: string;
  annualCtc?: string;
}): Promise<SalaryAssignment> {
  return request('/payroll/salary-assignments', { method: 'POST', body: JSON.stringify(payload) });
}

export function replaceSalaryAssignment(payload: Parameters<typeof assignSalaryStructure>[0]): Promise<SalaryAssignment> {
  return request('/payroll/salary-assignments/replace', { method: 'POST', body: JSON.stringify(payload) });
}

export function fetchPayrollPrivateDetails(employeeProfileId: string): Promise<PayrollPrivateDetails> {
  return request(`/payroll/employees/${encodeURIComponent(employeeProfileId)}/private-details`);
}

export function fetchEmployeePayrollProfile(employeeProfileId: string): Promise<EmployeePayrollProfile> {
  return request(`/payroll/employees/${encodeURIComponent(employeeProfileId)}/profile`);
}

export function updatePayrollPrivateDetails(
  employeeProfileId: string,
  payload: PayrollPrivateDetails,
): Promise<PayrollPrivateDetails> {
  return request(`/payroll/employees/${encodeURIComponent(employeeProfileId)}/private-details`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}
