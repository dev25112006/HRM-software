import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../auth/roles.decorator';
import { PlansService } from './plans.service';
import { RolesGuard } from '../auth/roles.guard';
import { PlatformGuard } from './platform.guard';
import { PlatformPermissions } from './platform.decorator';

@Controller('plans')
@UseGuards(RolesGuard, PlatformGuard)
@Roles('platform_admin')
export class PlansController {
  constructor(private readonly plansService: PlansService) {}

  @Get()
  @PlatformPermissions('platform.tenants.view')
  async list() {
    return this.plansService.findAll();
  }

  @Get(':key')
  @PlatformPermissions('platform.tenants.view')
  async get(@Param('key') key: string) {
    return this.plansService.findOne(key);
  }

  @Post(':orgId/change')
  @PlatformPermissions('platform.plans.manage')
  async changePlan(
    @Param('orgId') orgId: string,
    @Body() body: { toPlanKey: string },
  ) {
    return this.plansService.validatePlanChange(orgId, '', body.toPlanKey);
  }
}
