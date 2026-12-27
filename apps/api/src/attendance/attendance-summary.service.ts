import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { AttendanceStatus, HolidayStatus, LeaveStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { classifyDailyAttendance, proposeStalePunchClosure, summarizeDailyClassifications } from './attendance-summary';
import { buildAttendanceReconciliationFinding } from './attendance-reconciliation';

type SummaryFilters = { departmentId?: string; designationId?: string; employeeProfileId?: string; employeeProfileIds?: string[] };
const dayKey = (date: Date) => date.toISOString().slice(0, 10);
const dateAt = (key: string) => new Date(`${key}T00:00:00.000Z`);

@Injectable()
export class AttendanceSummaryService {
  constructor(private readonly prisma: PrismaService) {}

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
      this.prisma.attendanceRecord.findMany({ where: { organizationId, date: { gte: from, lte: to }, ...(filters.employeeProfileId ? { employeeProfileId: filters.employeeProfileId } : filters.employeeProfileIds ? { employeeProfileId: { in: filters.employeeProfileIds } } : {}) }, select: { employeeProfileId: true, date: true, status: true, checkInAt: true, checkOutAt: true, lateMinutes: true, breaks: { select: { startedAt: true, endedAt: true } } } }),
      this.prisma.leaveApplication.findMany({ where: { organizationId, status: LeaveStatus.APPROVED, startDate: { lte: to }, endDate: { gte: from }, ...(filters.employeeProfileId ? { employeeProfileId: filters.employeeProfileId } : filters.employeeProfileIds ? { employeeProfileId: { in: filters.employeeProfileIds } } : {}) }, select: { employeeProfileId: true, startDate: true, endDate: true, halfDayPeriod: true, daysRequested: true, leaveType: { select: { paid: true } } } }),
      this.prisma.organizationHoliday.findMany({ where: { organizationId, status: HolidayStatus.ACTIVE, date: { gte: from, lte: to }, ...(filters.departmentId ? { OR: [{ departmentId: null }, { departmentId: filters.departmentId }] } : {}) }, select: { date: true, departmentId: true, branchId: true } }),
    ]);
    const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings) ? organization.settings as Record<string, unknown> : {};
    const attendancePolicy = settings.attendancePolicy && typeof settings.attendancePolicy === 'object' && !Array.isArray(settings.attendancePolicy) ? settings.attendancePolicy as Record<string, unknown> : {};
    const configuredDaysValue = Array.isArray(attendancePolicy.workdays) ? attendancePolicy.workdays : settings.workingDays;
    const configuredDays = Array.isArray(configuredDaysValue) ? [...new Set(configuredDaysValue.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6))] : [1, 2, 3, 4, 5];
    let timeZone = typeof settings.timezone === 'string' && settings.timezone.trim() ? settings.timezone.trim() : 'UTC';
    try { new Intl.DateTimeFormat('en-US', { timeZone }); } catch { timeZone = 'UTC'; }
    const today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const assignments = shifts as Array<{ employeeProfileId: string | null; departmentId: string | null; effectiveFrom: Date; effectiveTo: Date | null; shift: { id: string; workdays: number[] } }>;
    const attendance = new Map<string, (typeof records extends Array<infer T> ? T : never)>();
    for (const record of records as Array<{ employeeProfileId: string; date: Date } & Record<string, unknown>>) {
      const key = `${record.employeeProfileId}:${dayKey(record.date)}`;
      if (attendance.has(key)) throw new ConflictException('Attendance summary is blocked because duplicate employee-date records require reconciliation.');
      attendance.set(key, record as never);
    }
    const applications = leaves as Array<{ employeeProfileId: string; startDate: Date; endDate: Date; halfDayPeriod: string; daysRequested: unknown; leaveType: { paid: boolean } }>;
    const output: Array<{ date: string; summary: ReturnType<typeof summarizeDailyClassifications>; classifications: ReturnType<typeof classifyDailyAttendance>[] }> = [];
    for (let cursor = from.getTime(); cursor <= to.getTime(); cursor += 86400000) {
      const date = dayKey(new Date(cursor)); const weekday = new Date(cursor).getUTCDay();
      const dayAssignments = assignments.filter((assignment) => assignment.effectiveFrom <= new Date(cursor) && (!assignment.effectiveTo || assignment.effectiveTo >= new Date(cursor)));
      const dayHolidayRows = (holidays as Array<{ date: Date; departmentId: string | null; branchId: string | null }>).filter((holiday) => dayKey(holiday.date) === date);
      const classifications = (employees as any[]).map((employee) => {
        const employeeShift = dayAssignments.find((assignment) => assignment.employeeProfileId === employee.id)
          ?? dayAssignments.find((assignment) => !assignment.employeeProfileId && assignment.departmentId === employee.departmentId);
        const workdays = employeeShift?.shift.workdays ?? configuredDays;
        const holiday = dayHolidayRows.some((item) => (!item.departmentId || item.departmentId === employee.departmentId) && (!item.branchId || item.branchId === employee.branchId));
        const approvedLeave = applications.find((item) => item.employeeProfileId === employee.id && item.startDate <= dateAt(date) && item.endDate >= dateAt(date));
        const record = attendance.get(`${employee.id}:${date}`);
        if (filters.departmentId && employee.departmentId !== filters.departmentId) return null;
        const halfDayLeave = Boolean(approvedLeave && approvedLeave.halfDayPeriod !== 'FULL_DAY' && dayKey(approvedLeave.startDate) === date);
        return classifyDailyAttendance({ date, future: date > today, holiday, employee: { id: employee.id, employeeId: employee.employeeId, userId: employee.userId, firstName: employee.user.firstName, lastName: employee.user.lastName, hireDate: employee.hireDate, exitDate: employee.profileDetails?.exitDate ?? null, employmentStatus: employee.employmentStatus, departmentId: employee.departmentId, departmentName: employee.department?.name ?? 'Unassigned', designationName: employee.designation?.name ?? null, branchId: employee.branchId }, workdays, attendance: record ? { status: record.status as AttendanceStatus, checkInAt: record.checkInAt, checkOutAt: record.checkOutAt, lateMinutes: record.lateMinutes, breaks: record.breaks } : null, approvedLeave: Boolean(approvedLeave), approvedLeavePaid: approvedLeave?.leaveType.paid, approvedLeaveHalfDay: halfDayLeave, approvedLeaveDays: halfDayLeave ? 0.5 : 1 });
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
      this.prisma.leaveApplication.findMany({ where: { organizationId, status: LeaveStatus.APPROVED, startDate: { lte: to }, endDate: { gte: from } }, select: { id: true, employeeProfileId: true, startDate: true, endDate: true, halfDayPeriod: true, leaveType: { select: { paid: true } } } }),
      this.prisma.organizationHoliday.findMany({ where: { organizationId, status: HolidayStatus.ACTIVE, date: { gte: from, lte: to } }, select: { date: true, departmentId: true, branchId: true } }),
      this.prisma.employeeShiftAssignment.findMany({ where: { organizationId, effectiveFrom: { lte: to }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }] }, select: { employeeProfileId: true, departmentId: true, effectiveFrom: true, effectiveTo: true, shift: { select: { workdays: true } } } }),
    ]);
    const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings) ? organization.settings as Record<string, unknown> : {};
    let timeZone = typeof settings.timezone === 'string' && settings.timezone.trim() ? settings.timezone.trim() : 'UTC';
    try { new Intl.DateTimeFormat('en-US', { timeZone }); } catch { timeZone = 'UTC'; }
    const employeeById = new Map((employees as Array<{ id: string; employeeId: string; hireDate: Date; departmentId: string | null; branchId: string | null; profileDetails: { exitDate: Date | null } | null }>).map((employee) => [employee.id, employee]));
    const rows = records as Array<{ id: string; employeeProfileId: string; date: Date; checkInAt: Date | null; checkOutAt: Date | null; actualWorkMinutes: number | null; lateMinutes: number; status: AttendanceStatus; source: string; correctionReason: string | null; notes: string | null; shiftId: string | null; shift: { startTime: string; endTime: string; crossesMidnight: boolean; workdays: number[] } | null; breaks: Array<{ endedAt: Date | null }> }>;
    const issues: Array<Record<string, unknown>> = [];
    const addIssue = (record: typeof rows[number], issueType: string, proposedCorrection: string, reason: string, manualApprovalRequired: boolean, expectedValue: unknown = 'valid source classification', actualValue: unknown = 'inconsistent source record', difference: number | null = null) => {
      const employee = employeeById.get(record.employeeProfileId);
      const currentValues = { date: dayKey(record.date), checkInAt: record.checkInAt?.toISOString() ?? null, checkOutAt: record.checkOutAt?.toISOString() ?? null, actualWorkMinutes: record.actualWorkMinutes, lateMinutes: record.lateMinutes, status: record.status, source: record.source, shiftId: record.shiftId, hasCorrectionReason: Boolean(record.correctionReason), hasNotes: Boolean(record.notes) };
      const finding = buildAttendanceReconciliationFinding({ tenantId: organizationId, employeeReference: employee?.employeeId ?? record.employeeProfileId, sourceRecordReferences: [record.id], issueType, expectedValue, actualValue: issueType === 'DUPLICATE_EMPLOYEE_DAY' ? actualValue : currentValues, difference, reason, recommendedCorrection: proposedCorrection, manualApprovalRequired });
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
      const holiday = (holidays as Array<{ date: Date; departmentId: string | null; branchId: string | null }>).some((item) => dayKey(item.date) === date && (!item.departmentId || item.departmentId === employee.departmentId) && (!item.branchId || item.branchId === employee.branchId));
      if (holiday) addIssue(record, 'ATTENDANCE_ON_HOLIDAY', 'Review holiday scope and source evidence; no automatic change.', 'Attendance overlaps an active organization holiday.', true);
      const shiftAssignment = (assignments as Array<{ employeeProfileId: string | null; departmentId: string | null; effectiveFrom: Date; effectiveTo: Date | null; shift: { workdays: number[] } }>).find((item) => (item.employeeProfileId === record.employeeProfileId || (!item.employeeProfileId && item.departmentId === employee.departmentId)) && item.effectiveFrom <= record.date && (!item.effectiveTo || item.effectiveTo >= record.date));
      const policy = settings.attendancePolicy && typeof settings.attendancePolicy === 'object' && !Array.isArray(settings.attendancePolicy) ? settings.attendancePolicy as Record<string, unknown> : {};
      const workdaysSetting = Array.isArray(policy.workdays) ? policy.workdays : settings.workingDays;
      const defaultWorkdays = Array.isArray(workdaysSetting) ? workdaysSetting.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6) : [1, 2, 3, 4, 5];
      const workdays = record.shift?.workdays ?? shiftAssignment?.shift.workdays ?? defaultWorkdays;
      if (!workdays.includes(record.date.getUTCDay())) addIssue(record, 'OUTSIDE_CONFIGURED_WORKDAYS', 'Review the assigned shift and source evidence; no automatic change.', 'Attendance falls outside the configured workdays.', true);
      const conflictingLeave = (leaves as Array<{ id: string; employeeProfileId: string; startDate: Date; endDate: Date; halfDayPeriod: string; leaveType: { paid: boolean } }>).find((leave) => leave.employeeProfileId === record.employeeProfileId && leave.startDate <= record.date && leave.endDate >= record.date);
      if (conflictingLeave) addIssue(record, 'APPROVED_LEAVE_CONFLICT', 'Review approved leave and attendance evidence; no automatic change.', `Attendance overlaps approved ${conflictingLeave.leaveType.paid ? 'paid' : 'unpaid'}${conflictingLeave.halfDayPeriod === 'FULL_DAY' ? '' : ' half-day'} leave ${conflictingLeave.id}.`, true);
      if (record.checkInAt && !record.checkOutAt) {
        const proposal = proposeStalePunchClosure({ checkInAt: record.checkInAt, attendanceDate: date, shift: record.shift, timeZone, now: new Date() });
        const activeBreak = record.breaks.some((item) => !item.endedAt);
        const closeAt = activeBreak ? null : proposal.autoCloseAt;
        addIssue(record, closeAt || proposal.manualReviewReason ? 'STALE_OPEN_PUNCH' : 'MISSING_PUNCH_OUT', closeAt ? `Eligible for system-estimated closure at ${closeAt.toISOString()}; check-in is preserved.` : 'Authorized reviewer must check source evidence before correction.', activeBreak ? 'Attendance has an open break.' : proposal.manualReviewReason ?? 'Punch-out is missing but the stale threshold or scheduled shift end has not been reached.', !closeAt);
      }
    }
    return { dryRun: true, organizationId, from: fromKey, to: toKey, issueCount: issues.length, issues };
  }
}
