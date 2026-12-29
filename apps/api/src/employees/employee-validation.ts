export function normalizeEmployeeEmail(value: string): string { return value.trim().toLowerCase(); }

function day(value: string | Date | null | undefined): number | null {
  if (value == null || value === '') return null;
  const date = value instanceof Date ? value : /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : new Date(Number.NaN);
  if (Number.isNaN(date.getTime())) return Number.NaN;
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function employeeDateValidationIssue(input: {
  hireDate?: string | Date | null;
  exitDate?: string | Date | null;
  dateOfBirth?: string | Date | null;
  contractStartDate?: string | Date | null;
  contractEndDate?: string | Date | null;
}): string | null {
  const hire = day(input.hireDate);
  const exit = day(input.exitDate);
  const birth = day(input.dateOfBirth);
  const contractStart = day(input.contractStartDate);
  const contractEnd = day(input.contractEndDate);
  if (hire !== null && !Number.isFinite(hire)) return 'EMPLOYEE_HIRE_DATE_INVALID';
  if (exit !== null && !Number.isFinite(exit)) return 'EMPLOYEE_EXIT_DATE_INVALID';
  if (birth !== null && !Number.isFinite(birth)) return 'EMPLOYEE_BIRTH_DATE_INVALID';
  if (contractStart !== null && !Number.isFinite(contractStart)) return 'EMPLOYEE_CONTRACT_START_DATE_INVALID';
  if (contractEnd !== null && !Number.isFinite(contractEnd)) return 'EMPLOYEE_CONTRACT_END_DATE_INVALID';
  if (hire !== null && exit !== null && exit < hire) return 'EMPLOYEE_EXIT_BEFORE_HIRE';
  if (hire !== null && birth !== null && birth >= hire) return 'EMPLOYEE_BIRTH_NOT_BEFORE_HIRE';
  if (contractStart !== null && contractEnd !== null && contractEnd < contractStart) return 'EMPLOYEE_CONTRACT_END_BEFORE_START';
  return null;
}

export function employeePhoneIsValid(value: string): boolean {
  return /^\+?[\d\s().-]+$/.test(value) && value.replace(/\D/g, '').length >= 7 && value.replace(/\D/g, '').length <= 15;
}
