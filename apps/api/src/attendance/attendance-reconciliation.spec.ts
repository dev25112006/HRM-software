import { buildAttendanceReconciliationFinding } from './attendance-reconciliation';

describe('attendance reconciliation findings', () => {
  it('returns expected and actual values, difference, source references, severity and a dry-run proposal', () => {
    expect(buildAttendanceReconciliationFinding({ tenantId: 'tenant-test', employeeReference: 'EMP-TEST-1', sourceRecordReferences: ['attendance-test-1'], issueType: 'DUPLICATE_EMPLOYEE_DAY', expectedValue: 1, actualValue: 2, difference: 1, reason: 'Two source rows have the same employee-date key.', recommendedCorrection: 'Authorized reviewer selects canonical source record.', manualApprovalRequired: true })).toMatchObject({ expectedValue: 1, actualValue: 2, difference: 1, sourceRecordReferences: ['attendance-test-1'], severity: 'CRITICAL', dryRun: true, manualApprovalRequired: true });
  });
});
