import { BadRequestException, ConflictException, Injectable, Optional } from '@nestjs/common';
import { AttendanceStatus, HolidayStatus, LeaveStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { countLeaveDays, type LeavePolicyRules } from '../leave/leave-policy-calculation';
import { classifyDailyAttendance, proposeStalePunchClosure, summarizeDailyClassifications } from './attendance-summary';
import { AttendanceReconciliationEngine, buildAttendanceReconciliationFinding } from './attendance-reconciliation';

type SummaryFilters = { departmentId?: string; designationId?: string; employeeProfileId?: string; employeeProfileIds?: string[] };
const dayKey = (date: Date) => date.toISOString().slice(0, 10);
const dateAt = (key: string) => new Date(`${key}T00:00:00.000Z`);

@Injectable()
export class AttendanceSummaryService {
  constructor(private readonly prisma: PrismaService, @Optional() private readonly engine?: AttendanceReconciliationEngine) {}

  async summarizeRange(organizationId: string, fromKey: string, toKey: string, filters: SummaryFilters = {}) {
    const from = dateAt(fromKey); const to = dateAt(toKey);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromKey) || !/^\d{4}-\d{2}-\d{2}$/.test(toKey) || !Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || dayKey(from) !== fromKey || dayKey(to) !== toKey || from > to) throw new BadRequestException('Invalid attendance summary date range');
    const [organization, employees, shifts, records, leaves, holidays] = await Promise.all([
      this.prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } }),
      this.prisma.employeeProfile.findMany({
        where: { organizationId, deletedAt: null, ...(filters.departmentId ? { departmentId: filters.departmentId } : {}), ...(filters.designationId ? { designationId: filters.designationId } : {}), ...(filters.employeeProfileId ? { id: filters.employeeProfileId } : filters.employeeProfileIds ? { id: { in: filters.employeeProfileIds } } : {}) },
        select: { id: true, employeeId: true, hireDate: true, employmentStatus: true, userId: true, user: { select: { firstName: true, lastName: true } }, departmentId: true, branchId: true, department: { select: { name: true } }, designation: { select: { name: true } }, profileDetails: { select: { exitDate: true } } },
      }),
      this.prisma.employeeShiftAssignment.findMany({
        where: { organizationId, effectiveFrom: { lte: to }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }] },
        include: { shift: { select: { id: true, workdays: true } } }, orderBy: { effectiveFrom: 'desc' },
      }),
      this.prisma.attendanceRecord.findMany({ where: { organizationId, date: { gte: from, lte: to }, ...(filters.employeeProfileId ? { employeeProfileId: filters.employeeProfileId } : filters.employeeProfileIds ? { employeeProfileId: { in: filters.employeeProfileIds } } : {}) }, select: { id: true, employeeProfileId: true, date: true, status: true, workLocation: true, checkInAt: true, checkOutAt: true, lateMinutes: true, source: true, correctionReason: true, correctedById: true, shiftId: true, shift: { select: { workdays: true } }, breaks: { select: { startedAt: true, endedAt: true } } } }),
      this.prisma.leaveApplication.findMany({ where: { organizationId, status: LeaveStatus.APPROVED, startDate: { lte: to }, endDate: { gte: from }, ...(filters.employeeProfileId ? { employeeProfileId: filters.employeeProfileId } : filters.employeeProfileIds ? { employeeProfileId: { in: filters.employeeProfileIds } } : {}) }, select: { id: true, employeeProfileId: true, startDate: true, endDate: true, halfDayPeriod: true, daysRequested: true, leavePolicy: { select: { dayCountingMode: true, countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: true, partialDayAllowed: true } }, leaveType: { select: { paid: true } } } }),
      this.prisma.organizationHoliday.findMany({ where: { organizationId, status: HolidayStatus.ACTIVE, date: { gte: from, lte: to }, ...(filters.departmentId ? { OR: [{ departmentId: null }, { departmentId: filters.departmentId }] } : {}) }, select: { id: true, date: true, departmentId: true, branchId: true, paid: true } }),
    ]);
    const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings) ? organization.settings as Record<string, unknown> : {};
    const attendancePolicy = settings.attendancePolicy && typeof settings.attendancePolicy === 'object' && !Array.isArray(settings.attendancePolicy) ? settings.attendancePolicy as Record<string, unknown> : {};
    const configuredDaysValue = Array.isArray(attendancePolicy.workdays) ? attendancePolicy.workdays : settings.workingDays;
    const configuredDays = Array.isArray(configuredDaysValue) && configuredDaysValue.every((day) => Number.isInteger(day) && day >= 0 && day <= 6) ? [...new Set(configuredDaysValue as number[])] : [];
    const hasConfiguredWorkdays = configuredDays.length > 0;
    let timeZone = typeof settings.timezone === 'string' && settings.timezone.trim() ? settings.timezone.trim() : 'UTC';
    try { new Intl.DateTimeFormat('en-US', { timeZone }); } catch { timeZone = 'UTC'; }
    const today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const assignments = shifts as Array<{ id: string; employeeProfileId: string | null; departmentId: string | null; effectiveFrom: Date; effectiveTo: Date | null; shift: { id: string; workdays: number[] } }>;
    const attendance = new Map<string, (typeof records extends Array<infer T> ? T : never)>();
    for (const record of records as Array<{ employeeProfileId: string; date: Date } & Record<string, unknown>>) {
      const key = `${record.employeeProfileId}:${dayKey(record.date)}`;
      if (attendance.has(key)) throw new ConflictException('Attendance summary is blocked because duplicate employee-date records require reconciliation.');
      attendance.set(key, record as never);
    }
    const applications = leaves as Array<{ id: string; employeeProfileId: string; startDate: Date; endDate: Date; halfDayPeriod: string; daysRequested: unknown; leavePolicy: LeavePolicyRules | null; leaveType: { paid: boolean } }>;
    const output: Array<{ date: string; summary: ReturnType<typeof summarizeDailyClassifications>; classifications: ReturnType<typeof classifyDailyAttendance>[] }> = [];
    for (let cursor = from.getTime(); cursor <= to.getTime(); cursor += 86400000) {
      const date = dayKey(new Date(cursor));
      const dayAssignments = assignments.filter((assignment) => assignment.effectiveFrom <= new Date(cursor) && (!assignment.effectiveTo || assignment.effectiveTo >= new Date(cursor)));
      const dayHolidayRows = (holidays as Array<{ id: string; date: Date; departmentId: string | null; branchId: string | null; paid: boolean }>).filter((holiday) => dayKey(holiday.date) === date);
      const classifications = (employees as any[]).map((employee) => {
        const individualShiftAssignments = dayAssignments.filter((assignment) => assignment.employeeProfileId === employee.id);
        const departmentShiftAssignments = dayAssignments.filter((assignment) => !assignment.employeeProfileId && assignment.departmentId === employee.departmentId);
        const employeeShift = individualShiftAssignments[0] ?? departmentShiftAssignments[0];
        const shiftAssignmentIssue = individualShiftAssignments.length > 1 || departmentShiftAssignments.length > 1;
        const holidayRowsForEmployee = dayHolidayRows.filter((item) => (!item.departmentId || item.departmentId === employee.departmentId) && (!item.branchId || item.branchId === employee.branchId));
        const holiday = holidayRowsForEmployee.length > 0;
        const overlappingLeaves = applications.filter((item) => item.employeeProfileId === employee.id && item.startDate <= dateAt(date) && item.endDate >= dateAt(date));
        const record = attendance.get(`${employee.id}:${date}`);
        if (filters.departmentId && employee.departmentId !== filters.departmentId) return null;
        const leaveEvaluations = overlappingLeaves.map((leave) => {
          try {
            if (!leave.leavePolicy) throw new Error('Approved leave has no recorded policy version.');
            const halfDay = leave.halfDayPeriod !== 'FULL_DAY';
            if (halfDay && dayKey(leave.startDate) !== dayKey(leave.endDate)) throw new Error('Half-day leave spans more than one date.');
            const days = countLeaveDays(dateAt(date), dateAt(date), leave.leavePolicy, new Set(holidayRowsForEmployee.map((item) => dayKey(item.date))), halfDay);
            return { leave, days, error: null as string | null };
          } catch (error) {
            return { leave, days: 0, error: error instanceof Error ? error.message : 'Approved leave policy could not be applied.' };
          }
        });
        const countedLeaves = leaveEvaluations.filter((item) => item.days > 0);
        const policyIssue = leaveEvaluations.find((item) => item.error)?.error;
        const approvedLeave = countedLeaves.length === 1 ? countedLeaves[0] : undefined;
        const halfDayLeave = Boolean(approvedLeave && approvedLeave.days < 1);
        const recordShiftWorkdays = record?.shift?.workdays;
        const assignmentWorkdays = employeeShift?.shift.workdays;
        const workdays = Array.isArray(recordShiftWorkdays) && recordShiftWorkdays.length ? recordShiftWorkdays : Array.isArray(assignmentWorkdays) && assignmentWorkdays.length ? assignmentWorkdays : configuredDays;
        const scheduleConfigured = (Array.isArray(recordShiftWorkdays) && recordShiftWorkdays.length > 0) || (Array.isArray(assignmentWorkdays) && assignmentWorkdays.length > 0) || hasConfiguredWorkdays;
        const scheduleSource = Array.isArray(recordShiftWorkdays) && recordShiftWorkdays.length ? 'attendance-shift' as const : Array.isArray(assignmentWorkdays) && assignmentWorkdays.length ? 'employee-shift-assignment' as const : hasConfiguredWorkdays ? 'organization-policy' as const : 'unconfigured' as const;
        const input = { date, future: date > today, holiday, employee: { id: employee.id, employeeId: employee.employeeId, userId: employee.userId, firstName: employee.user.firstName, lastName: employee.user.lastName, hireDate: employee.hireDate, exitDate: employee.profileDetails?.exitDate ?? null, employmentStatus: employee.employmentStatus, departmentId: employee.departmentId, departmentName: employee.department?.name ?? 'Unassigned', designationName: employee.designation?.name ?? null, branchId: employee.branchId }, workdays, scheduleConfigured, attendance: record ? { status: record.status as AttendanceStatus, workLocation: record.workLocation, checkInAt: record.checkInAt, checkOutAt: record.checkOutAt, lateMinutes: record.lateMinutes, breaks: record.breaks } : null, approvedLeave: Boolean(approvedLeave), approvedLeavePaid: approvedLeave?.leave.leaveType.paid, approvedLeaveHalfDay: halfDayLeave, approvedLeaveDays: approvedLeave?.days ?? 0, sources: { scheduleSource, workdays: [...workdays], ...(record ? { attendanceRecordId: record.id, attendanceSource: record.source, correctionReason: record.correctionReason, correctedById: record.correctedById, shiftId: record.shiftId } : {}), ...(employeeShift ? { shiftAssignmentId: employeeShift.id } : {}), ...(shiftAssignmentIssue ? { shiftAssignmentIds: [...individualShiftAssignments, ...departmentShiftAssignments].map((assignment) => assignment.id) } : {}), ...(countedLeaves.length ? { leaveApplicationIds: countedLeaves.map((item) => item.leave.id) } : policyIssue ? { leaveApplicationIds: overlappingLeaves.map((item) => item.id) } : {}), ...(countedLeaves.length > 1 ? { issueType: 'OVERLAPPING_APPROVED_LEAVE' } : policyIssue ? { issueType: 'INVALID_APPROVED_LEAVE_POLICY' } : shiftAssignmentIssue ? { issueType: 'OVERLAPPING_SHIFT_ASSIGNMENT' } : !scheduleConfigured && !approvedLeave ? { issueType: 'UNCONFIGURED_WORKDAYS' } : {}), holidayIds: holidayRowsForEmployee.map((item) => item.id) } };
        return this.engine?.classifyDay(input) ?? classifyDailyAttendance(input);
      }).filter((item): item is NonNullable<typeof item> => item !== null);
      output.push({ date, summary: summarizeDailyClassifications(classifications), classifications });
    }
    return output;
  }

  async reconciliationReport(organizationId: string, fromKey: string, toKey: string) {
    const from = dateAt(fromKey); const to = dateAt(toKey);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromKey) || !/^\d{4}-\d{2}-\d{2}$/.test(toKey) || !Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || dayKey(from) !== fromKey || dayKey(to) !== toKey || from > to) throw new BadRequestException('Invalid attendance reconciliation date range');
    const [organization, employees, records, leaves, holidays, assignments] = await Promise.all([
      this.prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } }),
      this.prisma.employeeProfile.findMany({ where: { organizationId, deletedAt: null }, select: { id: true, employeeId: true, hireDate: true, departmentId: true, branchId: true, profileDetails: { select: { exitDate: true } } } }),
      this.prisma.attendanceRecord.findMany({ where: { organizationId, date: { gte: from, lte: to } }, select: { id: true, employeeProfileId: true, date: true, checkInAt: true, checkOutAt: true, actualWorkMinutes: true, lateMinutes: true, status: true, source: true, correctionReason: true, notes: true, shiftId: true, shift: { select: { startTime: true, endTime: true, crossesMidnight: true, workdays: true } }, breaks: { select: { endedAt: true } } } }),
      this.prisma.leaveApplication.findMany({ where: { organizationId, status: LeaveStatus.APPROVED, startDate: { lte: to }, endDate: { gte: from } }, select: { id: true, employeeProfileId: true, startDate: true, endDate: true, halfDayPeriod: true, leavePolicy: { select: { dayCountingMode: true, countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: true, partialDayAllowed: true } }, leaveType: { select: { paid: true } } } }),
      this.prisma.organizationHoliday.findMany({ where: { organizationId, status: HolidayStatus.ACTIVE, date: { gte: from, lte: to } }, select: { id: true, date: true, departmentId: true, branchId: true } }),
      this.prisma.employeeShiftAssignment.findMany({ where: { organizationId, effectiveFrom: { lte: to }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }] }, select: { id: true, employeeProfileId: true, departmentId: true, effectiveFrom: true, effectiveTo: true, shift: { select: { workdays: true } } } }),
    ]);
    const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings) ? organization.settings as Record<string, unknown> : {};
    let timeZone = typeof settings.timezone === 'string' && settings.timezone.trim() ? settings.timezone.trim() : 'UTC';
    try { new Intl.DateTimeFormat('en-US', { timeZone }); } catch { timeZone = 'UTC'; }
    const employeeById = new Map((employees as Array<{ id: string; employeeId: string; hireDate: Date; departmentId: string | null; branchId: string | null; profileDetails: { exitDate: Date | null } | null }>).map((employee) => [employee.id, employee]));
    const rows = records as Array<{ id: string; employeeProfileId: string; date: Date; checkInAt: Date | null; checkOutAt: Date | null; actualWorkMinutes: number | null; lateMinutes: number; status: AttendanceStatus; source: string; correctionReason: string | null; notes: string | null; shiftId: string | null; shift: { startTime: string; endTime: string; crossesMidnight: boolean; workdays: number[] } | null; breaks: Array<{ endedAt: Date | null }> }>;
    const issues: Array<Record<string, unknown>> = [];
    const addIssue = (record: typeof rows[number], issueType: string, proposedCorrection: string, reason: string, manualApprovalRequired: boolean, expectedValue: unknown = 'valid source classification', actualValue: unknown = 'inconsistent source record', difference: number | null = null, relatedSourceReferences: string[] = []) => {
      const employee = employeeById.get(record.employeeProfileId);
      const currentValues = { date: dayKey(record.date), checkInAt: record.checkInAt?.toISOString() ?? null, checkOutAt: record.checkOutAt?.toISOString() ?? null, actualWorkMinutes: record.actualWorkMinutes, lateMinutes: record.lateMinutes, status: record.status, source: record.source, shiftId: record.shiftId, hasCorrectionReason: Boolean(record.correctionReason), hasNotes: Boolean(record.notes) };
      const finding = buildAttendanceReconciliationFinding({ tenantId: organizationId, employeeReference: employee?.employeeId ?? record.employeeProfileId, sourceRecordReferences: [record.id, ...relatedSourceReferences], issueType, expectedValue, actualValue: issueType === 'DUPLICATE_EMPLOYEE_DAY' ? actualValue : currentValues, difference, reason, recommendedCorrection: proposedCorrection, manualApprovalRequired });
      issues.push({ ...finding, recordReference: record.id, currentValues, proposedCorrection });
    };
    const dayCounts = new Map<string, number>();
    for (const record of rows) { const key = `${record.employeeProfileId}:${dayKey(record.date)}`; dayCounts.set(key, (dayCounts.get(key) ?? 0) + 1); }
    for (const record of rows) {
      const employee = employeeById.get(record.employeeProfileId);
      if (!employee) continue;
      const date = dayKey(record.date);
      if ((dayCounts.get(`${record.employeeProfileId}:${date}`) ?? 0) > 1) addIssue(record, 'DUPLICATE_EMPLOYEE_DAY', 'Retain source records; authorized reviewer must identify the canonical record.', 'Multiple attendance records exist for one employee and date.', true, 1, dayCounts.get(`${record.employeeProfileId}:${date}`) ?? 0, (dayCounts.get(`${record.employeeProfileId}:${date}`) ?? 0) - 1);
      if (record.checkInAt && record.checkOutAt && record.checkOutAt <= record.checkInAt) addIssue(record, 'INVALID_DATE_SEQUENCE', 'Review source evidence and correct through attendance management.', 'Punch-out is not later than punch-in.', true);
      if (date < dayKey(employee.hireDate)) addIssue(record, 'PRE_JOINING_ATTENDANCE', 'Review employee dates and source evidence; no automatic change.', 'Attendance date is before hire date.', true);
      if (employee.profileDetails?.exitDate && date > dayKey(employee.profileDetails.exitDate)) addIssue(record, 'POST_EXIT_ATTENDANCE', 'Review exit date and source evidence; no automatic change.', 'Attendance date is after exit date.', true);
      const holidayRows = (holidays as Array<{ id: string; date: Date; departmentId: string | null; branchId: string | null }>).filter((item) => dayKey(item.date) === date && (!item.departmentId || item.departmentId === employee.departmentId) && (!item.branchId || item.branchId === employee.branchId));
      if (holidayRows.length) addIssue(record, 'ATTENDANCE_ON_HOLIDAY', 'Review holiday scope and source evidence; no automatic change.', 'Attendance overlaps an active organization holiday.', true, undefined, undefined, null, holidayRows.map((item) => item.id));
      const effectiveAssignments = (assignments as Array<{ id: string; employeeProfileId: string | null; departmentId: string | null; effectiveFrom: Date; effectiveTo: Date | null; shift: { workdays: number[] } }>).filter((item) => (item.employeeProfileId === record.employeeProfileId || (!item.employeeProfileId && item.departmentId === employee.departmentId)) && item.effectiveFrom <= record.date && (!item.effectiveTo || item.effectiveTo >= record.date));
      const individualAssignments = effectiveAssignments.filter((item) => item.employeeProfileId === record.employeeProfileId);
      const departmentAssignments = effectiveAssignments.filter((item) => !item.employeeProfileId && item.departmentId === employee.departmentId);
      const shiftAssignment = individualAssignments[0] ?? departmentAssignments[0];
      if (individualAssignments.length > 1 || departmentAssignments.length > 1) {
        const assignmentIds = [...individualAssignments, ...departmentAssignments].map((item) => item.id);
        addIssue(record, 'OVERLAPPING_SHIFT_ASSIGNMENT', 'Resolve overlapping effective shift assignments; no schedule will be selected automatically.', 'More than one shift assignment applies to the employee and date.', true, 'one effective assignment at this scope', assignmentIds, null, assignmentIds);
      }
      const policy = settings.attendancePolicy && typeof settings.attendancePolicy === 'object' && !Array.isArray(settings.attendancePolicy) ? settings.attendancePolicy as Record<string, unknown> : {};
      const workdaysSetting = Array.isArray(policy.workdays) ? policy.workdays : settings.workingDays;
      const defaultWorkdays = Array.isArray(workdaysSetting) && workdaysSetting.every((day) => Number.isInteger(day) && day >= 0 && day <= 6) ? [...new Set(workdaysSetting as number[])] : [];
      const workdays = record.shift?.workdays?.length ? record.shift.workdays : shiftAssignment?.shift.workdays?.length ? shiftAssignment.shift.workdays : defaultWorkdays;
      if (!workdays.length) addIssue(record, 'UNCONFIGURED_WORKDAYS', 'Set organization workdays or assign a shift with workdays before attendance can be reconciled.', 'No configured workdays or applicable shift schedule are available.', true);
      else if (!workdays.includes(record.date.getUTCDay())) addIssue(record, 'OUTSIDE_CONFIGURED_WORKDAYS', 'Review the assigned shift and source evidence; no automatic change.', 'Attendance falls outside the configured workdays.', true);
      const conflictingLeaves = (leaves as Array<{ id: string; employeeProfileId: string; startDate: Date; endDate: Date; halfDayPeriod: string; leavePolicy: LeavePolicyRules | null; leaveType: { paid: boolean } }>).filter((leave) => {
        if (leave.employeeProfileId !== record.employeeProfileId || leave.startDate > record.date || leave.endDate < record.date) return false;
        if (record.source === 'SYSTEM' && !record.checkInAt && !record.checkOutAt && (record.status === AttendanceStatus.ON_LEAVE || (record.status === AttendanceStatus.HALF_DAY && leave.halfDayPeriod !== 'FULL_DAY'))) return false;
        if (!leave.leavePolicy) return true;
        try { return countLeaveDays(record.date, record.date, leave.leavePolicy, new Set(holidayRows.map((item) => dayKey(item.date))), leave.halfDayPeriod !== 'FULL_DAY') > 0; }
        catch { return true; }
      });
      for (const conflictingLeave of conflictingLeaves) addIssue(record, 'APPROVED_LEAVE_CONFLICT', 'Review approved leave and attendance evidence; no automatic change.', `Attendance overlaps approved ${conflictingLeave.leaveType.paid ? 'paid' : 'unpaid'}${conflictingLeave.halfDayPeriod === 'FULL_DAY' ? '' : ' half-day'} leave ${conflictingLeave.id}.`, true, undefined, undefined, null, [conflictingLeave.id]);
      if (record.checkInAt && !record.checkOutAt) {
        const proposal = proposeStalePunchClosure({ checkInAt: record.checkInAt, attendanceDate: date, shift: record.shift, timeZone, now: new Date() });
        const activeBreak = record.breaks.some((item) => !item.endedAt);
        const closeAt = activeBreak ? null : proposal.autoCloseAt;
        addIssue(record, closeAt || proposal.manualReviewReason ? 'STALE_OPEN_PUNCH' : 'MISSING_PUNCH_OUT', closeAt ? `Eligible for system-estimated closure at ${closeAt.toISOString()}; check-in is preserved.` : 'Authorized reviewer must check source evidence before correction.', activeBreak ? 'Attendance has an open break.' : proposal.manualReviewReason ?? 'Punch-out is missing but the stale threshold or scheduled shift end has not been reached.', !closeAt);
      }
    }
    let calculations: Array<Record<string, unknown>> = [];
    let calculationUnavailableReason: string | null = null;
    try {
      const daily = await this.summarizeRange(organizationId, fromKey, toKey);
      const existingSourceReferences = new Set(issues.flatMap((issue) => Array.isArray(issue.sourceRecordReferences) ? issue.sourceRecordReferences as string[] : []));
      calculations = daily.flatMap((item) => item.classifications.map((classification) => ({ date: item.date, employeeProfileId: classification.employeeProfileId, employeeReference: classification.employeeId ?? classification.employeeProfileId, status: classification.status, eligible: classification.eligible, scheduledWorkday: classification.scheduledWorkday, invalidRecord: classification.invalidRecord, sourceDetails: classification.sourceDetails, approvedLeavePaid: classification.approvedLeavePaid ?? null, approvedLeaveDays: classification.approvedLeaveDays ?? 0, productiveMinutes: classification.productiveMinutes })));
      for (const item of daily) for (const classification of item.classifications) {
        const missingAttendance = classification.status === 'ABSENT' && !classification.sourceDetails.attendanceRecordId;
        if (!missingAttendance && classification.status !== 'INCOMPLETE' && !classification.invalidRecord) continue;
        const sourceRecordReferences = [
          classification.sourceDetails.attendanceRecordId,
          classification.sourceDetails.shiftAssignmentId,
          ...(classification.sourceDetails.shiftAssignmentIds ?? []),
          ...(classification.sourceDetails.leaveApplicationIds ?? []),
          ...(classification.sourceDetails.holidayIds ?? []),
        ].filter((reference): reference is string => Boolean(reference));
        if (!missingAttendance && sourceRecordReferences.some((reference) => existingSourceReferences.has(reference))) continue;
        const issueType = missingAttendance ? 'MISSING_ATTENDANCE_RECORD' : classification.sourceDetails.issueType ?? 'INCOMPLETE_ATTENDANCE_SOURCE';
        const reason = issueType === 'UNCONFIGURED_WORKDAYS'
          ? 'No configured workdays or effective shift schedule are available for this employee and date.'
          : missingAttendance
            ? 'A scheduled workday has no attendance source record.'
            : 'The available attendance, leave, or schedule sources do not support a safe day classification.';
        const recommendedCorrection = issueType === 'UNCONFIGURED_WORKDAYS'
          ? 'Configure organization workdays or assign an effective shift before using this day in payroll.'
          : missingAttendance
            ? 'Verify attendance evidence and enter or correct the employee-day through the authorized attendance workflow.'
            : 'Review the referenced source records and correct the underlying evidence through the authorized workflow.';
        const finding = buildAttendanceReconciliationFinding({ tenantId: organizationId, employeeReference: classification.employeeId ?? classification.employeeProfileId, sourceRecordReferences, issueType, expectedValue: missingAttendance ? 'attendance source record for scheduled workday' : 'complete, consistent day-classification sources', actualValue: classification.status, difference: null, reason, recommendedCorrection, manualApprovalRequired: true });
        issues.push({ ...finding, date: item.date, employeeProfileId: classification.employeeProfileId, recordReference: classification.sourceDetails.attendanceRecordId ?? null, currentValues: { status: classification.status, eligible: classification.eligible, invalidRecord: classification.invalidRecord, scheduledWorkday: classification.scheduledWorkday, sourceDetails: classification.sourceDetails }, proposedCorrection: recommendedCorrection });
        sourceRecordReferences.forEach((reference) => existingSourceReferences.add(reference));
      }
    } catch (error) {
      calculationUnavailableReason = error instanceof Error ? error.message : 'Source records could not be classified safely.';
    }
    const affectedEmployeeProfileIds = [...new Set(issues.map((issue) => typeof issue.employeeProfileId === 'string' ? issue.employeeProfileId : rows.find((record) => record.id === issue.recordReference)?.employeeProfileId).filter((value): value is string => Boolean(value)))];
    const affectedEmployeeReferences = [...new Set(issues.map((issue) => String(issue.employeeReference ?? '')).filter(Boolean))];
    return { dryRun: true, organizationId, from: fromKey, to: toKey, issueCount: issues.length, issues, calculationCount: calculations.length, calculations, calculationUnavailableReason, affectedEmployeeProfileIds, affectedEmployeeReferences };
  }
}
