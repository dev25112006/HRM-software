import { Controller, Get, Post, Param, Body, Req } from '@nestjs/common';
import { AccountAccessAction } from '@prisma/client';
import { AuthenticatedRequest } from '../auth/auth.types';
import { BlockAccountDto } from './dto/account-access.dto';
import { AccountAccessService } from './account-access.service';

@Controller('account-access')
export class AccountAccessController {
  constructor(private readonly service: AccountAccessService) {}
  @Get() list(@Req() req: AuthenticatedRequest) { return this.service.list(req.user!); }
  @Get('history') history(@Req() req: AuthenticatedRequest) { return this.service.history(req.user!); }
  @Post(':userId/invitation') resendInvitation(@Req() req: AuthenticatedRequest, @Param('userId') id: string) { return this.service.resendInvitation(req.user!, id); }
  @Post(':userId/password-reset') requestPasswordReset(@Req() req: AuthenticatedRequest, @Param('userId') id: string) { return this.service.requestPasswordReset(req.user!, id); }
  @Post(':userId/deactivate') deactivate(@Req() req: AuthenticatedRequest, @Param('userId') id: string, @Body() dto: BlockAccountDto) { return this.service.setMembershipActive(req.user!, id, false, dto.reason); }
  @Post(':userId/reactivate') reactivate(@Req() req: AuthenticatedRequest, @Param('userId') id: string) { return this.service.setMembershipActive(req.user!, id, true); }
  @Post(':userId/block') block(@Req() req: AuthenticatedRequest, @Param('userId') id: string, @Body() dto: BlockAccountDto) { return this.service.setBlocked(req.user!, id, AccountAccessAction.BLOCK, dto.reason); }
  @Post(':userId/unblock') unblock(@Req() req: AuthenticatedRequest, @Param('userId') id: string) { return this.service.setBlocked(req.user!, id, AccountAccessAction.UNBLOCK); }
}
