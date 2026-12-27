export type AttendanceReconciliationSeverity = 'INFO' | 'WARNING' | 'CRITICAL' | 'MANUAL_REVIEW';

export function attendanceReconciliationSeverity(issueType: string, manualApprovalRequired: boolean): AttendanceReconciliationSeverity {
  if (issueType === 'DUPLICATE_EMPLOYEE_DAY' || issueType === 'INVALID_DATE_SEQUENCE') return 'CRITICAL';
  if (manualApprovalRequired) return 'MANUAL_REVIEW';
  if (issueType === 'STALE_OPEN_PUNCH') return 'WARNING';
  return 'INFO';
}

export function buildAttendanceReconciliationFinding(input: {
  tenantId: string;
  employeeReference: string;
  sourceRecordReferences: string[];
  issueType: string;
  expectedValue: unknown;
  actualValue: unknown;
  difference: number | null;
  reason: string;
  recommendedCorrection: string;
  manualApprovalRequired: boolean;
}) {
  return {
    ...input,
    severity: attendanceReconciliationSeverity(input.issueType, input.manualApprovalRequired),
    dryRun: true as const,
  };
}
