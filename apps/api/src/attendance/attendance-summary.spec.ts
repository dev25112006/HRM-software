import { AttendanceStatus, AttendanceWorkLocation } from '@prisma/client';
import { classifyDailyAttendance, proposeStalePunchClosure, summarizeAttendanceRange, summarizeDailyClassifications } from './attendance-summary';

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
    expect(classifyDailyAttendance({ ...base, employee: { ...employee, employmentStatus: 'RESIGNED' } }).eligible).toBe(false);
  });
  it('separates incomplete and invalid sessions from valid presence', () => {
    expect(classifyDailyAttendance({ ...base, attendance: { status: AttendanceStatus.PRESENT, checkInAt: new Date('2026-12-20T08:00:00Z'), checkOutAt: null, lateMinutes: 0, breaks: [] } }).status).toBe('INCOMPLETE');
    const invalid = classifyDailyAttendance({ ...base, attendance: { status: AttendanceStatus.PRESENT, checkInAt: new Date('2026-12-20T08:00:00Z'), checkOutAt: new Date('2026-12-21T09:00:00Z'), lateMinutes: 0, breaks: [] } });
    expect(invalid).toMatchObject({ status: 'INCOMPLETE', invalidRecord: true });
  });
  it('fails closed on contradictory absence punches and invalid negative lateness', () => {
    const presentButAbsent = classifyDailyAttendance({ ...base, attendance: { status: AttendanceStatus.ABSENT, checkInAt: new Date('2026-12-20T08:00:00Z'), checkOutAt: new Date('2026-12-20T17:00:00Z'), lateMinutes: 0, breaks: [] } });
    const negativeLate = classifyDailyAttendance({ ...base, attendance: { status: AttendanceStatus.PRESENT, checkInAt: new Date('2026-12-20T08:00:00Z'), checkOutAt: new Date('2026-12-20T17:00:00Z'), lateMinutes: -1, breaks: [] } });
    expect(presentButAbsent).toMatchObject({ status: 'INCOMPLETE', invalidRecord: true });
    expect(negativeLate).toMatchObject({ status: 'INCOMPLETE', invalidRecord: true });
  });
  it('preserves recorded half-day and early-leave statuses in the shared summary', () => {
    const record = (status: AttendanceStatus) => ({ status, checkInAt: new Date('2026-12-20T08:00:00Z'), checkOutAt: new Date('2026-12-20T11:30:00Z'), lateMinutes: 0, breaks: [] });
    const halfDay = classifyDailyAttendance({ ...base, attendance: record(AttendanceStatus.HALF_DAY) });
    const earlyLeave = classifyDailyAttendance({ ...base, attendance: record(AttendanceStatus.EARLY_LEAVE) });
    expect(halfDay.status).toBe('HALF_DAY');
    expect(earlyLeave.status).toBe('EARLY_LEAVE');
    expect(summarizeDailyClassifications([halfDay, earlyLeave])).toMatchObject({ totalEmployees: 2, halfDay: 1, earlyLeave: 1, present: 0, totalRecords: 2 });
  });
  it('keeps work location orthogonal to attendance status and counts WFH and remote employee-days', () => {
    const attended = (workLocation: AttendanceWorkLocation) => classifyDailyAttendance({ ...base, attendance: { status: AttendanceStatus.LATE, workLocation, checkInAt: new Date('2026-12-20T08:00:00Z'), checkOutAt: new Date('2026-12-20T17:00:00Z'), lateMinutes: 4, breaks: [] } });
    const summary = summarizeDailyClassifications([attended(AttendanceWorkLocation.WFH), attended(AttendanceWorkLocation.REMOTE)]);
    expect(summary.statusCounts.LATE).toBe(2);
    expect(summary.workLocationCounts).toEqual({ OFFICE: 0, WFH: 1, REMOTE: 1 });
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
    expect(summary.total).toBe(Object.values(summary.statusCounts).reduce((sum, count) => sum + count, 0));
  });

  it('aggregates daily status buckets as employee-days with an explicit denominator', () => {
    const first = summarizeDailyClassifications([classifyDailyAttendance(base), classifyDailyAttendance({ ...base, employee: { ...employee, id: 'emp-2' }, approvedLeave: true })]);
    const second = summarizeDailyClassifications([classifyDailyAttendance({ ...base, date: '2026-12-21', employee: { ...employee, id: 'emp-3' }, attendance: { status: AttendanceStatus.HALF_DAY, checkInAt: new Date('2026-12-21T08:00:00Z'), checkOutAt: new Date('2026-12-21T12:00:00Z'), lateMinutes: 0, breaks: [] } })]);
    const range = summarizeAttendanceRange([{ summary: first }, { summary: second }]);
    expect(range).toMatchObject({ total: 3, absent: 1, onLeave: 1, halfDay: 1, totalEmployees: 3 });
    expect(range.total).toBe(Object.values(range.statusCounts).reduce((sum, count) => sum + count, 0));
  });

  it('preserves half-day and unpaid approved-leave semantics without double-counting the employee-day', () => {
    const item = classifyDailyAttendance({ ...base, approvedLeave: true, approvedLeavePaid: false, approvedLeaveHalfDay: true, approvedLeaveDays: 0.5 });
    const summary = summarizeDailyClassifications([item]);
    expect(item).toMatchObject({ status: 'APPROVED_LEAVE', approvedLeavePaid: false, approvedLeaveHalfDay: true, approvedLeaveDays: 0.5 });
    expect(summary).toMatchObject({ total: 1, onLeave: 1, unpaidLeaveDays: 0.5, halfDayLeaveCount: 1 });
  });

  it('waits for the 16-hour threshold and estimates a normal shift end without claiming verified departure', () => {
    const checkInAt = new Date('2026-12-26T03:30:00.000Z');
    const shift = { startTime: '09:00', endTime: '17:00', crossesMidnight: false };
    expect(proposeStalePunchClosure({ checkInAt, attendanceDate: '2026-12-26', shift, timeZone: 'Asia/Kolkata', now: new Date('2026-12-26T19:29:59.000Z') })).toEqual({ autoCloseAt: null, manualReviewReason: null });
    expect(proposeStalePunchClosure({ checkInAt, attendanceDate: '2026-12-26', shift, timeZone: 'Asia/Kolkata', now: new Date('2026-12-26T19:30:01.000Z') })).toEqual({ autoCloseAt: new Date('2026-12-26T11:30:00.000Z'), manualReviewReason: null });
  });

  it('preserves a valid overnight shift and requires review for long or unconfigured shifts', () => {
    const checkInAt = new Date('2026-12-26T22:00:00.000Z');
    const now = new Date('2026-12-27T14:01:00.000Z');
    expect(proposeStalePunchClosure({ checkInAt, attendanceDate: '2026-12-26', shift: { startTime: '22:00', endTime: '06:00', crossesMidnight: true }, timeZone: 'Asia/Kolkata', now }).autoCloseAt).toEqual(new Date('2026-12-27T00:30:00.000Z'));
    expect(proposeStalePunchClosure({ checkInAt, attendanceDate: '2026-12-26', shift: { startTime: '07:00', endTime: '01:00', crossesMidnight: true }, timeZone: 'Asia/Kolkata', now }).manualReviewReason).toMatch(/exceeds the 16-hour/i);
    expect(proposeStalePunchClosure({ checkInAt, attendanceDate: '2026-12-26', shift: null, timeZone: 'Asia/Kolkata', now }).manualReviewReason).toMatch(/no assigned shift/i);
  });
});
