import { buildEmployeeDataQualityReport, type EmployeeQualityAssignment, type EmployeeQualityProfile } from './employee-data-quality';

const baseProfile = (overrides: Partial<EmployeeQualityProfile> = {}): EmployeeQualityProfile => ({
  id: 'profile-1', employeeId: 'EMP-001', hireDate: new Date('2024-01-01T00:00:00.000Z'), employmentStatus: 'ACTIVE', deletedAt: null,
  departmentId: null, department: null, managerId: null, profileDetails: { exitDate: null },
  user: { email: 'person@example.test', phone: null }, ...overrides,
});

const assignment = (id: string, from: string, to: string | null, employeeProfileId = 'profile-1'): EmployeeQualityAssignment => ({
  id, organizationId: 'org-1', employeeProfileId, effectiveFrom: new Date(`${from}T00:00:00.000Z`),
  effectiveTo: to ? new Date(`${to}T00:00:00.000Z`) : null, salaryStructureId: `structure-${id}`,
  salaryStructure: { id: `structure-${id}`, organizationId: 'org-1' },
});

describe('employee data quality report', () => {
  it('detects normalized duplicate identifiers and contact addresses without returning their values', () => {
    const report = buildEmployeeDataQualityReport('org-1', [
      baseProfile({ id: 'profile-a', employeeId: ' emp-001 ', user: { email: 'Person@Example.Test', phone: null } }),
      baseProfile({ id: 'profile-b', employeeId: 'EMP-001', user: { email: 'person@example.test', phone: null } }),
    ], []);

    expect(report.issues.map((issue) => issue.issueType)).toEqual(expect.arrayContaining(['DUPLICATE_EMPLOYEE_IDENTIFIER', 'DUPLICATE_WORK_EMAIL']));
    expect(JSON.stringify(report)).not.toContain('person@example.test');
    expect(JSON.stringify(report)).not.toContain('EMP-001');
    expect(report.issues.every((issue) => issue.manualApprovalRequired)).toBe(true);
    expect(report.dryRun).toBe(true);
  });

  it('allows adjacent salary assignments and reports inclusive overlap without salary amounts', () => {
    const profile = baseProfile();
    const adjacent = buildEmployeeDataQualityReport('org-1', [profile], [
      assignment('assignment-a', '2024-01-01', '2024-02-28'),
      assignment('assignment-b', '2024-02-29', null),
    ]);
    expect(adjacent.issues).toEqual([]);

    const overlapping = buildEmployeeDataQualityReport('org-1', [profile], [
      assignment('assignment-a', '2024-01-01', '2024-02-29'),
      assignment('assignment-b', '2024-02-29', null),
    ]);
    expect(overlapping.issues).toEqual([expect.objectContaining({ issueType: 'OVERLAPPING_SALARY_ASSIGNMENTS', currentValues: expect.objectContaining({ assignmentIds: ['assignment-a', 'assignment-b'] }) })]);
    expect(JSON.stringify(overlapping)).not.toContain('salaryAmount');
  });

  it('reports missing tenant relationships, invalid dates and inconsistent employment status', () => {
    const report = buildEmployeeDataQualityReport('org-1', [baseProfile({
      departmentId: 'foreign-department', department: { id: 'foreign-department', organizationId: 'org-2' },
      managerId: 'foreign-manager', employmentStatus: 'TERMINATED', profileDetails: { exitDate: null },
    })], [assignment('assignment-a', '2024-02-01', '2024-01-01')]);

    expect(report.issues.map((issue) => issue.issueType)).toEqual(expect.arrayContaining([
      'MISSING_DEPARTMENT_RELATIONSHIP', 'MISSING_REPORTING_RELATIONSHIP', 'INCONSISTENT_EMPLOYMENT_STATUS', 'INVALID_SALARY_ASSIGNMENT_DATE_SEQUENCE',
    ]));
  });
});
