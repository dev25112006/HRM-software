import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  Req,
  ParseUUIDPipe,
  ForbiddenException,
} from '@nestjs/common';
import { AuthenticatedRequest } from '../auth/auth.types';
import { JwtPayload } from '../auth/crypto';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { LeaveService } from './leave.service';
import { CreateLeaveTypeDto } from './dto/create-leave-type.dto';
import { UpdateLeaveTypeDto } from './dto/update-leave-type.dto';
import { QueryLeaveTypesDto } from './dto/query-leave-types.dto';
import { QueryLeaveBalancesDto } from './dto/query-leave-balances.dto';
import { AdjustBalanceDto } from './dto/adjust-balance.dto';
import { ApproveLeaveDto } from './dto/approve-leave.dto';
import { RejectLeaveDto } from './dto/reject-leave.dto';
import { CancelLeaveDto } from './dto/cancel-leave.dto';
import { CreateLeaveApplicationDto } from './dto/create-leave-application.dto';
import { QueryLeaveApplicationsDto } from './dto/query-leave-applications.dto';
import { DepartmentLeavePolicyDto } from './dto/department-leave-policy.dto';
import { CreateLeavePolicyDto } from './dto/create-leave-policy.dto';
import { ReconcileLeaveBalanceDto } from './dto/reconcile-leave-balance.dto';

@Controller('leave')
export class LeaveController {
  constructor(private readonly service: LeaveService) {}

 private requireAnyPermission(
  req: AuthenticatedRequest,
  ...permissions: string[]
): void {
  const userPermissions = req.user?.permissions ?? [];

  const hasPermission = permissions.some((permission) =>
    userPermissions.includes(permission),
  );

  if (!hasPermission) {
    throw new ForbiddenException('Insufficient permissions');
  }
}

  // ---- Leave types ----

  @Get('types')
  @Permissions('leave.view')
  listLeaveTypes(@Req() req: AuthenticatedRequest, @Query() query: QueryLeaveTypesDto) {
    return this.service.listLeaveTypes(req.user as JwtPayload, query);
  }

  @Post('types')
  @Permissions('leave.manage.types')
  createLeaveType(@Req() req: AuthenticatedRequest, @Body() dto: CreateLeaveTypeDto) {
    return this.service.createLeaveType(req.user as JwtPayload, dto);
  }

  @Patch('types/:id')
  @Permissions('leave.manage.types')
  updateLeaveType(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLeaveTypeDto) {
    return this.service.updateLeaveType(req.user as JwtPayload, id, dto);
  }

  @Get('types/:id/policy')
  @Permissions('leave.view')
  getEffectivePolicy(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Query('onDate') onDate?: string) {
    return this.service.getEffectivePolicy(req.user as JwtPayload, id, onDate);
  }

  @Post('types/:id/policies')
  @Permissions('leave.manage.types')
  createPolicyVersion(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateLeavePolicyDto) {
    return this.service.createPolicyVersion(req.user as JwtPayload, id, dto);
  }

  @Patch('types/:id/delete')
  @Permissions('leave.manage.types')
  deleteLeaveType(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.deleteLeaveType(req.user as JwtPayload, id);
  }

  // ---- Leave balances ----

  @Get('balances')
  listBalances(@Req() req: AuthenticatedRequest, @Query() query: QueryLeaveBalancesDto) {
    this.requireAnyPermission(req, 'leave.view', 'leave.manage.balances');
    return this.service.listBalances(req.user as JwtPayload, query);
  }

  @Get('balances/mine')
  @Permissions('leave.request')
  myBalances(@Req() req: AuthenticatedRequest) {
    return this.service.getMyBalances(req.user as JwtPayload);
  }

  @Get('balances/:employeeId')
  employeeBalances(@Req() req: AuthenticatedRequest, @Param('employeeId', ParseUUIDPipe) employeeId: string) {
    this.requireAnyPermission(req, 'leave.view', 'leave.manage.balances');
    return this.service.getEmployeeBalances(req.user as JwtPayload, employeeId);
  }

  @Post('balances/adjust')
  @Permissions('leave.manage.balances')
  adjustBalance(@Req() req: AuthenticatedRequest, @Body() dto: AdjustBalanceDto) {
    return this.service.adjustBalance(req.user as JwtPayload, dto);
  }

  @Get('balances/reconciliation/:balanceId')
  @Permissions('leave.manage.balances')
  reviewBalanceReconciliation(@Req() req: AuthenticatedRequest, @Param('balanceId', ParseUUIDPipe) balanceId: string) {
    return this.service.reviewBalanceReconciliation(req.user as JwtPayload, balanceId);
  }

  @Post('balances/reconciliation')
  @Permissions('leave.manage.balances')
  reconcileBalance(@Req() req: AuthenticatedRequest, @Body() dto: ReconcileLeaveBalanceDto) {
    return this.service.reconcileBalance(req.user as JwtPayload, dto);
  }

  @Post('balances/reconciliation/preview')
  @Permissions('leave.manage.balances')
  previewBalanceReconciliation(@Req() req: AuthenticatedRequest, @Body() dto: ReconcileLeaveBalanceDto) {
    return this.service.previewBalanceReconciliation(req.user as JwtPayload, dto);
  }

  @Get('department-policies')
  @Permissions('leave.manage.balances')
  listDepartmentPolicies(@Req() req: AuthenticatedRequest, @Query('year') year?: string) {
    return this.service.listDepartmentPolicies(req.user as JwtPayload, year ? Number(year) : new Date().getFullYear());
  }

  @Post('department-policies')
  @Permissions('leave.manage.balances')
  setDepartmentPolicy(@Req() req: AuthenticatedRequest, @Body() dto: DepartmentLeavePolicyDto) {
    return this.service.setDepartmentPolicy(req.user as JwtPayload, dto);
  }

  // ---- Leave applications ----

  @Get('applications')
  listApplications(@Req() req: AuthenticatedRequest, @Query() query: QueryLeaveApplicationsDto) {
    this.requireAnyPermission(req, 'leave.view', 'leave.approve');
    return this.service.listApplications(req.user as JwtPayload, query);
  }

  @Get('applications/mine')
  listMyApplications(@Req() req: AuthenticatedRequest, @Query() query: QueryLeaveApplicationsDto) {
    if (!req.user || !['employee', 'org_admin', 'hr_manager'].includes(req.user.role ?? '') || !req.user.permissions?.includes('leave.request')) throw new ForbiddenException('Personal leave application access requires the leave request permission');
    return this.service.listMyApplications(req.user as JwtPayload, query);
  }

  @Get('applications/:id')
  getApplication(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    this.requireAnyPermission(req, 'leave.view', 'leave.approve');
    return this.service.getApplication(req.user as JwtPayload, id);
  }

  @Post('applications')
  createApplication(@Req() req: AuthenticatedRequest, @Body() dto: CreateLeaveApplicationDto) {
    const user = req.user as JwtPayload;
    if (!user.role || !['employee', 'org_admin', 'hr_manager'].includes(user.role) || !user.permissions?.includes('leave.request')) throw new ForbiddenException('Personal leave application requires the leave request permission');
    return this.service.createApplication(user, dto);
  }
  // ---- Leave approvals ----

  @Get('approvals/pending')
  @Permissions('leave.approve')
  listPendingApprovals(@Req() req: AuthenticatedRequest) {
    return this.service.listPendingApprovals(req.user as JwtPayload);
  }

  @Post('applications/:id/approve')
  @Permissions('leave.approve')
  approveApplication(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveLeaveDto,
  ) {
    return this.service.approveApplication(req.user as JwtPayload, id, dto.comment);
  }

  @Post('applications/:id/reject')
  @Permissions('leave.approve')
  rejectApplication(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectLeaveDto,
  ) {
    return this.service.rejectApplication(req.user as JwtPayload, id, dto.reason);
  }

  @Post('applications/:id/cancel')
  cancelApplication(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelLeaveDto,
  ) {
    return this.service.cancelApplication(req.user as JwtPayload, id, dto.reason);
  }

}

