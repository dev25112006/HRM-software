
import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  ParseUUIDPipe,
  ParseEnumPipe,
  Req,
  ForbiddenException,
  UnauthorizedException,
  UseInterceptors,
  UploadedFile,
  StreamableFile,
  Res,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { UploadedFile as UploadedBinaryFile } from '../common/uploaded-file';

import { AuthenticatedRequest } from '../auth/auth.types';
import { JwtPayload } from '../auth/crypto';
import { Permissions } from '../auth/decorators/permissions.decorator';

import { AttendanceService } from './attendance.service';
import { AttendanceRegularisationStatus, OvertimeRequestStatus } from '@prisma/client';
import { CheckInDto } from './dto/check-in.dto';
import { CheckOutDto } from './dto/check-out.dto';
import { UpdateAttendanceDto } from './dto/update-attendance.dto';
import { ManualAttendanceDto } from './dto/manual-attendance.dto';
import { QueryAttendanceDto } from './dto/query-attendance.dto';
import { CreateShiftDto } from './dto/create-shift.dto';
import { UpdateShiftDto } from './dto/update-shift.dto';
import { AssignShiftDto } from './dto/assign-shift.dto';
import { AdminAttendanceRosterDto, AdminAttendancePunchDto, BulkAdminAttendanceDto } from './dto/admin-attendance.dto';
import { CreateAttendanceRegularisationDto, ReviewAttendanceRegularisationDto } from './dto/attendance-regularisation.dto';
import { CreateOvertimeRequestDto, ReviewOvertimeRequestDto } from './dto/overtime.dto';

@Controller('attendance')
export class AttendanceController {
  constructor(private readonly service: AttendanceService) {}

  private getUser(req: AuthenticatedRequest): JwtPayload {
    if (!req.user) {
      throw new UnauthorizedException('Authentication required');
    }

    return req.user;
  }

  private requireAnyPermission(
    user: JwtPayload,
    ...permissions: string[]
  ): void {
    if (!permissions.some((permission) => user.permissions?.includes(permission))) {
      throw new ForbiddenException('Insufficient permissions');
    }
  }

  @Get()
  @Permissions('attendance.view')
  findAll(
    @Req() req: AuthenticatedRequest,
    @Query() query: QueryAttendanceDto,
  ) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.view', 'attendance.manage');

    return this.service.findAll(user, query);
  }

  @Get('summary')
  @Permissions('attendance.view')
  summary(
    @Req() req: AuthenticatedRequest,
    @Query('date') date?: string,
  ) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.view', 'attendance.manage');

    return this.service.summary(user, date);
  }

  @Get('requirements')
  @Permissions('attendance.checkin')
  requirements(@Req() req: AuthenticatedRequest) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.checkin', 'attendance.manage');
    return this.service.requirements(user);
  }

  @Get('me')
  @Permissions('attendance.checkin')
  myStatus(@Req() req: AuthenticatedRequest) {
    return this.service.myStatus(this.getUser(req));
  }

  @Get('my/history')
  @Permissions('attendance.checkin')
  myHistory(
    @Req() req: AuthenticatedRequest,
    @Query() query: QueryAttendanceDto,
  ) {
    return this.service.myHistory(this.getUser(req), query);
  }

  @Get('my/summary')
  @Permissions('attendance.checkin')
  mySummaryRange(@Req() req: AuthenticatedRequest, @Query() query: QueryAttendanceDto) {
    return this.service.mySummaryRange(this.getUser(req), query.dateFrom ?? '', query.dateTo ?? '');
  }

  @Post('break/start')
  @Permissions('attendance.checkin')
  startBreak(@Req() req: AuthenticatedRequest) {
    return this.service.startBreak(this.getUser(req));
  }

  @Post('break/resume')
  @Permissions('attendance.checkin')
  resumeWork(@Req() req: AuthenticatedRequest) {
    return this.service.resumeWork(this.getUser(req));
  }

  @Get('shifts')
  @Permissions('attendance.view')
  listShifts(@Req() req: AuthenticatedRequest) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.view', 'attendance.manage');

    return this.service.listShifts(user);
  }

  @Post('shifts')
  @Permissions('attendance.manage')
  createShift(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateShiftDto,
  ) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.manage');

    return this.service.createShift(user, dto);
  }

  @Patch('shifts/:id')
  @Permissions('attendance.manage')
  updateShift(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateShiftDto,
  ) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.manage');

    return this.service.updateShift(user, id, dto);
  }

  @Post('shift-assignments')
  @Permissions('attendance.manage')
  assignShift(
    @Req() req: AuthenticatedRequest,
    @Body() dto: AssignShiftDto,
  ) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.manage');

    return this.service.assignShift(user, dto);
  }

  @Get('shift-assignments')
  @Permissions('attendance.view')
  listShiftAssignments(@Req() req: AuthenticatedRequest) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.view', 'attendance.manage');
    return this.service.listShiftAssignments(user);
  }

  @Get('admin/roster')
  @Permissions('attendance.manage')
  adminRoster(@Req() req: AuthenticatedRequest, @Query() query: AdminAttendanceRosterDto) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.manage');
    return this.service.adminRoster(user, query);
  }

  @Get('admin/reconciliation')
  @Permissions('attendance.manage')
  reconciliationReport(@Req() req: AuthenticatedRequest, @Query() query: QueryAttendanceDto) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.manage');
    return this.service.reconciliationReport(user, query.dateFrom, query.dateTo);
  }

  @Post('admin/manual')
  @Permissions('attendance.manage')
  manualManage(@Req() req: AuthenticatedRequest, @Body() dto: ManualAttendanceDto) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.manage');
    return this.service.manualManage(user, dto);
  }

  @Get('admin/:id/history')
  @Permissions('attendance.manage')
  manualAuditHistory(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.manage');
    return this.service.manualAuditHistory(user, id);
  }

  @Post('admin/punch-in')
  @Permissions('attendance.manage')
  adminPunchIn(@Req() req: AuthenticatedRequest, @Body() dto: AdminAttendancePunchDto) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.manage');
    return this.service.adminPunch(user, dto.employeeId, 'PUNCH_IN', dto.reason);
  }

  @Post('admin/punch-out')
  @Permissions('attendance.manage')
  adminPunchOut(@Req() req: AuthenticatedRequest, @Body() dto: AdminAttendancePunchDto) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.manage');
    return this.service.adminPunch(user, dto.employeeId, 'PUNCH_OUT', dto.reason);
  }

  @Post('admin/bulk-punch-in')
  @Permissions('attendance.manage')
  bulkAdminPunchIn(@Req() req: AuthenticatedRequest, @Body() dto: BulkAdminAttendanceDto) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.manage');
    return this.service.bulkAdminPunch(user, dto, 'PUNCH_IN');
  }

  @Post('admin/bulk-punch-out')
  @Permissions('attendance.manage')
  bulkAdminPunchOut(@Req() req: AuthenticatedRequest, @Body() dto: BulkAdminAttendanceDto) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.manage');
    return this.service.bulkAdminPunch(user, dto, 'PUNCH_OUT');
  }

  @Get('employees/:employeeId')
  @Permissions('attendance.view')
  employeeHistory(
    @Req() req: AuthenticatedRequest,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Query() query: QueryAttendanceDto,
  ) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.view', 'attendance.manage');

    return this.service.employeeHistory(user, employeeId, query);
  }

  @Post('regularisation')
  @Permissions('attendance.checkin')
  createRegularisationRequest(@Req() req: AuthenticatedRequest, @Body() dto: CreateAttendanceRegularisationDto) {
    return this.service.createRegularisationRequest(this.getUser(req), dto);
  }

  @Get('regularisation/me')
  @Permissions('attendance.checkin')
  myRegularisationRequests(@Req() req: AuthenticatedRequest) {
    return this.service.myRegularisationRequests(this.getUser(req));
  }

  @Get('regularisation')
  @Permissions('attendance.manage')
  regularisationRequests(@Req() req: AuthenticatedRequest, @Query('status', new ParseEnumPipe(AttendanceRegularisationStatus, { optional: true })) status?: AttendanceRegularisationStatus) {
    return this.service.regularisationRequests(this.getUser(req), status);
  }

  @Post('regularisation/:id/approve')
  @Permissions('attendance.manage')
  approveRegularisation(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewAttendanceRegularisationDto) {
    return this.service.reviewRegularisationRequest(this.getUser(req), id, 'APPROVED', dto.note);
  }

  @Post('regularisation/:id/reject')
  @Permissions('attendance.manage')
  rejectRegularisation(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewAttendanceRegularisationDto) {
    return this.service.reviewRegularisationRequest(this.getUser(req), id, 'REJECTED', dto.note);
  }

  @Post('overtime')
  @Permissions('attendance.checkin')
  createOvertimeRequest(@Req() req: AuthenticatedRequest, @Body() dto: CreateOvertimeRequestDto) { return this.service.createOvertimeRequest(this.getUser(req), dto); }

  @Get('overtime/me')
  @Permissions('attendance.checkin')
  myOvertimeRequests(@Req() req: AuthenticatedRequest) { return this.service.myOvertimeRequests(this.getUser(req)); }

  @Get('overtime')
  @Permissions('attendance.manage')
  overtimeRequests(@Req() req: AuthenticatedRequest, @Query('status', new ParseEnumPipe(OvertimeRequestStatus, { optional: true })) status?: OvertimeRequestStatus) { return this.service.overtimeRequests(this.getUser(req), status); }

  @Post('overtime/:id/approve')
  @Permissions('attendance.manage')
  approveOvertimeRequest(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewOvertimeRequestDto) { return this.service.reviewOvertimeRequest(this.getUser(req), id, 'APPROVED', dto.note); }

  @Post('overtime/:id/reject')
  @Permissions('attendance.manage')
  rejectOvertimeRequest(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewOvertimeRequestDto) { return this.service.reviewOvertimeRequest(this.getUser(req), id, 'REJECTED', dto.note); }

  @Get(':id')
  @Permissions('attendance.view')
  findOne(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.view', 'attendance.manage');

    return this.service.findOne(user, id);
  }

  @Post('check-in')
  @Permissions('attendance.checkin')
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  checkIn(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CheckInDto,
    @UploadedFile() image?: UploadedBinaryFile,
  ) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.checkin', 'attendance.manage');

    return this.service.checkIn(user, dto, image, req.headers?.['user-agent']);
  }

  @Post('check-out')
  @Permissions('attendance.checkout')
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  checkOut(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CheckOutDto,
    @UploadedFile() image?: UploadedBinaryFile,
  ) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.checkout', 'attendance.manage');

    return this.service.checkOut(user, dto, image, req.headers?.['user-agent']);
  }

  @Get(':id/evidence/:punch')
  @Permissions('attendance.view')
  async evidence(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('punch') punch: string, @Res({ passthrough: true }) response: Response) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.view', 'attendance.manage');
    if (punch !== 'check-in' && punch !== 'check-out') throw new ForbiddenException('Invalid evidence kind');
    const result = await this.service.readEvidence(user, id, punch);
    response.setHeader('Content-Type', result.contentType);
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(result.data);
  }

  @Patch(':id')
  @Permissions('attendance.manage')
  update(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAttendanceDto,
  ) {
    const user = this.getUser(req);
    this.requireAnyPermission(user, 'attendance.manage');

    return this.service.update(user, id, dto);
  }
}
