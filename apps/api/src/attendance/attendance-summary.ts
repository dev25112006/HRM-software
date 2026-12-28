import { AttendanceStatus, AttendanceWorkLocation } from '@prisma/client';
import { calculateProductiveMinutes } from './attendance-calculation';
import { organizationWallTimeToUtc } from '../common/organization-timezone';

export type DailyAttendanceInput = {
  date: string;
  future: boolean;
  holiday: boolean;
  employee: { id: string; hireDate: Date; exitDate: Date | null; employmentStatus?: string; employeeId?: string; userId?: string; firstName?: string; lastName?: string; designationName?: string | null; departmentId: string | null; departmentName?: string; branchId: string | null };
  workdays: number[];
  scheduleConfigured?: boolean;
  attendance: { status: AttendanceStatus; workLocation?: AttendanceWorkLocation; checkInAt: Date | null; checkOutAt: Date | null; lateMinutes: number; breaks: Array<{ startedAt: Date; endedAt: Date | null }> } | null;
  approvedLeave: boolean;
  sources?: { attendanceRecordId?: string; attendanceSource?: string; correctionReason?: string | null; correctedById?: string | null; shiftId?: string | null; shiftAssignmentId?: string; shiftAssignmentIds?: string[]; leaveApplicationIds?: string[]; holidayIds?: string[]; issueType?: string; scheduleSource?: 'attendance-shift' | 'employee-shift-assignment' | 'organization-policy' | 'unconfigured'; workdays?: number[] };
  approvedLeavePaid?: boolean;
  approvedLeaveHalfDay?: boolean;
  approvedLeaveDays?: number;
};

export type DailyAttendanceClassification = {
  employeeProfileId: string;
  departmentId: string | null;
  departmentName?: string;
  employeeId?: string;
  userId?: string;
  firstName?: string;
  lastName?: string;
  designationName?: string | null;
  checkInAt?: Date | null;
  checkOutAt?: Date | null;
  lateMinutes?: number;
  status: 'PRESENT' | 'LATE' | 'HALF_DAY' | 'EARLY_LEAVE' | 'ABSENT' | 'APPROVED_LEAVE' | 'INCOMPLETE' | 'NOT_SCHEDULED' | 'FUTURE';
  attendanceStatus?: AttendanceStatus;
  workLocation: AttendanceWorkLocation | null;
  eligible: boolean;
  productiveMinutes: number | null;
  invalidRecord: boolean;
  attendanceDuringApprovedLeave: boolean;
  sourceDetails: NonNullable<DailyAttendanceInput['sources']>;
  scheduledWorkday: boolean;
  approvedLeavePaid?: boolean;
  approvedLeaveHalfDay?: boolean;
  approvedLeaveDays?: number;
};

/** Precedence: eligibility -> source/schedule validity -> policy-counted approved leave -> holiday/weekly-off -> future -> attendance -> absent. */
export function classifyDailyAttendance(input: DailyAttendanceInput): DailyAttendanceClassification {
  const { employee, date, workdays, attendance } = input;
  const utcDate = new Date(`${date}T00:00:00.000Z`);
  const terminal = new Set(['TERMINATED', 'RESIGNED', 'RETIRED', 'INACTIVE']);
  const eligible = employee.hireDate.getTime() <= utcDate.getTime()
    && (!employee.exitDate || employee.exitDate.getTime() >= utcDate.getTime())
    && (!terminal.has(employee.employmentStatus ?? '') || Boolean(employee.exitDate && employee.exitDate.getTime() >= utcDate.getTime()));
  const scheduledWorkday = workdays.includes(utcDate.getUTCDay());
  const base = { employeeProfileId: employee.id, departmentId: employee.departmentId, departmentName: employee.departmentName, employeeId: employee.employeeId, userId: employee.userId, firstName: employee.firstName, lastName: employee.lastName, designationName: employee.designationName, checkInAt: attendance?.checkInAt ?? null, checkOutAt: attendance?.checkOutAt ?? null, lateMinutes: attendance?.lateMinutes ?? 0, workLocation: attendance?.workLocation ?? null, eligible, productiveMinutes: null, invalidRecord: false, attendanceDuringApprovedLeave: Boolean(input.approvedLeave && (attendance?.checkInAt || attendance?.checkOutAt)), sourceDetails: input.sources ?? {}, scheduledWorkday, ...(input.approvedLeave ? { approvedLeavePaid: input.approvedLeavePaid ?? true, approvedLeaveHalfDay: input.approvedLeaveHalfDay ?? false, approvedLeaveDays: input.approvedLeaveDays ?? (input.approvedLeaveHalfDay ? 0.5 : 1) } : {}) };
  if (!eligible) return { ...base, status: 'NOT_SCHEDULED' };
  if (input.sources?.issueType) return { ...base, status: 'INCOMPLETE', invalidRecord: true };
  if (input.approvedLeave) return { ...base, status: 'APPROVED_LEAVE' };
  if (input.scheduleConfigured === false) return { ...base, status: 'INCOMPLETE', invalidRecord: true };
  if (input.holiday || !scheduledWorkday) return { ...base, eligible: false, status: 'NOT_SCHEDULED' };
  if (input.future) return { ...base, status: 'FUTURE' };
  if (!attendance) return { ...base, status: 'ABSENT' };
  if (attendance.lateMinutes < 0 || (attendance.status === AttendanceStatus.ABSENT && attendance.checkInAt && attendance.checkOutAt)) return { ...base, status: 'INCOMPLETE', invalidRecord: true };
  if (!attendance.checkInAt || !attendance.checkOutAt) return { ...base, status: 'INCOMPLETE' };
  try {
    const productiveMinutes = calculateProductiveMinutes(attendance.checkInAt, attendance.checkOutAt, attendance.breaks);
    const status = attendance.status === AttendanceStatus.LATE || attendance.lateMinutes > 0
      ? 'LATE'
      : attendance.status === AttendanceStatus.HALF_DAY
        ? 'HALF_DAY'
        : attendance.status === AttendanceStatus.EARLY_LEAVE
          ? 'EARLY_LEAVE'
          : 'PRESENT';
    return { ...base, status, attendanceStatus: attendance.status, productiveMinutes };
  } catch {
    return { ...base, status: 'INCOMPLETE', invalidRecord: true };
  }
}

export function summarizeDailyClassifications(items: DailyAttendanceClassification[]) {
  const eligible = items.filter((item) => item.eligible && item.status !== 'FUTURE');
  const count = (status: DailyAttendanceClassification['status']) => eligible.filter((item) => item.status === status).length;
  const statusCounts = {
    PRESENT: count('PRESENT'), LATE: count('LATE'), HALF_DAY: count('HALF_DAY'), EARLY_LEAVE: count('EARLY_LEAVE'),
    ABSENT: count('ABSENT'), APPROVED_LEAVE: count('APPROVED_LEAVE'), INCOMPLETE: count('INCOMPLETE'),
  };
  const workLocationCounts = {
    OFFICE: eligible.filter((item) => item.workLocation === AttendanceWorkLocation.OFFICE && item.checkInAt).length,
    WFH: eligible.filter((item) => item.workLocation === AttendanceWorkLocation.WFH && item.checkInAt).length,
    REMOTE: eligible.filter((item) => item.workLocation === AttendanceWorkLocation.REMOTE && item.checkInAt).length,
  };
  const total = Object.values(statusCounts).reduce((sum, value) => sum + value, 0);
  return {
    total,
    statusCounts,
    workLocationCounts,
    totalEmployees: total,
    present: count('PRESENT'), late: count('LATE'), halfDay: count('HALF_DAY'), earlyLeave: count('EARLY_LEAVE'), absent: count('ABSENT'),
    onLeave: count('APPROVED_LEAVE'), incomplete: count('INCOMPLETE'),
    notScheduled: items.filter((item) => item.status === 'NOT_SCHEDULED').length,
    future: items.filter((item) => item.eligible && item.status === 'FUTURE').length,
    invalidRecords: eligible.filter((item) => item.invalidRecord).length,
    totalRecords: eligible.filter((item) => ['PRESENT', 'LATE', 'HALF_DAY', 'EARLY_LEAVE', 'INCOMPLETE'].includes(item.status)).length,
    unpaidLeaveDays: eligible.filter((item) => item.status === 'APPROVED_LEAVE' && item.approvedLeavePaid === false).reduce((sum, item) => sum + (item.approvedLeaveDays ?? 1), 0),
    halfDayLeaveCount: eligible.filter((item) => item.status === 'APPROVED_LEAVE' && item.approvedLeaveHalfDay).length,
    attendanceDuringApprovedLeave: eligible.filter((item) => item.attendanceDuringApprovedLeave).length,
    notCheckedIn: count('ABSENT') + eligible.filter((item) => item.status === 'INCOMPLETE' && !item.checkInAt).length,
    totalProductiveMinutes: eligible.reduce((sum, item) => sum + (item.productiveMinutes ?? 0), 0),
  };
}

export function summarizeAttendanceRange(days: Array<{ summary: ReturnType<typeof summarizeDailyClassifications> }>) {
  const keys: Array<keyof ReturnType<typeof summarizeDailyClassifications>['statusCounts']> = ['PRESENT', 'LATE', 'HALF_DAY', 'EARLY_LEAVE', 'ABSENT', 'APPROVED_LEAVE', 'INCOMPLETE'];
  const statusCounts = Object.fromEntries(keys.map((key) => [key, days.reduce((sum, day) => sum + day.summary.statusCounts[key], 0)])) as Record<typeof keys[number], number>;
  const total = Object.values(statusCounts).reduce((sum, value) => sum + value, 0);
  const workLocationCounts = {
    OFFICE: days.reduce((sum, day) => sum + (day.summary.workLocationCounts?.OFFICE ?? 0), 0),
    WFH: days.reduce((sum, day) => sum + (day.summary.workLocationCounts?.WFH ?? 0), 0),
    REMOTE: days.reduce((sum, day) => sum + (day.summary.workLocationCounts?.REMOTE ?? 0), 0),
  };
  return {
    total,
    statusCounts,
    workLocationCounts,
    totalEmployees: total,
    present: statusCounts.PRESENT,
    late: statusCounts.LATE,
    halfDay: statusCounts.HALF_DAY,
    earlyLeave: statusCounts.EARLY_LEAVE,
    absent: statusCounts.ABSENT,
    onLeave: statusCounts.APPROVED_LEAVE,
    incomplete: statusCounts.INCOMPLETE,
    notScheduled: days.reduce((sum, day) => sum + day.summary.notScheduled, 0),
    future: days.reduce((sum, day) => sum + day.summary.future, 0),
    totalRecords: days.reduce((sum, day) => sum + day.summary.totalRecords, 0),
    unpaidLeaveDays: days.reduce((sum, day) => sum + day.summary.unpaidLeaveDays, 0),
    halfDayLeaveCount: days.reduce((sum, day) => sum + day.summary.halfDayLeaveCount, 0),
    attendanceDuringApprovedLeave: days.reduce((sum, day) => sum + day.summary.attendanceDuringApprovedLeave, 0),
    totalProductiveMinutes: days.reduce((sum, day) => sum + day.summary.totalProductiveMinutes, 0),
  };
}

export type StalePunchShift = { startTime: string; endTime: string; crossesMidnight: boolean } | null;
export type StalePunchProposal = { autoCloseAt: Date | null; manualReviewReason: string | null };

/** Estimates scheduled shift end only after a 16-hour stale threshold. Missing, invalid, or >16h shift rules require human review. */
export function proposeStalePunchClosure(input: { checkInAt: Date; attendanceDate: string; shift: StalePunchShift; timeZone: string; now: Date; staleAfterHours?: number }): StalePunchProposal {
  const thresholdMs = (input.staleAfterHours ?? 16) * 60 * 60 * 1000;
  if (!Number.isFinite(input.checkInAt.getTime()) || input.now.getTime() < input.checkInAt.getTime() + thresholdMs) return { autoCloseAt: null, manualReviewReason: null };
  if (!input.shift) return { autoCloseAt: null, manualReviewReason: 'No assigned shift defines an estimated departure time.' };
  const parseMinutes = (value: string) => {
    const match = /^(\d{2}):(\d{2})$/.exec(value);
    if (!match) return null;
    const hours = Number(match[1]); const minutes = Number(match[2]);
    return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null;
  };
  const start = parseMinutes(input.shift.startTime); const end = parseMinutes(input.shift.endTime);
  if (start === null || end === null) return { autoCloseAt: null, manualReviewReason: 'Assigned shift times are invalid.' };
  const durationMinutes = end - start + (input.shift.crossesMidnight ? 1440 : 0);
  if (durationMinutes <= 0) return { autoCloseAt: null, manualReviewReason: 'Assigned shift has an invalid date sequence.' };
  if (durationMinutes > 16 * 60) return { autoCloseAt: null, manualReviewReason: 'Assigned shift exceeds the 16-hour automatic closure limit.' };
  const date = new Date(`${input.attendanceDate}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== input.attendanceDate) return { autoCloseAt: null, manualReviewReason: 'Attendance date is invalid.' };
  if (input.shift.crossesMidnight) date.setUTCDate(date.getUTCDate() + 1);
  let scheduledEnd: Date;
  try { scheduledEnd = organizationWallTimeToUtc(date.toISOString().slice(0, 10), input.shift.endTime, input.timeZone); }
  catch { return { autoCloseAt: null, manualReviewReason: 'Organization timezone or shift end cannot be resolved.' }; }
  if (scheduledEnd <= input.checkInAt) return { autoCloseAt: null, manualReviewReason: 'Scheduled shift end is not after the recorded punch-in.' };
  if (scheduledEnd > input.now) return { autoCloseAt: null, manualReviewReason: null };
  return { autoCloseAt: scheduledEnd, manualReviewReason: null };
}
