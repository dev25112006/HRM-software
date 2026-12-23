import { AttendanceStatus } from '@prisma/client';
import { calculateProductiveMinutes } from './attendance-calculation';

export type DailyAttendanceInput = {
  date: string;
  future: boolean;
  holiday: boolean;
  employee: { id: string; hireDate: Date; exitDate: Date | null; employmentStatus?: string; employeeId?: string; userId?: string; firstName?: string; lastName?: string; designationName?: string | null; departmentId: string | null; departmentName?: string; branchId: string | null };
  workdays: number[];
  attendance: { status: AttendanceStatus; checkInAt: Date | null; checkOutAt: Date | null; lateMinutes: number; breaks: Array<{ startedAt: Date; endedAt: Date | null }> } | null;
  approvedLeave: boolean;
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
  eligible: boolean;
  productiveMinutes: number | null;
  invalidRecord: boolean;
};

/** Precedence: eligibility -> schedule/holiday -> future -> approved leave -> attendance validity -> absent. */
export function classifyDailyAttendance(input: DailyAttendanceInput): DailyAttendanceClassification {
  const { employee, date, workdays, attendance } = input;
  const utcDate = new Date(`${date}T00:00:00.000Z`);
  const eligible = employee.hireDate.getTime() <= utcDate.getTime()
    && (!employee.exitDate || employee.exitDate.getTime() >= utcDate.getTime())
    && (employee.employmentStatus !== 'TERMINATED' || Boolean(employee.exitDate && employee.exitDate.getTime() >= utcDate.getTime()));
  const base = { employeeProfileId: employee.id, departmentId: employee.departmentId, departmentName: employee.departmentName, employeeId: employee.employeeId, userId: employee.userId, firstName: employee.firstName, lastName: employee.lastName, designationName: employee.designationName, checkInAt: attendance?.checkInAt ?? null, checkOutAt: attendance?.checkOutAt ?? null, lateMinutes: attendance?.lateMinutes ?? 0, eligible, productiveMinutes: null, invalidRecord: false };
  if (!eligible) return { ...base, status: 'NOT_SCHEDULED' };
  if (input.holiday || !workdays.includes(utcDate.getUTCDay())) return { ...base, eligible: false, status: 'NOT_SCHEDULED' };
  if (input.future) return { ...base, status: 'FUTURE' };
  if (input.approvedLeave) return { ...base, status: 'APPROVED_LEAVE' };
  if (!attendance) return { ...base, status: 'ABSENT' };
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
  return {
    totalEmployees: eligible.length,
    present: count('PRESENT'), late: count('LATE'), halfDay: count('HALF_DAY'), earlyLeave: count('EARLY_LEAVE'), absent: count('ABSENT'),
    onLeave: count('APPROVED_LEAVE'), incomplete: count('INCOMPLETE'),
    notScheduled: items.filter((item) => item.status === 'NOT_SCHEDULED').length,
    future: items.filter((item) => item.eligible && item.status === 'FUTURE').length,
    invalidRecords: eligible.filter((item) => item.invalidRecord).length,
    totalRecords: eligible.filter((item) => ['PRESENT', 'LATE', 'HALF_DAY', 'EARLY_LEAVE', 'INCOMPLETE'].includes(item.status)).length,
    notCheckedIn: count('ABSENT') + eligible.filter((item) => item.status === 'INCOMPLETE' && !item.checkInAt).length,
    totalProductiveMinutes: eligible.reduce((sum, item) => sum + (item.productiveMinutes ?? 0), 0),
  };
}
