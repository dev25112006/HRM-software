import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';

import { PlatformService } from './platform.service';
import { PlatformGuard } from './platform.guard';
import { PlatformPermissions } from './platform.decorator';

import { Public } from '../auth/decorators/public.decorator';
import { AuthenticatedRequest } from '../auth/auth.types';
import { JwtPayload } from '../auth/crypto';

import { UpdateOrganizationStatusDto } from './dto/update-organization-status.dto';
import { PlatformOrganizationsQueryDto } from './dto/platform-organizations-query.dto';
import { PlatformSubscriptionsQueryDto } from './dto/platform-subscriptions-query.dto';

import {
  CreatePlatformAdminInvitationDto,
  RevokePlatformAdminInvitationDto,
  ValidatePlatformAdminInvitationDto,
  AcceptPlatformAdminInvitationDto,
} from './dto/platform-admin-invitation.dto';

import {
  UpdatePlatformUserDto,
  UpdatePlatformUserStatusDto,
} from './dto/platform-user.dto';

import {
  CreateInvitationDto,
  AcceptInvitationDto,
  RevokeInvitationDto,
  PublicDemoRequestDto,
  CreateSubscriptionPlanDto,
  UpdateSubscriptionPlanDto,
  AssignSubscriptionDto,
  UpdateSubscriptionStatusDto,
} from './dto/phase6c.dto';
import { CreateManualWorkspaceDto, CreateProvisionedAdminDto, ResendProvisionedAdminCredentialsDto } from './dto/manual-provisioning.dto';
import { planModuleOptions } from './plan-configuration';

// =====================================================
// PLATFORM ADMIN CONTROLLER
// =====================================================

@Controller('platform')
@UseGuards(PlatformGuard)
export class PlatformController {
  constructor(private readonly service: PlatformService) {}

  // ---------------- ORGANIZATIONS ----------------

  @Get('organizations')
  @PlatformPermissions('platform.tenants.view')
  listOrganizations(
    @Req() req: AuthenticatedRequest,
    @Query() query: PlatformOrganizationsQueryDto,
  ) {
    return this.service.listOrganizations(req.user as JwtPayload, query);
  }

  @Post('organizations/manual')
  @PlatformPermissions('platform.tenants.manage')
  createManualWorkspace(@Req() req: AuthenticatedRequest, @Body() dto: CreateManualWorkspaceDto) {
    return this.service.createManualWorkspace(req.user as JwtPayload, dto);
  }

  @Get('subscriptions')
  @PlatformPermissions('platform.tenants.view')
  listSubscriptions(
    @Req() req: AuthenticatedRequest,
    @Query() query: PlatformSubscriptionsQueryDto,
  ) {
    return this.service.listSubscriptionsPage(req.user as JwtPayload, query);
  }

  @Get('organizations/:id')
  @PlatformPermissions('platform.tenants.view')
  getOrganization(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getOrganization(req.user as JwtPayload, id);
  }

  @Delete('organizations/:id')
  @PlatformPermissions('platform.tenants.manage')
  deleteOrganization(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.deleteOrganization(req.user as JwtPayload, id);
  }

  @Post('organizations/:id/admin-invitation/resend')
  @PlatformPermissions('platform.tenants.manage')
  resendManualAdminInvitation(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.resendManualAdminInvitation(req.user as JwtPayload, id);
  }

  @Get('organizations/:id/leave-types')
  @PlatformPermissions('platform.tenants.view')
  getOrganizationLeaveTypes(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getOrganizationLeaveTypes(req.user as JwtPayload, id);
  }

  @Patch('organizations/:id/status')
  @PlatformPermissions('platform.tenants.manage')
  updateOrganizationStatus(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOrganizationStatusDto,
  ) {
    return this.service.updateOrganizationStatus(
      req.user as JwtPayload,
      id,
      dto.status,
    );
  }

  // ---------------- PLATFORM PROFILE ----------------

  @Get('me')
  getPlatformMe(@Req() req: AuthenticatedRequest) {
    return this.service.getPlatformMe(req.user as JwtPayload);
  }

  @Get('documents/overview')
  @PlatformPermissions('platform.documents.view')
  getDocumentOverview(@Req() req: AuthenticatedRequest) {
    return this.service.getDocumentPlatformOverview(req.user as JwtPayload);
  }

  // ---------------- DASHBOARD ----------------

  @Get('overview')
  @PlatformPermissions('platform.tenants.view')
  getOverview(@Req() req: AuthenticatedRequest) {
    return this.service.getOverview(req.user as JwtPayload);
  }

  // ---------------- AUDIT LOGS ----------------

  @Get('audit-logs')
  @PlatformPermissions('platform.tenants.view')
  listAuditLogs(
    @Req() req: AuthenticatedRequest,
    @Query() query: any,
  ) {
    return this.service.listAuditLogs(req.user as JwtPayload, query);
  }

  // ---------------- PAID CUSTOMER ACCOUNT PROVISIONING ----------------

  @Get('provisioning/pending')
  @PlatformPermissions('platform.tenants.view')
  listPendingAccountProvisioning(@Req() req: AuthenticatedRequest) {
    return this.service.listPendingAccountProvisioning(req.user as JwtPayload);
  }

  @Post('provisioning/:orderId/create-admin')
  @PlatformPermissions('platform.tenants.manage')
  createProvisionedAdmin(@Req() req: AuthenticatedRequest, @Param('orderId') orderId: string, @Body() dto: CreateProvisionedAdminDto) {
    return this.service.createProvisionedAdmin(req.user as JwtPayload, orderId, dto);
  }

  @Post('provisioning/:orderId/resend-credentials')
  @PlatformPermissions('platform.tenants.manage')
  resendProvisionedAdminCredentials(@Req() req: AuthenticatedRequest, @Param('orderId') orderId: string, @Body() dto: ResendProvisionedAdminCredentialsDto) {
    return this.service.resendProvisionedAdminCredentials(req.user as JwtPayload, orderId);
  }

  // ---------------- ORGANIZATION INVITATIONS ----------------

  @Post('invitations')
  @PlatformPermissions('platform.tenants.manage')
  createInvitation(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateInvitationDto,
  ) {
    return this.service.createInvitation(req.user as JwtPayload, dto);
  }

  @Get('invitations')
  @PlatformPermissions('platform.tenants.view')
  listInvitations(
    @Req() req: AuthenticatedRequest,
    @Query('organizationId') organizationId?: string,
  ) {
    return this.service.listInvitations(
      req.user as JwtPayload,
      organizationId,
    );
  }

  @Post('invitations/:id/issue-link')
  @PlatformPermissions('platform.tenants.manage')
  issueInvitationLink(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.issueInvitationLink(req.user as JwtPayload, id);
  }

  @Post('invitations/:id/resend')
  @PlatformPermissions('platform.tenants.manage')
  resendInvitation(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.resendInvitation(req.user as JwtPayload, id);
  }

  @Post('invitations/:id/reinvite')
  @PlatformPermissions('platform.tenants.manage')
  reinviteOrganizationUser(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.reinviteOrganizationUser(req.user as JwtPayload, id);
  }

  @Post('invitations/:id/reset-owner-password')
  @PlatformPermissions('platform.tenants.manage')
  resetOrganizationInvitationOwner(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.resetOrganizationInvitationOwner(req.user as JwtPayload, id);
  }

  @Post('invitations/:id/revoke')
  @PlatformPermissions('platform.tenants.manage')
  revokeInvitation(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RevokeInvitationDto,
  ) {
    return this.service.revokeInvitation(
      req.user as JwtPayload,
      id,
      dto.reason,
    );
  }

  @Post('invitations/accept')
  @Public()
  acceptInvitation(@Body() dto: AcceptInvitationDto) {
    return this.service.acceptInvitation(dto);
  }

  // ---------------- DEMO REQUESTS ----------------

  @Get('demo-requests')
  @PlatformPermissions('platform.tenants.view')
  listDemoRequests(@Req() req: AuthenticatedRequest) {
    return this.service.listDemoRequests(req.user as JwtPayload);
  }

  @Patch('demo-requests/:id/status')
  @PlatformPermissions('platform.tenants.manage')
  updateDemoRequestStatus(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { status: string },
  ) {
    return this.service.updateDemoRequestStatus(
      req.user as JwtPayload,
      id,
      body.status,
    );
  }

  // ---------------- SUBSCRIPTION PLANS ----------------

  @Get('plans')
  @PlatformPermissions('platform.tenants.view')
  listPlans() {
    return this.service.listPlans();
  }

  @Get('plans/modules')
  @PlatformPermissions('platform.tenants.view')
  listPlanModules() {
    return planModuleOptions();
  }

  @Post('plans')
  @PlatformPermissions('platform.plans.manage')
  createPlan(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateSubscriptionPlanDto,
  ) {
    return this.service.createPlan(req.user as JwtPayload, dto);
  }

  @Patch('plans/:id')
  @PlatformPermissions('platform.plans.manage')
  updatePlan(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSubscriptionPlanDto,
  ) {
    return this.service.updatePlan(req.user as JwtPayload, id, dto);
  }

  // ---------------- SUBSCRIPTIONS ----------------

  @Get('organizations/:id/subscription')
  @PlatformPermissions('platform.tenants.view')
  getOrganizationSubscription(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getOrganizationSubscription(
      req.user as JwtPayload,
      id,
    );
  }

  @Post('organizations/:id/subscription')
  @PlatformPermissions('platform.tenants.manage')
  assignSubscription(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignSubscriptionDto,
  ) {
    return this.service.assignSubscription(
      req.user as JwtPayload,
      id,
      dto,
    );
  }

  @Patch('organizations/:id/subscription/status')
  @PlatformPermissions('platform.tenants.manage')
  updateSubscriptionStatus(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSubscriptionStatusDto,
  ) {
    return this.service.updateSubscriptionStatus(
      req.user as JwtPayload,
      id,
      dto.status,
    );
  }

  // ---------------- PLATFORM USERS ----------------

  @Get('users')
  @PlatformPermissions('platform.users.view')
  listPlatformUsers(
    @Req() req: AuthenticatedRequest,
    @Query() query: any,
  ) {
    return this.service.listPlatformUsers(req.user as JwtPayload, query);
  }

  @Get('users/:id')
  @PlatformPermissions('platform.users.view')
  getPlatformUser(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getPlatformUser(req.user as JwtPayload, id);
  }

  @Patch('users/:id')
  @PlatformPermissions('platform.users.manage')
  updatePlatformUser(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePlatformUserDto,
  ) {
    return this.service.updatePlatformUser(
      req.user as JwtPayload,
      id,
      dto,
    );
  }

  @Patch('users/:id/status')
  @PlatformPermissions('platform.users.manage')
  updatePlatformUserStatus(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePlatformUserStatusDto,
  ) {
    return this.service.updatePlatformUserStatus(
      req.user as JwtPayload,
      id,
      dto.isActive,
    );
  }

  @Post('users/:id/password-reset')
  @PlatformPermissions('platform.users.manage')
  resetPlatformUserPassword(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.resetPlatformUserPassword(req.user as JwtPayload, id);
  }

  // ---------------- PLATFORM ROLES ----------------

  @Get('roles')
  @PlatformPermissions('platform.users.view')
  listPlatformRoles(@Req() req: AuthenticatedRequest) {
    return this.service.listPlatformRoles(req.user as JwtPayload);
  }

  // ---------------- PLATFORM ADMIN INVITATIONS ----------------

  @Get('admin-invitations')
  @PlatformPermissions('platform.users.manage')
  listPlatformAdminInvitations(
    @Req() req: AuthenticatedRequest,
    @Query() query: any,
  ) {
    return this.service.listPlatformInvitations(
      req.user as JwtPayload,
      query,
    );
  }

  @Post('admin-invitations')
  @PlatformPermissions('platform.users.manage')
  createPlatformAdminInvitation(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreatePlatformAdminInvitationDto,
  ) {
    return this.service.createPlatformInvitation(
      req.user as JwtPayload,
      dto,
    );
  }

  @Post('admin-invitations/:id/revoke')
  @PlatformPermissions('platform.users.manage')
  revokePlatformAdminInvitation(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RevokePlatformAdminInvitationDto,
  ) {
    return this.service.revokePlatformInvitation(
      req.user as JwtPayload,
      id,
      dto.reason,
    );
  }
}

// =====================================================
// PUBLIC CONTROLLER
// =====================================================

@Controller('public')
export class PublicController {
  constructor(private readonly service: PlatformService) {}

  @Get('plans')
  @Public()
  publicPlans() {
    return this.service.listPublicPlans();
  }

  @Post('demo-requests')
  @Public()
  createDemoRequest(
    @Body() dto: PublicDemoRequestDto,
    @Req() req: any,
  ) {
    return this.service.createDemoRequest(
      dto,
      req.ip,
      req.headers?.['user-agent'],
    );
  }

  @Post('platform-admin-invitations/validate')
  @Public()
  validatePlatformAdminInvitation(
    @Body() dto: ValidatePlatformAdminInvitationDto,
  ) {
    return this.service.validatePlatformInvitation(dto.token);
  }

  @Post('platform-admin-invitations/accept')
  @Public()
  acceptPlatformAdminInvitation(
    @Body() dto: AcceptPlatformAdminInvitationDto,
  ) {
    return this.service.acceptPlatformInvitation(dto);
  }
}
