import { BadRequestException, Injectable } from '@nestjs/common';
import { AttendanceStatus, HolidayStatus, LeaveStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { classifyDailyAttendance, summarizeDailyClassifications } from './attendance-summary';

type SummaryFilters = { departmentId?: string; designationId?: string; employeeProfileId?: string };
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
        where: { organizationId, deletedAt: null, ...(filters.departmentId ? { departmentId: filters.departmentId } : {}), ...(filters.designationId ? { designationId: filters.designationId } : {}), ...(filters.employeeProfileId ? { id: filters.employeeProfileId } : {}) },
        select: { id: true, employeeId: true, hireDate: true, employmentStatus: true, userId: true, user: { select: { firstName: true, lastName: true } }, departmentId: true, branchId: true, department: { select: { name: true } }, designation: { select: { name: true } }, profileDetails: { select: { exitDate: true } } },
      }),
      this.prisma.employeeShiftAssignment.findMany({
        where: { organizationId, effectiveFrom: { lte: to }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }] },
        include: { shift: { select: { id: true, workdays: true } } }, orderBy: { effectiveFrom: 'desc' },
      }),
      this.prisma.attendanceRecord.findMany({ where: { organizationId, date: { gte: from, lte: to }, ...(filters.employeeProfileId ? { employeeProfileId: filters.employeeProfileId } : {}) }, select: { employeeProfileId: true, date: true, status: true, checkInAt: true, checkOutAt: true, lateMinutes: true, breaks: { select: { startedAt: true, endedAt: true } } } }),
      this.prisma.leaveApplication.findMany({ where: { organizationId, status: LeaveStatus.APPROVED, startDate: { lte: to }, endDate: { gte: from }, ...(filters.employeeProfileId ? { employeeProfileId: filters.employeeProfileId } : {}) }, select: { employeeProfileId: true, startDate: true, endDate: true, halfDayPeriod: true } }),
      this.prisma.organizationHoliday.findMany({ where: { organizationId, status: HolidayStatus.ACTIVE, date: { gte: from, lte: to }, ...(filters.departmentId ? { OR: [{ departmentId: null }, { departmentId: filters.departmentId }] } : {}) }, select: { date: true, departmentId: true, branchId: true } }),
    ]);
    const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings) ? organization.settings as Record<string, unknown> : {};
    const configuredDays = Array.isArray(settings.workingDays) ? settings.workingDays.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6) : [1, 2, 3, 4, 5];
    const timeZone = typeof settings.timezone === 'string' && settings.timezone ? settings.timezone : 'UTC';
    const today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const assignments = shifts as Array<{ employeeProfileId: string | null; departmentId: string | null; effectiveFrom: Date; effectiveTo: Date | null; shift: { id: string; workdays: number[] } }>;
    const attendance = new Map((records as any[]).map((record) => [`${record.employeeProfileId}:${dayKey(record.date)}`, record]));
    const applications = leaves as Array<{ employeeProfileId: string; startDate: Date; endDate: Date; halfDayPeriod: string }>;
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
        const approvedLeave = applications.some((item) => item.employeeProfileId === employee.id && item.startDate <= dateAt(date) && item.endDate >= dateAt(date));
        const record = attendance.get(`${employee.id}:${date}`);
        if (filters.departmentId && employee.departmentId !== filters.departmentId) return null;
        return classifyDailyAttendance({ date, future: date > today, holiday, employee: { id: employee.id, employeeId: employee.employeeId, userId: employee.userId, firstName: employee.user.firstName, lastName: employee.user.lastName, hireDate: employee.hireDate, exitDate: employee.profileDetails?.exitDate ?? null, employmentStatus: employee.employmentStatus, departmentId: employee.departmentId, departmentName: employee.department?.name ?? 'Unassigned', designationName: employee.designation?.name ?? null, branchId: employee.branchId }, workdays, attendance: record ? { status: record.status as AttendanceStatus, checkInAt: record.checkInAt, checkOutAt: record.checkOutAt, lateMinutes: record.lateMinutes, breaks: record.breaks } : null, approvedLeave });
      }).filter((item): item is NonNullable<typeof item> => item !== null);
      output.push({ date, summary: summarizeDailyClassifications(classifications), classifications });
    }
    return output;
  }
}
