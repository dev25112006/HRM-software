export type EmployeeQualityProfile = {
  id: string;
  employeeId: string;
  hireDate: Date;
  employmentStatus: string;
  deletedAt: Date | null;
  departmentId: string | null;
  department: { id: string; organizationId: string } | null;
  managerId: string | null;
  profileDetails: { exitDate: Date | null } | null;
  user: { email: string; phone: string | null };
};

export type EmployeeQualityAssignment = {
  id: string;
  organizationId: string;
  employeeProfileId: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  salaryStructureId: string;
  salaryStructure: { id: string; organizationId: string } | null;
};

type DataQualityIssue = {
  tenantId: string;
  recordReference: string;
  issueType: string;
  currentValues: unknown;
  proposedCorrection: string;
  reason: string;
  manualApprovalRequired: true;
};

export function buildEmployeeDataQualityReport(
  organizationId: string,
  profiles: EmployeeQualityProfile[],
  assignments: EmployeeQualityAssignment[],
) {
  const issues: DataQualityIssue[] = [];
  const add = (
    recordReference: string,
    issueType: string,
    currentValues: unknown,
    proposedCorrection: string,
    reason: string,
  ) => {
    issues.push({ tenantId: organizationId, recordReference, issueType, currentValues, proposedCorrection, reason, manualApprovalRequired: true });
  };
  const profileIds = new Set(profiles.map((profile) => profile.id));
  const identifiers = new Map<string, EmployeeQualityProfile[]>();
  const emails = new Map<string, EmployeeQualityProfile[]>();
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const validPhone = /^\+?[0-9().\-\s]{7,32}$/;

  for (const profile of profiles) {
    const normalizedId = profile.employeeId.trim().toUpperCase();
    if (normalizedId) identifiers.set(normalizedId, [...(identifiers.get(normalizedId) ?? []), profile]);
    const normalizedEmail = profile.user.email.trim().toLowerCase();
    if (normalizedEmail) emails.set(normalizedEmail, [...(emails.get(normalizedEmail) ?? []), profile]);

    const missingFields: string[] = [];
    if (!normalizedId) missingFields.push('employeeId');
    if (!normalizedEmail) missingFields.push('workEmail');
    if (!(profile.hireDate instanceof Date) || !Number.isFinite(profile.hireDate.getTime())) missingFields.push('hireDate');
    if (missingFields.length) {
      add(profile.id, 'MISSING_REQUIRED_VALUES', { fields: missingFields }, 'Review the source record and complete required fields through the employee workflow.', 'Required employee fields are missing or invalid.');
    }
    if (normalizedEmail && !validEmail.test(normalizedEmail)) {
      add(profile.id, 'INVALID_EMAIL', { field: 'workEmail' }, 'Review and correct the address using an authorized employee update.', 'Work email does not match the accepted email format.');
    }
    if (profile.user.phone && !validPhone.test(profile.user.phone.trim())) {
      add(profile.id, 'INVALID_PHONE', { field: 'phone' }, 'Review and correct the phone value using an authorized employee update.', 'Phone contains unsupported characters or length.');
    }
    if (profile.departmentId && (!profile.department || profile.department.organizationId !== organizationId)) {
      add(profile.id, 'MISSING_DEPARTMENT_RELATIONSHIP', { departmentId: profile.departmentId }, 'Review the department reference and assignment; no automatic change.', 'The employee references a department unavailable in this tenant.');
    }
    if (profile.managerId && !profileIds.has(profile.managerId)) {
      add(profile.id, 'MISSING_REPORTING_RELATIONSHIP', { managerProfileId: profile.managerId }, 'Review the reporting relationship through the authorized employee workflow.', 'The manager reference is unavailable in this tenant.');
    }

    const exitDate = profile.profileDetails?.exitDate ?? null;
    if (exitDate && profile.hireDate instanceof Date && exitDate < profile.hireDate) {
      add(profile.id, 'INVALID_DATE_SEQUENCE', { hireDate: profile.hireDate.toISOString(), exitDate: exitDate.toISOString() }, 'Review the source dates and correct them through the employee workflow.', 'Exit date precedes hire date.');
    }
    if (profile.employmentStatus === 'ACTIVE' && exitDate) {
      add(profile.id, 'INCONSISTENT_EMPLOYMENT_STATUS', { employmentStatus: profile.employmentStatus, hasExitDate: true }, 'Review current employment status and exit evidence; no automatic change.', 'An active employee has an exit date.');
    }
    if (['TERMINATED', 'RESIGNED', 'RETIRED'].includes(profile.employmentStatus) && !exitDate) {
      add(profile.id, 'INCONSISTENT_EMPLOYMENT_STATUS', { employmentStatus: profile.employmentStatus, hasExitDate: false }, 'Review the exit record and status through the employee lifecycle workflow.', 'A terminal employment status has no recorded exit date.');
    }
  }

  for (const [, duplicates] of identifiers) {
    if (duplicates.length < 2) continue;
    const recordIds = duplicates.map((profile) => profile.id).sort();
    for (const profile of duplicates) {
      add(profile.id, 'DUPLICATE_EMPLOYEE_IDENTIFIER', { recordIds }, 'Review matching employee records and retain source evidence; no automatic merge or rename.', 'Employee identifiers collide after trimming and case normalization.');
    }
  }
  for (const [, duplicates] of emails) {
    if (duplicates.length < 2) continue;
    const recordIds = duplicates.map((profile) => profile.id).sort();
    for (const profile of duplicates) {
      add(profile.id, 'DUPLICATE_WORK_EMAIL', { recordIds }, 'Review account ownership and memberships; no automatic merge.', 'Multiple tenant employee profiles use the same normalized work email.');
    }
  }

  const assignmentsByEmployee = new Map<string, EmployeeQualityAssignment[]>();
  for (const assignment of assignments) {
    const profile = profiles.find((item) => item.id === assignment.employeeProfileId);
    if (assignment.organizationId !== organizationId || !profile || !profileIds.has(assignment.employeeProfileId) || !assignment.salaryStructure || assignment.salaryStructure.organizationId !== organizationId) {
      add(profile?.id ?? assignment.id, 'INVALID_SALARY_ASSIGNMENT_RELATIONSHIP', { assignmentId: assignment.id }, 'Review assignment relationships and payroll history; no automatic change.', 'The employee or salary structure relationship is unavailable in this tenant.');
      continue;
    }
    if (assignment.effectiveTo && assignment.effectiveTo < assignment.effectiveFrom) {
      add(profile.id, 'INVALID_SALARY_ASSIGNMENT_DATE_SEQUENCE', { assignmentId: assignment.id, effectiveFrom: assignment.effectiveFrom.toISOString(), effectiveTo: assignment.effectiveTo.toISOString() }, 'Review the assignment dates and payroll impact; no automatic change.', 'Salary assignment end date precedes its start date.');
    }
    assignmentsByEmployee.set(assignment.employeeProfileId, [...(assignmentsByEmployee.get(assignment.employeeProfileId) ?? []), assignment]);
  }

  for (const [employeeProfileId, employeeAssignments] of assignmentsByEmployee) {
    const ordered = [...employeeAssignments].sort((left, right) => left.effectiveFrom.getTime() - right.effectiveFrom.getTime() || left.id.localeCompare(right.id));
    for (let leftIndex = 0; leftIndex < ordered.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < ordered.length; rightIndex += 1) {
        const left = ordered[leftIndex]!;
        const right = ordered[rightIndex]!;
        const leftEnd = left.effectiveTo?.getTime() ?? Number.POSITIVE_INFINITY;
        if (right.effectiveFrom.getTime() > leftEnd) break;
        add(employeeProfileId, 'OVERLAPPING_SALARY_ASSIGNMENTS', {
          assignmentIds: [left.id, right.id].sort(),
          effectiveFrom: [left.effectiveFrom.toISOString(), right.effectiveFrom.toISOString()],
          effectiveTo: [left.effectiveTo?.toISOString() ?? null, right.effectiveTo?.toISOString() ?? null],
        }, 'Review effective dates and payroll impact; resolve the overlap through the salary assignment workflow.', 'Salary assignments overlap for this employee.');
      }
    }
  }

  return { dryRun: true as const, tenantId: organizationId, employeeCount: profiles.length, issueCount: issues.length, issues };
}
