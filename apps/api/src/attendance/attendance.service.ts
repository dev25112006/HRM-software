import { Injectable, NotFoundException, BadRequestException, ForbiddenException, ConflictException, Optional, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { JwtPayload } from '../auth/crypto';
import { CheckInDto } from './dto/check-in.dto';
import { CheckOutDto } from './dto/check-out.dto';
import { UpdateAttendanceDto } from './dto/update-attendance.dto';
import { ManualAttendanceDto } from './dto/manual-attendance.dto';
import { QueryAttendanceDto } from './dto/query-attendance.dto';
import { CreateShiftDto } from './dto/create-shift.dto';
import { UpdateShiftDto } from './dto/update-shift.dto';
import { AssignShiftDto } from './dto/assign-shift.dto';
import { AdminAttendanceRosterDto, BulkAdminAttendanceDto } from './dto/admin-attendance.dto';
import { AttendanceStatus, AttendanceSource, AttendanceRegularisationStatus, AttendanceWorkLocation, OvertimeRequestStatus, Prisma } from '@prisma/client';
import { AttendanceEvidenceStorage } from './attendance-evidence.storage';
import { UploadedFile } from '../common/uploaded-file';
import { NotificationsService } from '../notifications/notifications.service';
import { calculateProductiveMinutes } from './attendance-calculation';
import { AttendanceSummaryService } from './attendance-summary.service';
import { proposeStalePunchClosure, summarizeAttendanceRange } from './attendance-summary';
import { organizationLocalDate, organizationWallTimeToUtc } from '../common/organization-timezone';
import { CreateAttendanceRegularisationDto } from './dto/attendance-regularisation.dto';
import { CreateOvertimeRequestDto } from './dto/overtime.dto';
import { findContainingGeofence, OfficeGeofence } from './geofence';

// Browser geolocation accuracy is an estimated radius in meters. Keep this
// configurable per organization, with the product default formerly set to 200m.
const DEFAULT_MAX_GPS_ACCURACY_METERS = 200;

@Injectable()
export class AttendanceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AttendanceService.name);
  private stalePunchTimer?: ReturnType<typeof setInterval>;
  constructor(private readonly prisma: PrismaService, private readonly evidence: AttendanceEvidenceStorage, private readonly notifications: NotificationsService, @Optional() private readonly attendanceSummary?: AttendanceSummaryService) {}

  onModuleInit() {
    if (process.env.ATTENDANCE_STALE_PUNCH_AUTO_CLOSE_ENABLED !== 'true') return;
    this.stalePunchTimer = setInterval(() => void this.autoCloseStaleOpenPunches().catch((error: unknown) => this.logger.error('Stale attendance auto-closure failed', error instanceof Error ? error.stack : undefined)), 15 * 60 * 1000);
    this.stalePunchTimer.unref?.();
  }

  onModuleDestroy() { if (this.stalePunchTimer) clearInterval(this.stalePunchTimer); }

  private async lockEmployeeAttendance(tx: Prisma.TransactionClient, organizationId: string, employeeProfileId: string): Promise<void> {
    const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT "id" FROM "EmployeeProfile" WHERE "id" = ${employeeProfileId} AND "organizationId" = ${organizationId} AND "deletedAt" IS NULL AND "employmentStatus" = 'ACTIVE' FOR UPDATE`);
    if (!locked.length) throw new ConflictException('Employee is no longer active in this organization. Refresh attendance and try again.');
  }

  private getOrgId(user: JwtPayload): string {
    if (!user.orgId) throw new ForbiddenException('No organization context');
    return user.orgId;
  }

  private productiveMinutes(start: Date, end: Date, breaks: Array<{ startedAt: Date; endedAt: Date | null }>): number {
    try { return calculateProductiveMinutes(start, end, breaks); }
    catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'Attendance duration is invalid and requires correction.'); }
  }

  private isConcurrentAttendanceWrite(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && ['P2025', 'P2034'].includes(error.code);
  }

  private attendanceOutput<T extends { checkInAt: Date | null; checkOutAt: Date | null; actualWorkMinutes?: number | null; breaks?: Array<{ startedAt: Date; endedAt: Date | null }> }>(record: T): T & { invalidRecord: boolean; actualWorkMinutes: number | null } {
    if (!record.checkInAt || !record.checkOutAt) return { ...record, actualWorkMinutes: null, invalidRecord: false };
    try { return { ...record, actualWorkMinutes: this.productiveMinutes(record.checkInAt, record.checkOutAt, record.breaks ?? []), invalidRecord: false }; }
    catch { return { ...record, actualWorkMinutes: null, invalidRecord: true }; }
  }

  private async getAttendancePolicy(organizationId: string) {
    const organization = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } });
    const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings)
      ? organization.settings as Record<string, unknown> : {};
    const policy = settings.attendancePolicy && typeof settings.attendancePolicy === 'object' && !Array.isArray(settings.attendancePolicy)
      ? settings.attendancePolicy as Record<string, unknown> : {};
    const configuredAccuracy = policy.maxGpsAccuracyMeters;
    return {
      maxGpsAccuracyMeters: typeof configuredAccuracy === 'number' && Number.isInteger(configuredAccuracy) && configuredAccuracy >= 1 && configuredAccuracy <= 10000
        ? configuredAccuracy : DEFAULT_MAX_GPS_ACCURACY_METERS,
      geofenceRequired: policy.geofenceRequired === true,
      allowAdminQuickPunchWithReason: policy.allowAdminQuickPunchWithReason === true,
      allowImageUploadFallback: policy.allowImageUploadFallback === true,
      allowWfh: policy.allowWfh === true,
      allowRemote: policy.allowRemote === true,
      lateMarkAfterMinutes: typeof policy.lateMarkAfterMinutes === 'number' ? policy.lateMarkAfterMinutes : 0,
      halfDayAfterLateMinutes: typeof policy.halfDayAfterLateMinutes === 'number' ? policy.halfDayAfterLateMinutes : null,
      fullDayWorkMinutes: typeof policy.fullDayWorkMinutes === 'number' ? policy.fullDayWorkMinutes : null,
      permittedShortBreaks: typeof policy.permittedShortBreaks === 'number' && policy.permittedShortBreaks > 0 ? policy.permittedShortBreaks : 2,
      maxShortBreakMinutes: typeof policy.maxShortBreakMinutes === 'number' && policy.maxShortBreakMinutes > 0 ? policy.maxShortBreakMinutes : 15,
      totalShortBreakMinutes: typeof policy.totalShortBreakMinutes === 'number' && policy.totalShortBreakMinutes > 0 ? policy.totalShortBreakMinutes : 30,
      lunchStartTime: typeof policy.lunchStartTime === 'string' ? policy.lunchStartTime : null,
      lunchEndTime: typeof policy.lunchEndTime === 'string' ? policy.lunchEndTime : null,
      lunchDurationMinutes: typeof policy.lunchDurationMinutes === 'number' ? policy.lunchDurationMinutes : 0,
      lunchFlexible: policy.lunchFlexible === true,
      officialStartTime: typeof policy.officialStartTime === 'string' ? policy.officialStartTime : null,
      gracePeriodMinutes: typeof policy.gracePeriodMinutes === 'number' ? policy.gracePeriodMinutes : null,
    };
  }

  /** Idempotent system correction. The original check-in and source remain untouched; the estimated end is never presented as verified. */
  async autoCloseStaleOpenPunches(now = new Date()) {
    const cutoff = new Date(now.getTime() - 16 * 60 * 60 * 1000);
    const candidates = await this.prisma.attendanceRecord.findMany({
      where: { checkInAt: { lte: cutoff }, checkOutAt: null, correctionReason: null, source: { not: AttendanceSource.IMPORT } },
      select: { id: true, organizationId: true, employeeProfileId: true, date: true, checkInAt: true, checkOutAt: true, status: true, source: true, notes: true, breaks: { select: { startedAt: true, endedAt: true } }, shift: { select: { startTime: true, endTime: true, crossesMidnight: true } } },
      orderBy: { checkInAt: 'asc' },
      take: 1000,
    });
    if (!candidates.length) return { examined: 0, closed: 0, skipped: 0 };
    const organizationIds = [...new Set(candidates.map((record) => record.organizationId))];
    const organizations = await this.prisma.organization.findMany({ where: { id: { in: organizationIds } }, select: { id: true, settings: true } });
    const zones = new Map((organizations as Array<{ id: string; settings: unknown }>).map((organization) => {
      const settings = organization.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings) ? organization.settings as Record<string, unknown> : {};
      const candidate = typeof settings.timezone === 'string' && settings.timezone.trim() ? settings.timezone.trim() : 'UTC';
      try { new Intl.DateTimeFormat('en-US', { timeZone: candidate }); return [organization.id, candidate] as const; }
      catch { return [organization.id, 'UTC'] as const; }
    }));
    let closed = 0; let skipped = 0;
    for (const record of candidates) {
      const checkInAt = record.checkInAt;
      if (!checkInAt || record.checkOutAt || record.breaks.some((item) => !item.endedAt)) { skipped += 1; continue; }
      const timeZone = zones.get(record.organizationId) ?? 'UTC';
      const proposal = proposeStalePunchClosure({ checkInAt, attendanceDate: record.date.toISOString().slice(0, 10), shift: record.shift, timeZone, now });
      const estimatedCheckOutAt = proposal.autoCloseAt;
      if (!estimatedCheckOutAt) { skipped += 1; continue; }
      let actualWorkMinutes: number;
      try { actualWorkMinutes = this.productiveMinutes(checkInAt, estimatedCheckOutAt, record.breaks); }
      catch { skipped += 1; continue; }
      const reason = `System-estimated auto-closure at scheduled shift end; employee departure was not verified. Threshold: 16 hours. Timezone: ${timeZone}.`;
      const appendedNotes = [record.notes?.trim(), reason].filter(Boolean).join('\n');
      const didClose = await this.prisma.$transaction(async (tx) => {
        const changed = await tx.attendanceRecord.updateMany({ where: { id: record.id, organizationId: record.organizationId, checkInAt, checkOutAt: null, correctionReason: null, notes: record.notes }, data: { checkOutAt: estimatedCheckOutAt, actualWorkMinutes, correctionReason: reason, correctedById: null, notes: appendedNotes } });
        if (changed.count !== 1) return false;
        await tx.auditLog.create({ data: { organizationId: record.organizationId, userId: null, action: 'attendance.system.stale_punch_auto_close', entityType: 'AttendanceRecord', entityId: record.id,
          oldValues: { checkInAt: checkInAt.toISOString(), checkOutAt: null, status: record.status, source: record.source, correctionReason: null, notes: record.notes },
          newValues: { checkInAt: checkInAt.toISOString(), estimatedCheckOutAt: estimatedCheckOutAt.toISOString(), verifiedEmployeeDeparture: false, actualWorkMinutes, status: record.status, source: record.source, correctionReason: reason, systemActor: 'attendance-stale-punch-closure' } } });
        return true;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      if (didClose) closed += 1; else skipped += 1;
    }
    return { examined: candidates.length, closed, skipped };
  }

  async myStatus(user: JwtPayload) {
    const { orgId, employee } = await this.resolveEmployee(user);
    const timeZone = await this.organizationTimeZone(orgId);
    const now = new Date();
    const date = this.toDateOnly(now, timeZone);
    let [record, shift, policy] = await Promise.all([
      this.prisma.attendanceRecord.findUnique({ where: { organizationId_employeeProfileId_date: { organizationId: orgId, employeeProfileId: employee.id, date: new Date(`${date}T00:00:00Z`) } }, include: { breaks: { orderBy: { startedAt: 'asc' } }, shift: true } }),
      this.activeShift(orgId, employee.id, date),
      this.getAttendancePolicy(orgId),
    ]);
    if (!record) {
      record = await this.prisma.attendanceRecord.findFirst({
        where: { organizationId: orgId, employeeProfileId: employee.id, checkInAt: { not: null }, checkOutAt: null, source: { not: AttendanceSource.IMPORT }, shift: { is: { crossesMidnight: true } } },
        include: { breaks: { orderBy: { startedAt: 'asc' } }, shift: true },
        orderBy: { date: 'desc' },
      });
    }
    if (record?.breaks) {
      const active = record.breaks.find((item) => !item.endedAt);
      if (active) {
        const completedBeforeActive = record.breaks.filter((item) => item.endedAt && item.startedAt < active.startedAt)
          .reduce((sum, item) => sum + (item.endedAt!.getTime() - item.startedAt.getTime()) / 60_000, 0);
        const allowedMinutes = Math.min(policy.maxShortBreakMinutes, Math.max(0, policy.totalShortBreakMinutes - completedBeforeActive));
        if (allowedMinutes > 0 && now.getTime() >= active.startedAt.getTime() + allowedMinutes * 60_000) {
          const endedAt = new Date(active.startedAt.getTime() + allowedMinutes * 60_000);
          const endedCount = await this.prisma.$transaction(async (tx) => {
            const ended = await tx.attendanceBreak.updateMany({
              where: { id: active.id, organizationId: orgId, endedAt: null },
              data: { endedAt, durationMinutes: allowedMinutes },
            });
            if (ended.count === 1) await tx.auditLog.create({
              data: { organizationId: orgId, userId: user.sub, action: 'attendance.break.end', entityType: 'AttendanceBreak', entityId: active.id, oldValues: { startedAt: active.startedAt.toISOString() }, newValues: { endedAt: endedAt.toISOString(), durationMinutes: allowedMinutes, automatic: true } },
            });
            return ended.count;
          });
          if (endedCount === 1) {
            active.endedAt = endedAt;
            active.durationMinutes = allowedMinutes;
          } else {
            record = await this.prisma.attendanceRecord.findUnique({
              where: { organizationId_employeeProfileId_date: { organizationId: orgId, employeeProfileId: employee.id, date: record.date } },
              include: { breaks: { orderBy: { startedAt: 'asc' } }, shift: true },
            });
          }
        }
      }
    }
    shift = record?.shift ?? shift;
    const activeBreak = record?.breaks.find((item) => !item.endedAt) ?? null;
    const completedBreakMinutes = record?.breaks.filter((item) => item.endedAt).reduce((sum, item) => sum + (item.durationMinutes ?? Math.ceil((item.endedAt!.getTime() - item.startedAt.getTime()) / 60000)), 0) ?? 0;
    const availableBreakMinutes = Math.max(0, policy.totalShortBreakMinutes - completedBreakMinutes);
    const currentBreakAllowance = Math.min(policy.maxShortBreakMinutes, availableBreakMinutes);
    let status = 'NOT_PUNCHED_IN';
    if (activeBreak) status = 'ON_BREAK';
    else if (record?.checkOutAt) status = 'PUNCHED_OUT';
    else if (record?.checkInAt) status = record.status === AttendanceStatus.LATE || (record.status === AttendanceStatus.HALF_DAY && record.lateMinutes > 0) ? 'YOU_ARE_LATE' : 'ON_DUTY';
    const elapsedBreakSeconds = activeBreak ? Math.max(0, Math.floor((now.getTime() - activeBreak.startedAt.getTime()) / 1000)) : 0;
    const nextBreakMinutes = Math.min(policy.maxShortBreakMinutes, availableBreakMinutes);
    let elapsedSeconds = 0; let productiveSeconds = 0; let invalidRecord = false;
    if (record?.checkInAt) {
      try {
        const end = record.checkOutAt ?? now;
        const intervals = (record.breaks ?? []).map((item) => ({ startedAt: item.startedAt, endedAt: item.endedAt ?? now }));
        productiveSeconds = this.productiveMinutes(record.checkInAt, end, intervals) * 60;
        elapsedSeconds = Math.floor((end.getTime() - record.checkInAt.getTime()) / 1000);
      } catch { invalidRecord = true; status = 'NEEDS_CORRECTION'; }
    }
    return {
      date, timeZone, status, record, shift, calculatedAt: now.toISOString(), elapsedSeconds, productiveSeconds, invalidRecord,
      breakPolicy: { permittedShortBreaks: policy.permittedShortBreaks, maxShortBreakMinutes: policy.maxShortBreakMinutes, totalShortBreakMinutes: policy.totalShortBreakMinutes, remainingTodayMinutes: availableBreakMinutes },
      lunch: { startTime: policy.lunchStartTime, endTime: policy.lunchEndTime, durationMinutes: policy.lunchDurationMinutes, flexible: policy.lunchFlexible },
      activeBreak: activeBreak ? {
        id: activeBreak.id,
        startedAt: activeBreak.startedAt,
        elapsedSeconds: elapsedBreakSeconds,
        elapsedMinutes: Math.floor(elapsedBreakSeconds / 60),
        remainingSeconds: Math.max(0, currentBreakAllowance * 60 - elapsedBreakSeconds),
        remainingMinutes: Math.max(0, currentBreakAllowance - Math.floor(elapsedBreakSeconds / 60)),
        allowedMinutes: currentBreakAllowance,
        exceeded: elapsedBreakSeconds > currentBreakAllowance * 60,
      } : null,
      nextBreakMinutes,
      completedBreaks: record?.breaks.filter((item) => item.endedAt).length ?? 0,
    };
  }

  async startBreak(user: JwtPayload) {
    if (user.role === 'org_admin') throw new ForbiddenException('Organization administrators cannot start personal attendance breaks');
    const { orgId, employee } = await this.resolveEmployee(user);
    const date = this.toDateOnly(new Date(), await this.organizationTimeZone(orgId));
    const policy = await this.getAttendancePolicy(orgId);
    let record = await this.prisma.attendanceRecord.findUnique({ where: { organizationId_employeeProfileId_date: { organizationId: orgId, employeeProfileId: employee.id, date: new Date(`${date}T00:00:00Z`) } }, include: { breaks: true } });
    if (!record) record = await this.prisma.attendanceRecord.findFirst({
      where: { organizationId: orgId, employeeProfileId: employee.id, checkInAt: { not: null }, checkOutAt: null, source: { not: AttendanceSource.IMPORT }, shift: { is: { crossesMidnight: true } } },
      include: { breaks: true },
      orderBy: { date: 'desc' },
    });
    if (!record?.checkInAt || record.checkOutAt) throw new BadRequestException('Punch in before starting a break.');
    if (record.breaks.some((item) => !item.endedAt)) throw new BadRequestException('A break is already in progress.');
    if (record.breaks.length >= policy.permittedShortBreaks) throw new BadRequestException('Your permitted number of short breaks has been used.');
    const actualTotal = record.breaks.reduce((sum, item) => sum + (item.durationMinutes ?? (item.endedAt ? Math.ceil((item.endedAt.getTime() - item.startedAt.getTime()) / 60000) : 0)), 0);
    if (actualTotal >= policy.totalShortBreakMinutes) throw new BadRequestException('Your permitted total short-break duration has been used.');
    try { return await this.prisma.$transaction(async (tx) => {
      const started = await tx.attendanceBreak.create({ data: { organizationId: orgId, attendanceRecordId: record.id, employeeProfileId: employee.id } });
      await tx.auditLog.create({ data: { organizationId: orgId, userId: user.sub, action: 'attendance.break.start', entityType: 'AttendanceBreak', entityId: started.id, newValues: { attendanceRecordId: record.id } } });
      return { ...started, allowedMinutes: Math.min(policy.maxShortBreakMinutes, policy.totalShortBreakMinutes - actualTotal) };
    }); } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('A break is already in progress.');
      throw error;
    }
  }

  async resumeWork(user: JwtPayload) {
    const { orgId, employee } = await this.resolveEmployee(user);
    const active = await this.prisma.attendanceBreak.findFirst({ where: { organizationId: orgId, employeeProfileId: employee.id, endedAt: null }, orderBy: { startedAt: 'desc' } });
    if (!active) throw new BadRequestException('There is no active break to end.');
    const policy = await this.getAttendancePolicy(orgId);
    const record = await this.prisma.attendanceRecord.findFirst({
      where: { id: active.attendanceRecordId, organizationId: orgId },
      include: { breaks: true },
    });
    const completedBeforeActive = record?.breaks.filter((item) => item.endedAt && item.startedAt < active.startedAt)
      .reduce((sum, item) => sum + (item.endedAt!.getTime() - item.startedAt.getTime()) / 60_000, 0) ?? 0;
    const allowedMinutes = Math.min(policy.maxShortBreakMinutes, Math.max(0, policy.totalShortBreakMinutes - completedBeforeActive));
    const now = new Date();
    const deadline = new Date(active.startedAt.getTime() + allowedMinutes * 60_000);
    const endedAt = allowedMinutes > 0 && now >= deadline ? deadline : now;
    const durationMinutes = Math.max(0, Math.ceil((endedAt.getTime() - active.startedAt.getTime()) / 60000));
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.attendanceBreak.updateMany({ where: { id: active.id, organizationId: orgId, endedAt: null }, data: { endedAt, durationMinutes } });
      if (result.count !== 1) throw new BadRequestException('The break has already been ended.');
      await tx.auditLog.create({ data: { organizationId: orgId, userId: user.sub, action: 'attendance.break.end', entityType: 'AttendanceBreak', entityId: active.id, oldValues: { startedAt: active.startedAt.toISOString() }, newValues: { endedAt: endedAt.toISOString(), durationMinutes } } });
      return { id: active.id, startedAt: active.startedAt, endedAt, durationMinutes, exceeded: durationMinutes > policy.maxShortBreakMinutes };
    });
  }

  async requirements(user: JwtPayload) {
    const orgId = this.getOrgId(user);
    const subscription = await this.prisma.tenantSubscription.findUnique({ where: { organizationId: orgId }, include: { plan: true } });
    if (!subscription) throw new ForbiddenException('An active organization subscription is required for attendance.');
    const snapshot = subscription.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements)
      ? subscription.entitlements as Record<string, unknown>
      : (subscription.plan.entitlements ?? {}) as Record<string, unknown>;
    const attendanceLocationRequired = typeof snapshot.attendanceLocationRequired === 'boolean'
      ? snapshot.attendanceLocationRequired
      : subscription.plan.key === 'enterprise';
    const attendancePolicy = await this.getAttendancePolicy(orgId);
    const geofenceRequired = attendanceLocationRequired || attendancePolicy.geofenceRequired;
    const officeLocations = attendancePolicy.geofenceRequired ? await this.prisma.branch.findMany({
      where: { organizationId: orgId, deletedAt: null, isActive: true, latitude: { not: null }, longitude: { not: null }, allowedRadiusMeters: { not: null } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, latitude: true, longitude: true, allowedRadiusMeters: true },
    }) : [];
    return {
      requireImage: true,
      requireLocation: geofenceRequired,
      planKey: subscription.plan.key,
      maxGpsAccuracyMeters: attendancePolicy.maxGpsAccuracyMeters,
      geofenceRequired: attendancePolicy.geofenceRequired,
      allowImageUploadFallback: attendancePolicy.allowImageUploadFallback,
      allowAdminQuickPunchWithReason: attendancePolicy.allowAdminQuickPunchWithReason,
      allowWfh: attendancePolicy.allowWfh,
      allowRemote: attendancePolicy.allowRemote,
      officeLocations: officeLocations.flatMap((office) => office.latitude === null || office.longitude === null || office.allowedRadiusMeters === null ? [] : [{ ...office, latitude: office.latitude, longitude: office.longitude, allowedRadiusMeters: office.allowedRadiusMeters }]),
    };
  }

  private async validateOfficeGeofence(organizationId: string, employeeBranchId: string | null | undefined, latitude: number, longitude: number, accuracy: number) {
    const offices = await this.prisma.branch.findMany({
      where: {
        organizationId,
        deletedAt: null,
        isActive: true,
        ...(employeeBranchId ? { id: employeeBranchId } : {}),
        latitude: { not: null },
        longitude: { not: null },
        allowedRadiusMeters: { not: null },
      },
      select: { id: true, name: true, latitude: true, longitude: true, allowedRadiusMeters: true },
    });
    const validOffices: OfficeGeofence[] = offices.flatMap((office) => office.latitude === null || office.longitude === null || office.allowedRadiusMeters === null
      ? []
      : [{ id: office.id, name: office.name, latitude: office.latitude, longitude: office.longitude, allowedRadiusMeters: office.allowedRadiusMeters }]);
    if (!validOffices.length) throw new BadRequestException('Attendance geofencing is required, but no active office geofence is configured for this employee. Contact your administrator.');
    const match = findContainingGeofence({ latitude, longitude, accuracy }, validOffices);
    if (!match) throw new ForbiddenException('Your verified location is outside the allowed office attendance radius. Move inside the configured office area and retry.');
  }

  private validateEvidence(dto: CheckInDto | CheckOutDto, image: UploadedFile | undefined, requireLocation: boolean, maxGpsAccuracyMeters: number) {
    if (!image) throw new BadRequestException('Attendance photo is required. Allow camera access and capture a photo before submitting.');
    const values = [dto.latitude, dto.longitude, dto.accuracy];
    const provided = values.some((value) => value !== undefined) || dto.locationCapturedAt !== undefined;
    if (!requireLocation && provided) throw new ForbiddenException('GPS attendance is available with Enterprise. Location evidence is not accepted on this plan.');
    if (requireLocation && (dto.latitude === undefined || dto.longitude === undefined || dto.accuracy === undefined || !dto.locationCapturedAt))
      throw new BadRequestException('This plan requires a current location. Enable location access and capture your location before submitting.');
    if (provided && (dto.latitude === undefined || dto.longitude === undefined || dto.accuracy === undefined || !dto.locationCapturedAt))
      throw new BadRequestException('Location evidence must include valid coordinates, accuracy, and capture time.');
    if (dto.latitude !== undefined && (!Number.isFinite(dto.latitude) || dto.latitude < -90 || dto.latitude > 90) ||
        dto.longitude !== undefined && (!Number.isFinite(dto.longitude) || dto.longitude < -180 || dto.longitude > 180) ||
        dto.accuracy !== undefined && (!Number.isFinite(dto.accuracy) || dto.accuracy < 0))
      throw new BadRequestException('Attendance location could not be verified. Check device location permissions and try again.');
    if (requireLocation && dto.accuracy !== undefined && dto.accuracy > maxGpsAccuracyMeters)
      throw new BadRequestException(`Location accuracy (${dto.accuracy} m) exceeds your organization's ${maxGpsAccuracyMeters} m attendance limit. Please try again in an area with a better GPS signal.`);
    const locationAt = dto.locationCapturedAt ? new Date(dto.locationCapturedAt) : undefined;
    if (locationAt && (!Number.isFinite(locationAt.getTime()) || Math.abs(Date.now() - locationAt.getTime()) > 5 * 60 * 1000))
      throw new BadRequestException('Location capture must be current; please capture again.');
  }

  private async resolveEmployee(user: JwtPayload, employeeId?: string, delegatedPermission?: string) {
    const orgId = this.getOrgId(user);
    const employee = await this.prisma.employeeProfile.findFirst({
      where: employeeId
        ? { id: employeeId, organizationId: orgId, deletedAt: null }
        : { userId: user.sub, organizationId: orgId, deletedAt: null },
      include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } },
    });
    if (!employee) throw new NotFoundException(employeeId ? 'Employee not found' : 'Employee profile not found');
    if (
      employee.userId !== user.sub &&
      (!delegatedPermission || !user.permissions?.includes(delegatedPermission))
    ) {
      throw new ForbiddenException('You cannot access attendance for this employee');
    }
    return { orgId, employee };
  }

  private toDateOnly(value: Date, timeZone: string): string {
    return organizationLocalDate(value, timeZone);
  }

  private zonedWallToUtc(date: string, time: string, timeZone: string): Date {
    return organizationWallTimeToUtc(date, time, timeZone);
  }

  private parseTime(value: string): { hour: number; minute: number } {
    const [hour, minute] = value.split(':').map((part) => Number(part));
    return { hour: hour ?? 0, minute: minute ?? 0 };
  }

  private async activeShift(orgId: string, employeeId: string, date: string): Promise<{ id: string; startTime: string; endTime: string; crossesMidnight: boolean; gracePeriodMinutes: number } | null> {
    const employee = await this.prisma.employeeProfile.findFirst({
      where: { id: employeeId, organizationId: orgId, deletedAt: null },
      select: { departmentId: true },
    });
    const effectiveDate = new Date(`${date}T00:00:00Z`);
    const assignmentCriteria: Prisma.EmployeeShiftAssignmentWhereInput = {
      organizationId: orgId,
      effectiveFrom: { lte: effectiveDate },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: effectiveDate } }],
    };
    const employeeAssignment = await this.prisma.employeeShiftAssignment.findFirst({
      where: { ...assignmentCriteria, employeeProfileId: employeeId, departmentId: null },
      include: { shift: true },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (employeeAssignment?.shift?.isActive) return employeeAssignment.shift;
    if (!employee?.departmentId) return null;
    const departmentAssignment = await this.prisma.employeeShiftAssignment.findFirst({
      where: { ...assignmentCriteria, departmentId: employee.departmentId, employeeProfileId: null },
      include: { shift: true },
      orderBy: { effectiveFrom: 'desc' },
    });
    return departmentAssignment?.shift?.isActive ? departmentAssignment.shift : null;
  }

  private calculateLateMinutes(checkInAt: Date, shift: { startTime: string; gracePeriodMinutes: number } | null, timeZone: string, date: string): number {
    if (!shift) return 0;
    const grace = shift.gracePeriodMinutes || 0;
    const shiftStart = this.zonedWallToUtc(date, shift.startTime, timeZone);
    const allowed = new Date(shiftStart.getTime() + grace * 60 * 1000);
    const diff = checkInAt.getTime() - allowed.getTime();
    return diff > 0 ? Math.round(diff / 60000) : 0;
  }

  private async organizationTimeZone(organizationId: string): Promise<string> {
    const organization = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } });
    const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings)
      ? organization.settings as Record<string, unknown> : {};
    const candidate = typeof settings.timezone === 'string' ? settings.timezone : 'UTC';
    try { new Intl.DateTimeFormat('en-US', { timeZone: candidate }); return candidate; } catch { return 'UTC'; }
  }

  async adminRoster(user: JwtPayload, query: AdminAttendanceRosterDto) {
    const organizationId = this.getOrgId(user);
    const timeZone = await this.organizationTimeZone(organizationId);
    if (query.date) {
      const parsedDate = new Date(`${query.date}T00:00:00.000Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(query.date) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== query.date) throw new BadRequestException('Attendance date must be a valid YYYY-MM-DD calendar date');
    }
    const organizationDate = this.toDateOnly(new Date(), timeZone);
    const date = query.date ?? organizationDate;
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 100, 100);
    const search = query.search?.trim();
    const where: Prisma.EmployeeProfileWhereInput = {
      organizationId, deletedAt: null, employmentStatus: 'ACTIVE',
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      ...(search ? { OR: [
        { employeeId: { contains: search, mode: 'insensitive' } },
        { user: { firstName: { contains: search, mode: 'insensitive' } } },
        { user: { lastName: { contains: search, mode: 'insensitive' } } },
        { user: { email: { contains: search, mode: 'insensitive' } } },
      ] } : {}),
    };
    const [employees, total] = await Promise.all([
      this.prisma.employeeProfile.findMany({ where, orderBy: [{ user: { firstName: 'asc' } }, { employeeId: 'asc' }], skip: (page - 1) * pageSize, take: pageSize, select: { id: true, employeeId: true, departmentId: true, user: { select: { firstName: true, lastName: true, email: true } }, department: { select: { id: true, name: true } } } }),
      this.prisma.employeeProfile.count({ where }),
    ]);
    const previousDate = new Date(`${date}T00:00:00.000Z`);
    previousDate.setUTCDate(previousDate.getUTCDate() - 1);
    const previousDateKey = previousDate.toISOString().slice(0, 10);
    const records = employees.length ? await this.prisma.attendanceRecord.findMany({ where: { organizationId, employeeProfileId: { in: employees.map((employee) => employee.id) }, OR: [
      { date: new Date(`${date}T00:00:00.000Z`) },
      ...(date === organizationDate ? [{ date: previousDate, checkInAt: { not: null }, checkOutAt: null } as Prisma.AttendanceRecordWhereInput] : []),
    ] }, include: { shift: { select: { endTime: true, crossesMidnight: true } } }, orderBy: { date: 'desc' } }) : [];
    const now = new Date();
    const dailyClassifications = employees.length && this.attendanceSummary
      ? (await this.attendanceSummary.summarizeRange(organizationId, date, date, { employeeProfileIds: employees.map((employee) => employee.id) }))[0]?.classifications ?? []
      : [];
    const classificationByEmployee = new Map(dailyClassifications.map((item) => [item.employeeProfileId, item]));
    return { date, organizationDate, timeZone, data: employees.map((employee) => {
      const sameDate = records.find((record) => record.employeeProfileId === employee.id && record.date.toISOString().slice(0, 10) === date);
      const overnight = date === organizationDate ? records.find((record) => {
        if (record.employeeProfileId !== employee.id || record.date.toISOString().slice(0, 10) !== previousDateKey || !record.checkInAt || record.checkOutAt || !record.shift?.crossesMidnight) return false;
        try { return now <= this.zonedWallToUtc(date, record.shift.endTime, timeZone); } catch { return false; }
      }) : undefined;
      return { ...employee, attendance: sameDate ?? overnight ?? null, dailyClassification: classificationByEmployee.get(employee.id) ?? null };
    }), page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
  }

  async adminPunch(user: JwtPayload, employeeId: string, action: 'PUNCH_IN' | 'PUNCH_OUT', reason: string) {
    const organizationId = this.getOrgId(user);
    const policy = await this.getAttendancePolicy(organizationId);
    const normalizedReason = reason?.trim();
    if (!policy.allowAdminQuickPunchWithReason) throw new ForbiddenException('Administrative quick punch is disabled by organization attendance policy. Use Manage attendance with verified source evidence.');
    if (!normalizedReason || normalizedReason.length < 3) throw new BadRequestException('An administrative punch exception reason of at least 3 characters is required.');
    const employee = await this.prisma.employeeProfile.findFirst({
      where: { id: employeeId, organizationId, deletedAt: null, employmentStatus: 'ACTIVE' },
      include: { user: { select: { id: true, firstName: true, lastName: true } }, department: { select: { id: true, name: true } } },
    });
    if (!employee) throw new NotFoundException('Active employee not found in this organization');
    const timeZone = await this.organizationTimeZone(organizationId);
    const date = this.toDateOnly(new Date(), timeZone);
    const now = new Date();

    if (action === 'PUNCH_IN') {
      const existing = await this.prisma.attendanceRecord.findUnique({ where: { organizationId_employeeProfileId_date: { organizationId, employeeProfileId: employee.id, date: new Date(`${date}T00:00:00.000Z`) } } });
      if (existing?.checkInAt) return existing;
      if (existing) throw new ConflictException('Attendance already exists for this employee today.');
      const openRecord = await this.prisma.attendanceRecord.findFirst({ where: { organizationId, employeeProfileId: employee.id, checkInAt: { not: null }, checkOutAt: null, source: { not: AttendanceSource.IMPORT } }, include: { employeeProfile: { include: { user: { select: { firstName: true, lastName: true, email: true } }, department: { select: { id: true, name: true } } } }, shift: true } });
      if (openRecord) throw new ConflictException('An earlier attendance session is still open. Complete its clock-out before starting another workday. One attendance session per employee and work date is supported.');
      const shift = await this.activeShift(organizationId, employee.id, date);
      const effectiveShift = shift ? { ...shift, startTime: policy.officialStartTime ?? shift.startTime, gracePeriodMinutes: policy.gracePeriodMinutes ?? shift.gracePeriodMinutes } : null;
      const lateMinutes = this.calculateLateMinutes(now, effectiveShift, timeZone, date);
      const status = policy.halfDayAfterLateMinutes !== null && lateMinutes >= policy.halfDayAfterLateMinutes
        ? AttendanceStatus.HALF_DAY : lateMinutes > policy.lateMarkAfterMinutes ? AttendanceStatus.LATE : AttendanceStatus.PRESENT;
      try {
        return await this.prisma.$transaction(async (tx) => {
          await this.lockEmployeeAttendance(tx, organizationId, employee.id);
          const current = await tx.attendanceRecord.findUnique({ where: { organizationId_employeeProfileId_date: { organizationId, employeeProfileId: employee.id, date: new Date(`${date}T00:00:00.000Z`) } } });
          if (current?.checkInAt) return current;
          if (current) throw new ConflictException('Attendance already exists for this employee today.');
          const currentOpen = await tx.attendanceRecord.findFirst({ where: { organizationId, employeeProfileId: employee.id, checkInAt: { not: null }, checkOutAt: null, source: { not: AttendanceSource.IMPORT } }, select: { id: true } });
          if (currentOpen) throw new ConflictException('An earlier attendance session is still open. Complete its clock-out before starting another workday.');
          const record = await tx.attendanceRecord.create({ data: { organizationId, employeeProfileId: employee.id, shiftId: shift?.id, date: new Date(`${date}T00:00:00.000Z`), checkInAt: now, source: AttendanceSource.MANUAL, status, lateMinutes }, include: { employeeProfile: { include: { user: { select: { firstName: true, lastName: true, email: true } }, department: { select: { id: true, name: true } } } }, shift: true } });
          await tx.auditLog.create({ data: { organizationId, userId: user.sub, action: 'attendance.admin.punch_in', entityType: 'AttendanceRecord', entityId: record.id, newValues: { employeeProfileId: employee.id, employeeId: employee.employeeId, actedBy: user.sub, action, timestamp: now.toISOString(), date, source: 'MANUAL', reason: normalizedReason } } });
          return record;
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const duplicate = await this.prisma.attendanceRecord.findUnique({ where: { organizationId_employeeProfileId_date: { organizationId, employeeProfileId: employee.id, date: new Date(`${date}T00:00:00.000Z`) } } });
          if (duplicate?.checkInAt) return duplicate;
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException('Attendance was recorded concurrently. Refresh the employee status.');
        throw error;
      }
    }

    const openRecord = await this.prisma.attendanceRecord.findFirst({ where: { organizationId, employeeProfileId: employee.id, checkInAt: { not: null }, checkOutAt: null, source: { not: AttendanceSource.IMPORT } }, orderBy: { date: 'desc' } });
    if (!openRecord?.checkInAt) throw new BadRequestException('Punch in is required before punch out.');
    const recordDate = openRecord.date.toISOString().slice(0, 10);
    const shift = openRecord.shiftId
      ? await this.prisma.shift.findFirst({ where: { id: openRecord.shiftId, organizationId } })
      : await this.activeShift(organizationId, employee.id, recordDate);
    if (recordDate !== date) {
      const previousDate = new Date(`${date}T00:00:00.000Z`);
      previousDate.setUTCDate(previousDate.getUTCDate() - 1);
      let validOvernightSession = false;
      if (recordDate === previousDate.toISOString().slice(0, 10) && shift?.crossesMidnight) {
        try { validOvernightSession = now <= this.zonedWallToUtc(date, shift.endTime, timeZone); } catch { validOvernightSession = false; }
      }
      if (!validOvernightSession) throw new ConflictException('This punch belongs to an earlier attendance date. Use Manage attendance to review it with verified evidence.');
    }
    const checkInAt = openRecord.checkInAt;
    if (now <= checkInAt) throw new BadRequestException('Punch out must be after punch in.');
    if (await this.prisma.attendanceBreak.findFirst({ where: { organizationId, attendanceRecordId: openRecord.id, endedAt: null }, select: { id: true } })) throw new BadRequestException('Employee has an active break; resume work before punching out.');
    const breaks = await this.prisma.attendanceBreak.findMany({ where: { organizationId, attendanceRecordId: openRecord.id, endedAt: { not: null } }, select: { startedAt: true, endedAt: true, durationMinutes: true } });
    const actualWorkMinutes = this.productiveMinutes(checkInAt, now, breaks.map((item) => ({ startedAt: item.startedAt, endedAt: item.endedAt })));
    let status = openRecord.status;
    if (policy.fullDayWorkMinutes !== null && actualWorkMinutes < policy.fullDayWorkMinutes) status = AttendanceStatus.HALF_DAY;
    if (shift) {
      const recordDate = openRecord.date.toISOString().slice(0, 10);
      const shiftEnd = this.zonedWallToUtc(recordDate, shift.endTime, timeZone);
      const expectedEnd = shift.crossesMidnight && now < shiftEnd ? new Date(shiftEnd.getTime() + 86400000) : shiftEnd;
      if (now < expectedEnd && status !== AttendanceStatus.LATE) status = AttendanceStatus.EARLY_LEAVE;
    }
    let updated;
    try {
    updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.attendanceRecord.updateMany({ where: { id: openRecord.id, organizationId, checkOutAt: null }, data: { checkOutAt: now, actualWorkMinutes, status } });
      if (changed.count !== 1) throw new ConflictException('Attendance was updated concurrently. Refresh the employee status.');
      const record = await tx.attendanceRecord.findFirst({ where: { id: openRecord.id, organizationId }, include: { employeeProfile: { include: { user: { select: { firstName: true, lastName: true, email: true } }, department: { select: { id: true, name: true } } } }, shift: true } });
      if (!record) throw new NotFoundException('Attendance record not found');
      await tx.auditLog.create({ data: { organizationId, userId: user.sub, action: 'attendance.admin.punch_out', entityType: 'AttendanceRecord', entityId: record.id, oldValues: { checkInAt: checkInAt.toISOString() }, newValues: { employeeProfileId: employee.id, employeeId: employee.employeeId, actedBy: user.sub, action, timestamp: now.toISOString(), checkOutAt: now.toISOString(), actualWorkMinutes, status, reason: normalizedReason } } });
      return record;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (this.isConcurrentAttendanceWrite(error)) throw new ConflictException('Attendance was updated concurrently. Refresh the employee status.');
      throw error;
    }
    return updated;
  }

  async bulkAdminPunch(user: JwtPayload, dto: BulkAdminAttendanceDto, action: 'PUNCH_IN' | 'PUNCH_OUT') {
    const organizationId = this.getOrgId(user);
    const employeeIds = [...new Set(dto.employeeIds)];
    const allowed = await this.prisma.employeeProfile.findMany({ where: { organizationId, id: { in: employeeIds }, deletedAt: null, employmentStatus: 'ACTIVE', ...(dto.departmentId ? { departmentId: dto.departmentId } : {}) }, select: { id: true, employeeId: true } });
    const allowedIds = new Set(allowed.map((employee) => employee.id));
    const results: Array<{ employeeId: string; id?: string; status: 'UPDATED' | 'SKIPPED' | 'FAILED'; reason?: string }> = [];
    for (const employeeId of employeeIds) {
      if (!allowedIds.has(employeeId)) { results.push({ employeeId, status: 'FAILED', reason: 'Employee is not active in the selected organization and department.' }); continue; }
      try {
        const record = await this.adminPunch(user, employeeId, action, dto.reason);
        results.push({ employeeId, id: record.id, status: 'UPDATED' });
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'Attendance update failed.';
        const skipped = error instanceof ConflictException || reason.includes('Punch in is required') || reason.includes('active break');
        results.push({ employeeId, status: skipped ? 'SKIPPED' : 'FAILED', reason });
      }
    }
    return { action, departmentId: dto.departmentId ?? null, selected: employeeIds.length, updated: results.filter((item) => item.status === 'UPDATED').length, skipped: results.filter((item) => item.status === 'SKIPPED').length, failed: results.filter((item) => item.status === 'FAILED').length, results };
  }

  async checkIn(user: JwtPayload, dto: CheckInDto, image?: UploadedFile, device?: string) {
    const { orgId, employee } = await this.resolveEmployee(user, dto.employeeId, 'attendance.manage');
    const policy = await this.requirements(user);
    const policyValues = await this.getAttendancePolicy(orgId);
    const workLocation = dto.workLocation ?? AttendanceWorkLocation.OFFICE;
    if (workLocation === AttendanceWorkLocation.WFH && !policyValues.allowWfh) throw new ForbiddenException('Work-from-home attendance is not enabled by your organization.');
    if (workLocation === AttendanceWorkLocation.REMOTE && !policyValues.allowRemote) throw new ForbiddenException('Remote attendance is not enabled by your organization.');
    this.validateEvidence(dto, image, policy.requireLocation, policy.maxGpsAccuracyMeters);
    if (policyValues.geofenceRequired && workLocation === AttendanceWorkLocation.OFFICE) await this.validateOfficeGeofence(orgId, employee.branchId, dto.latitude!, dto.longitude!, dto.accuracy!);
    const timeZone = await this.organizationTimeZone(orgId);
    const date = dto.date || this.toDateOnly(new Date(), timeZone);
    const existing = await this.prisma.attendanceRecord.findUnique({
      where: { organizationId_employeeProfileId_date: { organizationId: orgId, employeeProfileId: employee.id, date: new Date(`${date}T00:00:00Z`) } },
    });
    if (existing?.checkInAt) return existing;
    if (existing) throw new BadRequestException('Attendance already recorded for this date');
    const openRecord = await this.prisma.attendanceRecord.findFirst({
      where: { organizationId: orgId, employeeProfileId: employee.id, checkInAt: { not: null }, checkOutAt: null, source: { not: AttendanceSource.IMPORT } },
      include: { employeeProfile: { include: { user: { select: { firstName: true, lastName: true, email: true } } } }, shift: true, breaks: true },
    });
    if (openRecord) throw new ConflictException('An earlier attendance session is still open. Complete its clock-out before starting another workday. One attendance session per employee and work date is supported.');

    const shift = await this.activeShift(orgId, employee.id, date);
    const checkInAt = new Date();
    const effectiveShift = shift ? { ...shift, startTime: policyValues.officialStartTime ?? shift.startTime, gracePeriodMinutes: policyValues.gracePeriodMinutes ?? shift.gracePeriodMinutes } : null;
    const lateMinutes = this.calculateLateMinutes(checkInAt, effectiveShift, timeZone, date);
    const status = policyValues.halfDayAfterLateMinutes !== null && lateMinutes >= policyValues.halfDayAfterLateMinutes
      ? AttendanceStatus.HALF_DAY
      : lateMinutes > policyValues.lateMarkAfterMinutes ? AttendanceStatus.LATE : AttendanceStatus.PRESENT;

    const imageRef = image ? await this.evidence.save(image, orgId, employee.id) : undefined;
    try {
    let createdNew = false;
    const created = await this.prisma.$transaction(async (tx) => {
    await this.lockEmployeeAttendance(tx, orgId, employee.id);
    const current = await tx.attendanceRecord.findUnique({
      where: { organizationId_employeeProfileId_date: { organizationId: orgId, employeeProfileId: employee.id, date: new Date(`${date}T00:00:00Z`) } },
    });
    if (current?.checkInAt) return current;
    if (current) throw new BadRequestException('Attendance already recorded for this date');
    const currentOpen = await tx.attendanceRecord.findFirst({
      where: { organizationId: orgId, employeeProfileId: employee.id, checkInAt: { not: null }, checkOutAt: null, source: { not: AttendanceSource.IMPORT } },
      select: { id: true },
    });
    if (currentOpen) throw new ConflictException('An earlier attendance session is still open. Complete its clock-out before starting another workday. One attendance session per employee and work date is supported.');
    const createdRecord = await tx.attendanceRecord.create({
      data: {
        organizationId: orgId,
        employeeProfileId: employee.id,
        shiftId: shift?.id,
        date: new Date(`${date}T00:00:00Z`),
        workLocation,
        checkInAt,
        checkInImageRef: imageRef,
        checkInLatitude: policy.requireLocation ? dto.latitude : undefined,
        checkInLongitude: policy.requireLocation ? dto.longitude : undefined,
        checkInAccuracy: policy.requireLocation ? dto.accuracy : undefined,
        checkInDevice: device?.slice(0, 500),
        status,
        lateMinutes,
        source: dto.source ?? AttendanceSource.SELF_SERVICE,
        notes: dto.notes,
      },
      include: {
        employeeProfile: { include: { user: { select: { firstName: true, lastName: true, email: true } } } },
        shift: { select: { id: true, name: true, startTime: true, endTime: true } },
      },
    });
    await tx.auditLog.create({ data: { userId: user.sub, organizationId: orgId, action: 'attendance.check_in', entityType: 'AttendanceRecord', entityId: createdRecord.id, newValues: { employeeProfileId: employee.id, workLocation, hasImage: !!imageRef, hasLocation: dto.latitude !== undefined && dto.longitude !== undefined } } });
    createdNew = true;
    return createdRecord;
    });
    if (!createdNew) {
      if (imageRef) await this.evidence.remove(imageRef);
      return created;
    }
    if (status === AttendanceStatus.LATE) {
      try {
      const recipients = await this.prisma.organizationMembership.findMany({ where: { organizationId: orgId, userId: { not: employee.userId }, isActive: true, accountAccessStatus: 'ACTIVE', role: { OR: [{ key: 'org_admin' }, { key: 'hr_manager', permissions: { some: { permission: { key: 'attendance.view' } } } }] } }, select: { userId: true } });
      await this.notifications.createForRecipients(recipients.map(({ userId }) => ({ organizationId: orgId, recipientUserId: userId, eventKey: `attendance:${created.id}:late`, eventType: 'ATTENDANCE_LATE', title: 'Late attendance alert', message: 'An employee checked in after their scheduled grace period.', relatedEntityType: 'AttendanceRecord', relatedEntityId: created.id })));
      } catch { /* The record is committed; notification delivery must not undo a punch. */ }
    }
    return created;
    } catch (error) {
      if (imageRef) await this.evidence.remove(imageRef);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const duplicate = await this.prisma.attendanceRecord.findUnique({ where: { organizationId_employeeProfileId_date: { organizationId: orgId, employeeProfileId: employee.id, date: new Date(`${date}T00:00:00Z`) } } });
        if (duplicate?.checkInAt) return duplicate;
        throw new ConflictException('Attendance already recorded for this date');
      }
      throw error;
    }
  }

  async checkOut(user: JwtPayload, dto: CheckOutDto, image?: UploadedFile, device?: string) {
    const { orgId, employee } = await this.resolveEmployee(user, dto.employeeId, 'attendance.manage');
    const policy = await this.requirements(user);
    const policyValues = await this.getAttendancePolicy(orgId);
    this.validateEvidence(dto, image, policy.requireLocation, policy.maxGpsAccuracyMeters);
    if (policyValues.geofenceRequired) await this.validateOfficeGeofence(orgId, employee.branchId, dto.latitude!, dto.longitude!, dto.accuracy!);
    const openRecord = await this.prisma.attendanceRecord.findFirst({
      where: { organizationId: orgId, employeeProfileId: employee.id, checkOutAt: null },
      orderBy: { date: 'desc' },
    });
    if (!openRecord || !openRecord.checkInAt) throw new NotFoundException('No open attendance record found');

    const checkOutAt = new Date();
    if (checkOutAt <= openRecord.checkInAt) throw new BadRequestException('Check-out must be after check-in');
    if (await this.prisma.attendanceBreak.findFirst({ where: { organizationId: orgId, attendanceRecordId: openRecord.id, endedAt: null }, select: { id: true } })) throw new BadRequestException('Resume work before punching out.');

    const timeZone = await this.organizationTimeZone(orgId);
    const shift = openRecord.shiftId
      ? await this.prisma.shift.findFirst({ where: { id: openRecord.shiftId, organizationId: orgId } })
      : await this.activeShift(orgId, employee.id, openRecord.date.toISOString().slice(0, 10));

    let status = openRecord.status;
    const completedBreaks = await this.prisma.attendanceBreak.findMany({
      where: { organizationId: orgId, attendanceRecordId: openRecord.id, endedAt: { not: null } },
      select: { startedAt: true, endedAt: true, durationMinutes: true },
    });
    const actualWorkMinutes = this.productiveMinutes(openRecord.checkInAt, checkOutAt, completedBreaks.map((item) => ({ startedAt: item.startedAt, endedAt: item.endedAt })));
    if (policyValues.fullDayWorkMinutes !== null && actualWorkMinutes < policyValues.fullDayWorkMinutes) status = AttendanceStatus.HALF_DAY;
    if (shift && openRecord.checkInAt) {
      const date = openRecord.date.toISOString().slice(0, 10);
      const shiftEnd = this.zonedWallToUtc(date, shift.endTime, timeZone);
      const actualEnd = shift.crossesMidnight && checkOutAt < shiftEnd ? new Date(shiftEnd.getTime() + 24 * 60 * 60 * 1000) : shiftEnd;
      if (checkOutAt < actualEnd && status !== AttendanceStatus.LATE) status = AttendanceStatus.EARLY_LEAVE;
    }

    const imageRef = image ? await this.evidence.save(image, orgId, employee.id) : undefined;
    try {
    const updated = await this.prisma.$transaction(async (tx) => {
    const updatedRecord = await tx.attendanceRecord.update({
      // Optimistic state guard prevents two simultaneous requests from closing the same punch.
      where: { id: openRecord.id, checkOutAt: null },
      data: { checkOutAt, actualWorkMinutes, status, notes: dto.notes ?? openRecord.notes, checkOutImageRef: imageRef, checkOutLatitude: policy.requireLocation ? dto.latitude : undefined, checkOutLongitude: policy.requireLocation ? dto.longitude : undefined, checkOutAccuracy: policy.requireLocation ? dto.accuracy : undefined, checkOutDevice: device?.slice(0, 500) },
      include: {
        employeeProfile: { include: { user: { select: { firstName: true, lastName: true, email: true } } } },
        shift: { select: { id: true, name: true, startTime: true, endTime: true } },
      },
    });
    await tx.auditLog.create({ data: { userId: user.sub, organizationId: orgId, action: 'attendance.check_out', entityType: 'AttendanceRecord', entityId: updatedRecord.id, newValues: { employeeProfileId: employee.id, hasImage: !!imageRef, hasLocation: dto.latitude !== undefined && dto.longitude !== undefined } } });
    return updatedRecord;
    });
    return updated;
    } catch (error) {
      if (imageRef) await this.evidence.remove(imageRef);
      if (this.isConcurrentAttendanceWrite(error)) throw new ConflictException('Attendance was updated concurrently. Refresh the employee status.');
      throw error;
    }
  }

  async readEvidence(user: JwtPayload, id: string, punch: 'check-in' | 'check-out') {
    const record = await this.findOne(user, id);
    const imageRef = punch === 'check-in' ? record.checkInImageRef : record.checkOutImageRef;
    if (!imageRef) throw new NotFoundException('Attendance evidence not found');
    return { data: await this.evidence.read(imageRef), contentType: imageRef.endsWith('.png') ? 'image/png' : imageRef.endsWith('.webp') ? 'image/webp' : 'image/jpeg' };
  }

  async findAll(user: JwtPayload, query: QueryAttendanceDto) {
    const orgId = this.getOrgId(user);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const skip = (page - 1) * pageSize;

    const where: Prisma.AttendanceRecordWhereInput = { organizationId: orgId };
    if (query.employeeId || !user.permissions?.includes('attendance.manage')) {
      const { employee } = await this.resolveEmployee(
        user,
        query.employeeId,
        'attendance.manage',
      );
      where.employeeProfileId = employee.id;
    }
    if (query.status) where.status = query.status;
    if (query.dateFrom || query.dateTo) {
      where.date = {};
      if (query.dateFrom) where.date.gte = new Date(`${query.dateFrom}T00:00:00Z`);
      if (query.dateTo) where.date.lte = new Date(`${query.dateTo}T00:00:00Z`);
    }

    if (query.departmentId || query.search) {
      where.employeeProfile = {};
      if (query.departmentId) where.employeeProfile.departmentId = query.departmentId;
      if (query.search) {
        where.employeeProfile = {
          ...where.employeeProfile,
          OR: [
            { employeeId: { contains: query.search, mode: 'insensitive' } },
            { user: { firstName: { contains: query.search, mode: 'insensitive' } } },
            { user: { lastName: { contains: query.search, mode: 'insensitive' } } },
            { user: { email: { contains: query.search, mode: 'insensitive' } } },
          ],
        } as Prisma.EmployeeProfileWhereInput;
      }
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.attendanceRecord.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        include: {
          employeeProfile: { include: { user: { select: { firstName: true, lastName: true, email: true } }, department: { select: { id: true, name: true } } } },
          shift: { select: { id: true, name: true, startTime: true, endTime: true } },
          breaks: { select: { startedAt: true, endedAt: true } },
        },
      }),
      this.prisma.attendanceRecord.count({ where }),
    ]);

    return { data: items.map((item) => this.attendanceOutput(item)), meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
  }

  async findOne(user: JwtPayload, id: string) {
    const orgId = this.getOrgId(user);
    const record = await this.prisma.attendanceRecord.findFirst({
      where: {
        id,
        organizationId: orgId,
        ...(!user.permissions?.includes('attendance.manage')
          ? { employeeProfile: { userId: user.sub } }
          : {}),
      },
      include: {
        employeeProfile: { include: { user: { select: { firstName: true, lastName: true, email: true } }, department: { select: { id: true, name: true } } } },
        shift: { select: { id: true, name: true, startTime: true, endTime: true, crossesMidnight: true, gracePeriodMinutes: true } },
        correctedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });
    if (!record) throw new NotFoundException('Attendance record not found');
    return this.attendanceOutput(record);
  }

  async update(user: JwtPayload, id: string, dto: UpdateAttendanceDto) {
    const orgId = this.getOrgId(user);
    const existing = await this.prisma.attendanceRecord.findFirst({ where: { id, organizationId: orgId } });
    if (!existing) throw new NotFoundException('Attendance record not found');

    if (dto.checkInAt && dto.checkOutAt && new Date(dto.checkOutAt) <= new Date(dto.checkInAt)) {
      throw new BadRequestException('Check-out must be after check-in');
    }

    const checkInAt = dto.checkInAt ? new Date(dto.checkInAt) : existing.checkInAt;
    const checkOutAt = dto.checkOutAt ? new Date(dto.checkOutAt) : existing.checkOutAt;
    if (checkInAt && checkOutAt && checkOutAt <= checkInAt) throw new BadRequestException('Check-out must be after check-in');
    let lateMinutes = existing.lateMinutes;
    if (dto.checkInAt && existing.shiftId) {
      const timeZone = await this.organizationTimeZone(orgId);
      const date = existing.date.toISOString().slice(0, 10);
      const shift = await this.prisma.shift.findFirst({ where: { id: existing.shiftId, organizationId: orgId } });
      if (shift) lateMinutes = this.calculateLateMinutes(new Date(dto.checkInAt), shift, timeZone, date);
    }

    const updated = await this.prisma.attendanceRecord.update({
      where: { id },
      data: {
        status: dto.status ?? existing.status,
        checkInAt,
        checkOutAt,
        notes: dto.notes ?? existing.notes,
        lateMinutes,
        correctionReason: dto.reason,
        correctedById: user.sub,
      },
      include: {
        employeeProfile: { include: { user: { select: { firstName: true, lastName: true, email: true } } } },
        shift: { select: { id: true, name: true, startTime: true, endTime: true } },
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user.sub,
        organizationId: orgId,
        action: 'attendance.correct',
        entityType: 'AttendanceRecord',
        entityId: id,
        oldValues: { status: existing.status, checkInAt: existing.checkInAt, checkOutAt: existing.checkOutAt, notes: existing.notes },
        newValues: { status: updated.status, checkInAt: updated.checkInAt, checkOutAt: updated.checkOutAt, notes: updated.notes, reason: dto.reason },
      },
    });

    return updated;
  }

  async manualManage(user: JwtPayload, dto: ManualAttendanceDto) {
    const organizationId = this.getOrgId(user);
    const date = new Date(`${dto.date}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== dto.date) throw new BadRequestException('Attendance date is invalid.');
    const timeZone = await this.organizationTimeZone(organizationId);
    const organizationDate = organizationLocalDate(new Date(), timeZone);
    if (dto.date > organizationDate) throw new BadRequestException('Future attendance cannot be entered.');
    const workLocation = dto.workLocation ?? AttendanceWorkLocation.OFFICE;
    const attendancePolicy = await this.getAttendancePolicy(organizationId);
    if (workLocation === AttendanceWorkLocation.WFH && !attendancePolicy.allowWfh) throw new ForbiddenException('Work-from-home attendance is not enabled by your organization.');
    if (workLocation === AttendanceWorkLocation.REMOTE && !attendancePolicy.allowRemote) throw new ForbiddenException('Remote attendance is not enabled by your organization.');
    const parseWallTime = (value: string | null | undefined, field: string) => {
      if (!value) return null;
      const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?$/.exec(value);
      if (!match) throw new BadRequestException(`${field} must include a local date and time.`);
      const [hour, minute] = match[2]!.split(':').map(Number);
      if (hour! > 23 || minute! > 59 || (match[3] !== undefined && Number(match[3]) > 59)) throw new BadRequestException(`${field} has an invalid time.`);
      const localDate = match[1]!;
      if (field === 'Punch-in' && localDate !== dto.date) throw new BadRequestException('Punch-in must be on the selected attendance date.');
      const nextDate = new Date(date.getTime() + 86400000).toISOString().slice(0, 10);
      if (field === 'Punch-out' && localDate !== dto.date && localDate !== nextDate) throw new BadRequestException('Punch-out must be on the selected date or following date for an overnight shift.');
      try { return organizationWallTimeToUtc(localDate, `${match[2]}${match[3] ? `:${match[3]}` : ''}`, timeZone); }
      catch { throw new BadRequestException(`${field} is not a valid organization-local time.`); }
    };
    const checkInAt = parseWallTime(dto.checkInAt, 'Punch-in');
    const checkOutAt = parseWallTime(dto.checkOutAt, 'Punch-out');
    if (checkOutAt && (!checkInAt || checkOutAt <= checkInAt)) throw new BadRequestException('Punch-out must be after punch-in.');
    if ((dto.status === AttendanceStatus.PRESENT || dto.status === AttendanceStatus.LATE || dto.status === AttendanceStatus.EARLY_LEAVE) && !checkInAt) throw new BadRequestException('This status requires a punch-in time.');
    if ((dto.status === AttendanceStatus.ABSENT || dto.status === AttendanceStatus.ON_LEAVE) && (checkInAt || checkOutAt)) throw new BadRequestException('Absent and on-leave records cannot include punches.');
    const reason = dto.reason.trim();
    if (reason.length < 3) throw new BadRequestException('A correction reason of at least 3 characters is required.');

    return this.prisma.$transaction(async (tx) => {
      const employee = await tx.employeeProfile.findFirst({ where: { id: dto.employeeId, organizationId, deletedAt: null }, select: { id: true, employeeId: true } });
      if (!employee) throw new NotFoundException('Employee not found in this organization.');
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "EmployeeProfile" WHERE "id" = ${employee.id} AND "organizationId" = ${organizationId} FOR UPDATE`);
      const approvedLeave = await tx.leaveApplication.findFirst({ where: { organizationId, employeeProfileId: employee.id, status: 'APPROVED', startDate: { lte: date }, endDate: { gte: date } }, select: { id: true } });
      if (approvedLeave && dto.status !== AttendanceStatus.ON_LEAVE) throw new ConflictException('Approved leave exists for this date. Attendance cannot overwrite it.');
      if (dto.status === AttendanceStatus.ON_LEAVE && !approvedLeave) throw new ConflictException('On-leave attendance requires an approved leave application.');
      const previous = await tx.attendanceRecord.findUnique({ where: { organizationId_employeeProfileId_date: { organizationId, employeeProfileId: employee.id, date } } });
      if (approvedLeave && previous?.status === AttendanceStatus.ON_LEAVE && dto.status !== AttendanceStatus.ON_LEAVE) throw new ConflictException('Approved leave attendance is protected.');
      const data = { status: dto.status, workLocation, checkInAt, checkOutAt, source: previous?.source ?? AttendanceSource.MANUAL, correctionReason: reason, correctedById: user.sub };
      const record = previous
        ? await tx.attendanceRecord.update({ where: { id: previous.id }, data })
        : await tx.attendanceRecord.create({ data: { organizationId, employeeProfileId: employee.id, date, ...data } });
      await tx.auditLog.create({ data: { organizationId, userId: user.sub, action: previous ? 'attendance.manual.correct' : 'attendance.manual.create', entityType: 'AttendanceRecord', entityId: record.id, oldValues: previous ? { status: previous.status, workLocation: previous.workLocation, checkInAt: previous.checkInAt?.toISOString() ?? null, checkOutAt: previous.checkOutAt?.toISOString() ?? null, source: previous.source } : Prisma.JsonNull, newValues: { employeeId: employee.employeeId, date: dto.date, status: record.status, workLocation, checkInAt: record.checkInAt?.toISOString() ?? null, checkOutAt: record.checkOutAt?.toISOString() ?? null, reason, source: record.source } } });
      return record;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async manualAuditHistory(user: JwtPayload, recordId: string) {
    const organizationId = this.getOrgId(user);
    const record = await this.prisma.attendanceRecord.findFirst({ where: { id: recordId, organizationId }, select: { id: true } });
    if (!record) throw new NotFoundException('Attendance record not found.');
    return this.prisma.auditLog.findMany({ where: { organizationId, entityType: 'AttendanceRecord', entityId: recordId, action: { startsWith: 'attendance.manual.' } }, orderBy: { createdAt: 'desc' }, select: { id: true, action: true, oldValues: true, newValues: true, createdAt: true, user: { select: { firstName: true, lastName: true } } } });
  }

  async createRegularisationRequest(user: JwtPayload, dto: CreateAttendanceRegularisationDto) {
    const { orgId, employee } = await this.resolveEmployee(user);
    if (!dto.checkInAt && !dto.checkOutAt) throw new BadRequestException('Provide a proposed check-in or check-out time.');
    const checkInAt = dto.checkInAt ? new Date(dto.checkInAt) : null;
    const checkOutAt = dto.checkOutAt ? new Date(dto.checkOutAt) : null;
    if (checkInAt && checkOutAt && checkOutAt <= checkInAt) throw new BadRequestException('Check-out must be after check-in.');
    const date = new Date(`${dto.date}T00:00:00.000Z`);
    const request = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT "id" FROM "EmployeeProfile" WHERE "id" = ${employee.id} AND "organizationId" = ${orgId} AND "deletedAt" IS NULL FOR UPDATE`);
      if (!locked.length) throw new NotFoundException('Employee profile not found.');
      const pending = await tx.attendanceRegularisationRequest.findFirst({ where: { organizationId: orgId, employeeProfileId: employee.id, date, status: AttendanceRegularisationStatus.PENDING }, select: { id: true } });
      if (pending) throw new ConflictException('A regularisation request is already pending for this date.');
      const created = await tx.attendanceRegularisationRequest.create({ data: { organizationId: orgId, employeeProfileId: employee.id, date, proposedCheckInAt: checkInAt, proposedCheckOutAt: checkOutAt, reason: dto.reason.trim() } });
      await tx.auditLog.create({ data: { userId: user.sub, organizationId: orgId, action: 'attendance.regularisation.requested', entityType: 'AttendanceRegularisationRequest', entityId: created.id, newValues: { date: dto.date, proposedCheckInAt: checkInAt?.toISOString() ?? null, proposedCheckOutAt: checkOutAt?.toISOString() ?? null, reason: dto.reason.trim() } } });
      return created;
    });
    return request;
  }

  async myRegularisationRequests(user: JwtPayload) {
    const { orgId, employee } = await this.resolveEmployee(user);
    return this.prisma.attendanceRegularisationRequest.findMany({ where: { organizationId: orgId, employeeProfileId: employee.id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] });
  }

  async regularisationRequests(user: JwtPayload, status?: AttendanceRegularisationStatus) {
    const organizationId = this.getOrgId(user);
    return this.prisma.attendanceRegularisationRequest.findMany({
      where: { organizationId, ...(status ? { status } : {}) },
      include: { employeeProfile: { select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true, email: true } } }, }, reviewedBy: { select: { id: true, firstName: true, lastName: true } } },
      orderBy: [{ status: 'asc' }, { date: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async reviewRegularisationRequest(user: JwtPayload, id: string, decision: 'APPROVED' | 'REJECTED', note?: string) {
    const organizationId = this.getOrgId(user);
    const request = await this.prisma.attendanceRegularisationRequest.findFirst({ where: { id, organizationId }, include: { employeeProfile: { select: { id: true, userId: true, employmentStatus: true } } } });
    if (!request) throw new NotFoundException('Regularisation request not found.');
    if (request.employeeProfile.userId === user.sub) throw new ForbiddenException('You cannot review your own attendance regularisation request.');
    if (request.status !== AttendanceRegularisationStatus.PENDING) throw new ConflictException('This regularisation request has already been reviewed.');
    if (decision === 'REJECTED' && (note?.trim().length ?? 0) < 5) throw new BadRequestException('Give a short reason when rejecting a regularisation request.');

    const timeZone = await this.organizationTimeZone(organizationId);
    const effectiveDate = request.date.toISOString().slice(0, 10);
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.attendanceRegularisationRequest.updateMany({ where: { id, organizationId, status: AttendanceRegularisationStatus.PENDING }, data: { status: decision, reviewedById: user.sub, reviewNote: note?.trim() || null, reviewedAt: new Date() } });
      if (claimed.count !== 1) throw new ConflictException('This regularisation request has already been reviewed.');
      let attendanceId: string | null = null;
      if (decision === 'APPROVED') {
        const existing = await tx.attendanceRecord.findUnique({ where: { organizationId_employeeProfileId_date: { organizationId, employeeProfileId: request.employeeProfileId, date: request.date } } });
        const checkInAt = request.proposedCheckInAt ?? existing?.checkInAt ?? null;
        const checkOutAt = request.proposedCheckOutAt ?? existing?.checkOutAt ?? null;
        if (!checkInAt) throw new BadRequestException('A check-in time is required before attendance can be regularised.');
        if (checkOutAt && checkOutAt <= checkInAt) throw new BadRequestException('The proposed check-out must be after check-in.');
        const shift = existing?.shiftId ? await tx.shift.findFirst({ where: { id: existing.shiftId, organizationId } }) : null;
        const lateMinutes = this.calculateLateMinutes(checkInAt, shift, timeZone, effectiveDate);
        const status = lateMinutes > 0 ? AttendanceStatus.LATE : AttendanceStatus.PRESENT;
        const previousBreaks = existing ? await tx.attendanceBreak.findMany({ where: { attendanceRecordId: existing.id, organizationId, endedAt: { not: null } }, select: { startedAt: true, endedAt: true } }) : [];
        const actualWorkMinutes = checkOutAt ? this.productiveMinutes(checkInAt, checkOutAt, previousBreaks) : null;
        const oldValues = existing ? { status: existing.status, checkInAt: existing.checkInAt, checkOutAt: existing.checkOutAt, lateMinutes: existing.lateMinutes, actualWorkMinutes: existing.actualWorkMinutes } : null;
        const patch = { checkInAt, checkOutAt, lateMinutes, status, actualWorkMinutes, correctionReason: `Regularisation approved: ${request.reason}`, correctedById: user.sub };
        const attendance = existing
          ? await tx.attendanceRecord.update({ where: { id: existing.id }, data: patch })
          : await tx.attendanceRecord.create({ data: { organizationId, employeeProfileId: request.employeeProfileId, date: request.date, source: AttendanceSource.MANUAL, ...patch } });
        attendanceId = attendance.id;
        await tx.auditLog.create({ data: { userId: user.sub, organizationId, action: 'attendance.regularisation.approved', entityType: 'AttendanceRecord', entityId: attendance.id, oldValues: oldValues as Prisma.InputJsonValue | undefined, newValues: { checkInAt: checkInAt.toISOString(), checkOutAt: checkOutAt?.toISOString() ?? null, lateMinutes, status, requestId: id, reason: request.reason } } });
      }
      await tx.auditLog.create({ data: { userId: user.sub, organizationId, action: `attendance.regularisation.${decision.toLowerCase()}`, entityType: 'AttendanceRegularisationRequest', entityId: id, oldValues: { status: 'PENDING' }, newValues: { status: decision, note: note?.trim() || null, attendanceId } } });
      return tx.attendanceRegularisationRequest.findFirst({ where: { id, organizationId } });
    });
  }

  async createOvertimeRequest(user: JwtPayload, dto: CreateOvertimeRequestDto) {
    const { orgId, employee } = await this.resolveEmployee(user);
    const date = new Date(`${dto.date}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dto.date) throw new BadRequestException('Enter a valid attendance date.');
    const attendance = await this.prisma.attendanceRecord.findUnique({ where: { organizationId_employeeProfileId_date: { organizationId: orgId, employeeProfileId: employee.id, date } }, select: { id: true, checkInAt: true, checkOutAt: true } });
    if (!attendance?.checkInAt || !attendance.checkOutAt) throw new ConflictException('A completed attendance record is required before requesting overtime.');
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT "id" FROM "EmployeeProfile" WHERE "id" = ${employee.id} AND "organizationId" = ${orgId} AND "deletedAt" IS NULL FOR UPDATE`);
      if (!locked.length) throw new NotFoundException('Employee profile not found.');
      const duplicate = await tx.overtimeRequest.findFirst({ where: { organizationId: orgId, employeeProfileId: employee.id, date, status: OvertimeRequestStatus.PENDING }, select: { id: true } });
      if (duplicate) throw new ConflictException('An overtime request is already pending for this date.');
      const created = await tx.overtimeRequest.create({ data: { organizationId: orgId, employeeProfileId: employee.id, date, requestedMinutes: dto.requestedMinutes, reason: dto.reason.trim() } });
      await tx.auditLog.create({ data: { organizationId: orgId, userId: user.sub, action: 'overtime.requested', entityType: 'OvertimeRequest', entityId: created.id, newValues: { date: dto.date, requestedMinutes: dto.requestedMinutes, reason: dto.reason.trim() } } });
      return created;
    });
  }

  async myOvertimeRequests(user: JwtPayload) {
    const { orgId, employee } = await this.resolveEmployee(user);
    return this.prisma.overtimeRequest.findMany({ where: { organizationId: orgId, employeeProfileId: employee.id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] });
  }

  async overtimeRequests(user: JwtPayload, status?: OvertimeRequestStatus) {
    const organizationId = this.getOrgId(user);
    return this.prisma.overtimeRequest.findMany({ where: { organizationId, ...(status ? { status } : {}) }, include: { employeeProfile: { select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true, email: true } } }, }, reviewedBy: { select: { id: true, firstName: true, lastName: true } } }, orderBy: [{ status: 'asc' }, { date: 'desc' }, { createdAt: 'desc' }] });
  }

  async reviewOvertimeRequest(user: JwtPayload, id: string, decision: 'APPROVED' | 'REJECTED', note?: string) {
    const organizationId = this.getOrgId(user);
    const request = await this.prisma.overtimeRequest.findFirst({ where: { id, organizationId }, include: { employeeProfile: { select: { userId: true } } } });
    if (!request) throw new NotFoundException('Overtime request not found.');
    if (request.employeeProfile.userId === user.sub) throw new ForbiddenException('You cannot review your own overtime request.');
    if (request.status !== OvertimeRequestStatus.PENDING) throw new ConflictException('This overtime request has already been reviewed.');
    if (decision === 'REJECTED' && (note?.trim().length ?? 0) < 5) throw new BadRequestException('Give a short reason when rejecting an overtime request.');
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.overtimeRequest.updateMany({ where: { id, organizationId, status: OvertimeRequestStatus.PENDING }, data: { status: decision, reviewedById: user.sub, reviewNote: note?.trim() || null, reviewedAt: new Date() } });
      if (changed.count !== 1) throw new ConflictException('This overtime request has already been reviewed.');
      await tx.auditLog.create({ data: { organizationId, userId: user.sub, action: `overtime.${decision.toLowerCase()}`, entityType: 'OvertimeRequest', entityId: id, oldValues: { status: 'PENDING' }, newValues: { status: decision, note: note?.trim() || null, requestedMinutes: request.requestedMinutes } } });
      return tx.overtimeRequest.findFirst({ where: { id, organizationId } });
    });
  }

  async summary(user: JwtPayload, date?: string) {
    const orgId = this.getOrgId(user);
    const canViewOrganization = user.role !== 'employee' && (user.permissions?.some((permission) => ['attendance.view', 'attendance.manage'].includes(permission)) ?? false);
    const employee = canViewOrganization ? undefined : (await this.resolveEmployee(user)).employee;
    const timeZone = await this.organizationTimeZone(orgId);
    const targetDate = date || this.toDateOnly(new Date(), timeZone);
    if (!this.attendanceSummary) throw new ConflictException('Shared attendance aggregation is unavailable.');
    const [result] = await this.attendanceSummary.summarizeRange(orgId, targetDate, targetDate, employee ? { employeeProfileId: employee.id } : {});
    if (!result) throw new NotFoundException('Attendance summary is unavailable for this date');
    return { date: targetDate, timeZone, ...result.summary };
  }

  async mySummaryRange(user: JwtPayload, from: string, to: string) {
    if (!this.attendanceSummary) throw new ConflictException('Shared attendance aggregation is unavailable.');
    const { orgId, employee } = await this.resolveEmployee(user);
    const days = await this.attendanceSummary.summarizeRange(orgId, from, to, { employeeProfileId: employee.id });
    return { from, to, timeZone: await this.organizationTimeZone(orgId), summary: summarizeAttendanceRange(days), days };
  }

  async reconciliationReport(user: JwtPayload, from?: string, to?: string) {
    if (!user.permissions?.includes('attendance.manage')) throw new ForbiddenException('Attendance management permission is required.');
    if (!from || !to) throw new BadRequestException('Provide dateFrom and dateTo for a bounded, read-only reconciliation report.');
    if (!this.attendanceSummary) throw new ConflictException('Shared attendance aggregation is unavailable.');
    return this.attendanceSummary.reconciliationReport(this.getOrgId(user), from, to);
  }

  async employeeHistory(user: JwtPayload, employeeId: string, query: QueryAttendanceDto) {
    const { orgId, employee } = await this.resolveEmployee(user, employeeId, 'attendance.manage');
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const skip = (page - 1) * pageSize;
    const where: Prisma.AttendanceRecordWhereInput = { organizationId: orgId, employeeProfileId: employee.id };
    if (query.status) where.status = query.status;
    if (query.dateFrom || query.dateTo) {
      where.date = {};
      if (query.dateFrom) where.date.gte = new Date(`${query.dateFrom}T00:00:00Z`);
      if (query.dateTo) where.date.lte = new Date(`${query.dateTo}T00:00:00Z`);
    }
    const [items, total] = await this.prisma.$transaction([
        this.prisma.attendanceRecord.findMany({ where, skip, take: pageSize, orderBy: { date: 'desc' }, include: { shift: { select: { id: true, name: true, startTime: true, endTime: true } }, breaks: { select: { startedAt: true, endedAt: true } } } }),
      this.prisma.attendanceRecord.count({ where }),
    ]);
    return { data: items.map((item) => this.attendanceOutput(item)), meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
  }

  async myHistory(user: JwtPayload, query: QueryAttendanceDto) {
    const { orgId, employee } = await this.resolveEmployee(user);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.AttendanceRecordWhereInput = { organizationId: orgId, employeeProfileId: employee.id };
    if (query.status) where.status = query.status;
    if (query.dateFrom || query.dateTo) {
      where.date = {};
      if (query.dateFrom) where.date.gte = new Date(`${query.dateFrom}T00:00:00Z`);
      if (query.dateTo) where.date.lte = new Date(`${query.dateTo}T00:00:00Z`);
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.attendanceRecord.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { date: 'desc' },
        select: {
          id: true,
          date: true,
          status: true,
          checkInAt: true,
          checkOutAt: true,
          correctionReason: true,
          lateMinutes: true,
          actualWorkMinutes: true,
          shift: { select: { name: true, startTime: true, endTime: true } },
          breaks: {
            orderBy: { startedAt: 'asc' },
            select: { id: true, startedAt: true, endedAt: true, durationMinutes: true },
          },
        },
      }),
      this.prisma.attendanceRecord.count({ where }),
    ]);

    return { data: items.map((item) => this.attendanceOutput(item)), meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
  }

  async listShifts(user: JwtPayload) {
    const orgId = this.getOrgId(user);
    return this.prisma.shift.findMany({ where: { organizationId: orgId }, orderBy: { name: 'asc' } });
  }

  async createShift(user: JwtPayload, dto: CreateShiftDto) {
    const orgId = this.getOrgId(user);
    return this.prisma.shift.create({ data: { organizationId: orgId, name: dto.name, startTime: dto.startTime, endTime: dto.endTime, crossesMidnight: dto.crossesMidnight ?? false, gracePeriodMinutes: dto.gracePeriodMinutes ?? 0, breakMinutes: dto.breakMinutes ?? 0, workdays: dto.workdays ?? [], isActive: dto.isActive ?? true } });
  }

  async updateShift(user: JwtPayload, id: string, dto: UpdateShiftDto) {
    const orgId = this.getOrgId(user);
    const existing = await this.prisma.shift.findFirst({ where: { id, organizationId: orgId } });
    if (!existing) throw new NotFoundException('Shift not found');
    return this.prisma.shift.update({ where: { id }, data: { name: dto.name, startTime: dto.startTime, endTime: dto.endTime, crossesMidnight: dto.crossesMidnight, gracePeriodMinutes: dto.gracePeriodMinutes, breakMinutes: dto.breakMinutes, workdays: dto.workdays, isActive: dto.isActive } });
  }

  async assignShift(user: JwtPayload, dto: AssignShiftDto) {
    const orgId = this.getOrgId(user);
    if (Boolean(dto.employeeId) === Boolean(dto.departmentId)) {
      throw new BadRequestException('Assign a shift to exactly one employee or department');
    }
    const targetWhere = dto.employeeId
      ? { employeeProfileId: dto.employeeId, departmentId: null }
      : { departmentId: dto.departmentId, employeeProfileId: null };
    const effectiveFrom = new Date(`${this.toDateOnly(new Date(dto.effectiveFrom), 'UTC')}T00:00:00.000Z`);
    const requestedEffectiveTo = dto.effectiveTo
      ? new Date(`${this.toDateOnly(new Date(dto.effectiveTo), 'UTC')}T00:00:00.000Z`)
      : null;
    if (Number.isNaN(effectiveFrom.getTime()) || (requestedEffectiveTo && Number.isNaN(requestedEffectiveTo.getTime()))) {
      throw new BadRequestException('Shift assignment dates are invalid');
    }
    if (requestedEffectiveTo && requestedEffectiveTo < effectiveFrom) {
      throw new BadRequestException('Shift assignment end date must be on or after its start date');
    }

    return this.prisma.$transaction(async (tx) => {
      if (dto.employeeId) {
        const employee = await tx.employeeProfile.findFirst({
          where: { id: dto.employeeId, organizationId: orgId, deletedAt: null },
          select: { id: true },
        });
        if (!employee) throw new NotFoundException('Employee not found');
      } else {
        const department = await tx.department.findFirst({
          where: { id: dto.departmentId, organizationId: orgId, deletedAt: null },
          select: { id: true },
        });
        if (!department) throw new NotFoundException('Department not found');
      }
      const shift = await tx.shift.findFirst({ where: { id: dto.shiftId, organizationId: orgId } });
      if (!shift) throw new NotFoundException('Shift not found');

      const sameDayAssignment = await tx.employeeShiftAssignment.findFirst({
        where: { organizationId: orgId, ...targetWhere, effectiveFrom },
        select: { id: true },
      });
      const futureAssignment = await tx.employeeShiftAssignment.findFirst({
        where: { organizationId: orgId, ...targetWhere, effectiveFrom: { gt: effectiveFrom } },
        orderBy: { effectiveFrom: 'asc' },
        select: { effectiveFrom: true },
      });
      if (futureAssignment && requestedEffectiveTo && requestedEffectiveTo >= futureAssignment.effectiveFrom) {
        throw new ConflictException('The shift assignment overlaps a later scheduled shift');
      }

      let effectiveTo = requestedEffectiveTo;
      if (futureAssignment && !effectiveTo) {
        effectiveTo = new Date(futureAssignment.effectiveFrom);
        effectiveTo.setUTCDate(effectiveTo.getUTCDate() - 1);
        if (effectiveTo < effectiveFrom) {
          throw new ConflictException('A later shift is already scheduled for this employee');
        }
      }

      const previousDay = new Date(effectiveFrom);
      previousDay.setUTCDate(previousDay.getUTCDate() - 1);
      await tx.employeeShiftAssignment.updateMany({
        where: {
          organizationId: orgId,
          ...targetWhere,
          effectiveFrom: { lt: effectiveFrom },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: effectiveFrom } }],
        },
        data: { effectiveTo: previousDay },
      });

      const data = {
        shiftId: dto.shiftId,
        effectiveTo,
      };
      return sameDayAssignment
        ? tx.employeeShiftAssignment.update({ where: { id: sameDayAssignment.id }, data })
        : tx.employeeShiftAssignment.create({
          data: {
            organizationId: orgId,
            ...targetWhere,
            effectiveFrom,
            ...data,
          },
        });
    });
  }

  async listShiftAssignments(user: JwtPayload) {
    const organizationId = this.getOrgId(user);
    return this.prisma.employeeShiftAssignment.findMany({
      where: { organizationId }, orderBy: [{ effectiveFrom: 'desc' }],
      include: { shift: { select: { id: true, name: true, startTime: true, endTime: true, isActive: true } }, employeeProfile: { select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true } } } }, department: { select: { id: true, name: true } } },
    });
  }
}
