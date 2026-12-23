import { AttendanceStatus } from '@prisma/client';
import { classifyDailyAttendance, summarizeDailyClassifications } from './attendance-summary';

const employee = { id: 'emp-1', hireDate: new Date('2026-01-01T00:00:00Z'), exitDate: null, departmentId: 'dep-1', branchId: null };
const day = '2026-12-20';
const base = { date: day, future: false, holiday: false, employee, workdays: [1, 2, 3, 4, 5, 6, 0], attendance: null, approvedLeave: false } as const;

describe('classifyDailyAttendance', () => {
  it('classifies an unpunched eligible workday as absent', () => expect(classifyDailyAttendance(base).status).toBe('ABSENT'));
  it('does not treat a pending leave request as approved leave', () => expect(classifyDailyAttendance({ ...base, approvedLeave: false }).status).toBe('ABSENT'));
  it('excludes approved leave, holidays, weekly offs, and future dates from absence', () => {
    expect(classifyDailyAttendance({ ...base, approvedLeave: true }).status).toBe('APPROVED_LEAVE');
    expect(classifyDailyAttendance({ ...base, holiday: true }).eligible).toBe(false);
    expect(classifyDailyAttendance({ ...base, workdays: [1, 2, 3, 4, 5] }).eligible).toBe(false); // Sunday
    expect(classifyDailyAttendance({ ...base, future: true }).status).toBe('FUTURE');
  });
  it('excludes employees before hire and after exit dates', () => {
    expect(classifyDailyAttendance({ ...base, employee: { ...employee, hireDate: new Date('2026-12-21T00:00:00Z') } }).eligible).toBe(false);
    expect(classifyDailyAttendance({ ...base, employee: { ...employee, exitDate: new Date('2026-12-19T00:00:00Z') } }).eligible).toBe(false);
    expect(classifyDailyAttendance({ ...base, employee: { ...employee, employmentStatus: 'TERMINATED' } }).eligible).toBe(false);
  });
  it('separates incomplete and invalid sessions from valid presence', () => {
    expect(classifyDailyAttendance({ ...base, attendance: { status: AttendanceStatus.PRESENT, checkInAt: new Date('2026-12-20T08:00:00Z'), checkOutAt: null, lateMinutes: 0, breaks: [] } }).status).toBe('INCOMPLETE');
    const invalid = classifyDailyAttendance({ ...base, attendance: { status: AttendanceStatus.PRESENT, checkInAt: new Date('2026-12-20T08:00:00Z'), checkOutAt: new Date('2026-12-21T09:00:00Z'), lateMinutes: 0, breaks: [] } });
    expect(invalid).toMatchObject({ status: 'INCOMPLETE', invalidRecord: true });
  });
  it('preserves recorded half-day and early-leave statuses in the shared summary', () => {
    const record = (status: AttendanceStatus) => ({ status, checkInAt: new Date('2026-12-20T08:00:00Z'), checkOutAt: new Date('2026-12-20T11:30:00Z'), lateMinutes: 0, breaks: [] });
    const halfDay = classifyDailyAttendance({ ...base, attendance: record(AttendanceStatus.HALF_DAY) });
    const earlyLeave = classifyDailyAttendance({ ...base, attendance: record(AttendanceStatus.EARLY_LEAVE) });
    expect(halfDay.status).toBe('HALF_DAY');
    expect(earlyLeave.status).toBe('EARLY_LEAVE');
    expect(summarizeDailyClassifications([halfDay, earlyLeave])).toMatchObject({ totalEmployees: 2, halfDay: 1, earlyLeave: 1, present: 0, totalRecords: 2 });
  });
  it('reconciles eligible employees into mutually exclusive buckets', () => {
    const results = [
      classifyDailyAttendance(base),
      classifyDailyAttendance({ ...base, employee: { ...employee, id: 'emp-2' }, approvedLeave: true }),
      classifyDailyAttendance({ ...base, employee: { ...employee, id: 'emp-3' }, attendance: { status: AttendanceStatus.LATE, checkInAt: new Date('2026-12-20T08:00:00Z'), checkOutAt: new Date('2026-12-20T11:30:00Z'), lateMinutes: 4, breaks: [] } }),
    ];
    const summary = summarizeDailyClassifications(results);
    expect(summary).toMatchObject({ totalEmployees: 3, absent: 1, onLeave: 1, late: 1, present: 0, incomplete: 0 });
    expect(summary.present + summary.late + summary.absent + summary.onLeave + summary.incomplete).toBe(summary.totalEmployees);
  });
});
