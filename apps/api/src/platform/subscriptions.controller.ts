import {
  Controller,
  Get,
  Query,
  Param,
  Post,
  Body,
  UseGuards,
  ParseUUIDPipe,
  Req,
  Headers,
  ForbiddenException,
} from '@nestjs/common';
import { IsIn, IsInt, IsString, IsUUID, Max, Min, MinLength } from 'class-validator';
import { AuthenticatedRequest } from '../auth/auth.types';
import { Roles } from '../auth/roles.decorator';
import { Permissions } from '../auth/permissions.decorator';
import { SubscriptionsService } from './subscriptions.service';
import { RolesGuard } from '../auth/roles.guard';
import { CommerceService } from '../commerce/commerce.service';
import { PlatformGuard } from './platform.guard';
import { PlatformPermissions } from './platform.decorator';

class SubscriptionCheckoutDto {
  @IsString() planKey!: string;
  @IsUUID() priceId!: string;
  @IsIn(['MONTHLY', 'YEARLY']) interval!: 'MONTHLY' | 'YEARLY';
  @IsIn(['SUBSCRIBE', 'RENEW', 'UPGRADE', 'SWITCH_CYCLE']) action!: 'SUBSCRIBE' | 'RENEW' | 'UPGRADE' | 'SWITCH_CYCLE';
}
class AdditionalUserCheckoutDto {
  @IsInt() @Min(1) @Max(2_147_483_647) quantity!: number;
}
class ScheduleDowngradeDto { @IsString() @MinLength(2) planKey!: string; }

@Controller('subscriptions')
@UseGuards(RolesGuard, PlatformGuard)
@Roles('platform_admin')
export class SubscriptionsController {
  constructor(private readonly subscriptionsService: SubscriptionsService, private readonly commerce: CommerceService) {}

  @Get('current')
  @Roles('org_admin', 'hr_manager')
  @Permissions('subscriptions.view')
  async getCurrent(@Req() req: AuthenticatedRequest) {
    if (!req.user?.orgId) return null;
    return this.subscriptionsService.findCurrent(req.user.orgId);
  }

  @Get('plans')
  @Roles('org_admin', 'hr_manager')
  @Permissions('subscriptions.view')
  listAvailablePlans() { return this.subscriptionsService.availablePlans(); }

  @Get('history')
  @Roles('org_admin', 'hr_manager')
  @Permissions('subscriptions.view')
  async history(@Req() req: AuthenticatedRequest) {
    if (!req.user?.orgId) throw new ForbiddenException();
    return this.subscriptionsService.history(req.user.orgId);
  }

  @Get('payments')
  @Roles('org_admin', 'hr_manager')
  @Permissions('subscriptions.view')
  async payments(@Req() req: AuthenticatedRequest) {
    if (!req.user?.orgId) throw new ForbiddenException();
    return this.subscriptionsService.payments(req.user.orgId);
  }

  @Post('checkout')
  @Roles('org_admin', 'hr_manager')
  @Permissions('subscriptions.billing.manage')
  async checkout(@Req() req: AuthenticatedRequest, @Headers('idempotency-key') idempotencyKey: string | undefined, @Body() dto: SubscriptionCheckoutDto) {
    if (!req.user?.orgId) throw new ForbiddenException();
    return this.commerce.createSubscriptionCheckoutSession(req.user, dto, idempotencyKey);
  }

  @Post('add-on-users/checkout')
  @Roles('org_admin', 'hr_manager')
  @Permissions('subscriptions.billing.manage')
  async addOnUsersCheckout(@Req() req: AuthenticatedRequest, @Headers('idempotency-key') idempotencyKey: string | undefined, @Body() dto: AdditionalUserCheckoutDto) {
    if (!req.user?.orgId) throw new ForbiddenException();
    return this.commerce.createAdditionalUserCheckoutSession(req.user, dto.quantity, idempotencyKey);
  }

  @Post('downgrade')
  @Roles('org_admin', 'hr_manager')
  @Permissions('subscriptions.billing.manage')
  async scheduleDowngrade(@Req() req: AuthenticatedRequest, @Body() dto: ScheduleDowngradeDto) {
    if (!req.user?.orgId) throw new ForbiddenException();
    return this.subscriptionsService.scheduleDowngrade(req.user.orgId, req.user.sub, dto.planKey);
  }

  @Post('downgrade/cancel')
  @Roles('org_admin', 'hr_manager')
  @Permissions('subscriptions.billing.manage')
  async cancelDowngrade(@Req() req: AuthenticatedRequest) {
    if (!req.user?.orgId) throw new ForbiddenException();
    return this.subscriptionsService.cancelDowngrade(req.user.orgId, req.user.sub);
  }

  @Get(':orgId')
  @PlatformPermissions('platform.tenants.view')
  async get(@Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.subscriptionsService.findOne(orgId);
  }

  @Get()
  @PlatformPermissions('platform.tenants.view')
  async list(@Query() params: { status?: string; page?: number; limit?: number }) {
    return this.subscriptionsService.list(params);
  }

  @Post(':orgId/status')
  @PlatformPermissions('platform.tenants.manage')
  async updateStatus(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: { status: string },
  ) {
    return this.subscriptionsService.updateStatus(orgId, body.status);
  }
}
