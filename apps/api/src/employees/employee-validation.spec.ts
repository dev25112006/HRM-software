import { employeeDateValidationIssue, employeePhoneIsValid, normalizeEmployeeEmail } from './employee-validation';

describe('employee input validation', () => {
  it('normalizes work emails consistently for duplicate lookups and storage', () => {
    expect(normalizeEmployeeEmail('  Person+HR@Example.COM  ')).toBe('person+hr@example.com');
  });
  it.each(['1234567', '+1 (415) 555-2671', '001234567890123'])('accepts supported phone formats %s', (phone) => expect(employeePhoneIsValid(phone)).toBe(true));
  it.each(['123456', '---(....)', '1234567890123456', 'abc1234567'])('rejects invalid phone values %s', (phone) => expect(employeePhoneIsValid(phone)).toBe(false));
  it.each([
    [{ hireDate: '2026-01-01', exitDate: '2025-12-31' }, 'EMPLOYEE_EXIT_BEFORE_HIRE'],
    [{ hireDate: 'not-a-date' }, 'EMPLOYEE_HIRE_DATE_INVALID'],
    [{ hireDate: '2026-01-01', dateOfBirth: '2026-01-01' }, 'EMPLOYEE_BIRTH_NOT_BEFORE_HIRE'],
    [{ contractStartDate: '2026-03-01', contractEndDate: '2026-02-28' }, 'EMPLOYEE_CONTRACT_END_BEFORE_START'],
  ])('rejects inconsistent date inputs with %s', (input, code) => expect(employeeDateValidationIssue(input as Parameters<typeof employeeDateValidationIssue>[0])).toBe(code));
  it('accepts incomplete optional dates and a coherent employee record', () => {
    expect(employeeDateValidationIssue({ hireDate: '2024-04-01', dateOfBirth: '1995-08-10', exitDate: null, contractStartDate: '2024-04-01', contractEndDate: '2025-03-31' })).toBeNull();
  });
});
