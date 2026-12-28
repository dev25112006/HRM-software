CREATE INDEX "PayrollPayment_organizationId_payrollRecordId_status_executionStatus_idx"
ON "PayrollPayment"("organizationId", "payrollRecordId", "status", "executionStatus");
