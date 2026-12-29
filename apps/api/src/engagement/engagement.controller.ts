import { Body, Controller, Delete, Get, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { JwtPayload } from '../auth/crypto';
import { AuthenticatedRequest } from '../auth/auth.types';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { BirthdayWishDto, CreateEngagementPostDto, EngagementQueryDto, UpdateEngagementPostDto } from './engagement.dto';
import { EngagementService } from './engagement.service';

@Controller('engagement')
export class EngagementController {
  constructor(private readonly engagement: EngagementService) {}

  @Get('audience-options')
  @Permissions('engagement.manage')
  audienceOptions(@Req() req: AuthenticatedRequest) {
    return this.engagement.audienceOptions(req.user as JwtPayload);
  }

  @Get()
  @Permissions('engagement.view')
  list(@Req() req: AuthenticatedRequest, @Query() query: EngagementQueryDto) {
    return this.engagement.list(req.user as JwtPayload, query);
  }

  @Get('birthdays')
  @Permissions('engagement.view')
  birthdays(@Req() req: AuthenticatedRequest, @Query('month', new ParseIntPipe({ optional: true })) month?: number) {
    const user = req.user as JwtPayload;
    const organizationId = user.orgId;
    if (!organizationId) return { data: [] };
    return this.engagement.listBirthdays(organizationId, month, user);
  }

  @Post('birthdays/:employeeProfileId/wish')
  @Permissions('engagement.manage')
  sendBirthdayWish(@Req() req: AuthenticatedRequest, @Param('employeeProfileId', ParseUUIDPipe) employeeProfileId: string, @Body() dto: BirthdayWishDto) {
    return this.engagement.sendBirthdayWish(req.user as JwtPayload, employeeProfileId, dto);
  }

  @Post()
  @Permissions('engagement.manage')
  create(@Req() req: AuthenticatedRequest, @Body() dto: CreateEngagementPostDto) {
    return this.engagement.create(req.user as JwtPayload, dto);
  }

  @Patch(':id')
  @Permissions('engagement.manage')
  update(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateEngagementPostDto) {
    return this.engagement.update(req.user as JwtPayload, id, dto);
  }

  @Delete(':id')
  @Permissions('engagement.manage')
  archive(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.engagement.archive(req.user as JwtPayload, id);
  }
}
