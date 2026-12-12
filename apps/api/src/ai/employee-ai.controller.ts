import { Body, Controller, Delete, Get, Patch, Post, Req } from '@nestjs/common';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { AuthenticatedRequest } from '../auth/auth.types';
import { EmployeeAiChatDto } from './employee-ai.dto';
import { EmployeeAiService } from './employee-ai.service';
import { AiModeDto, AiModelsDto, AiSettingsDto, AiSettingsTestDto, AiTokenPurchaseDto } from './ai-settings.dto';

@Controller('ai')
export class EmployeeAiController {
  constructor(private readonly service: EmployeeAiService) {}

  @Post('chat')
  @Permissions('ai.chat')
  chat(@Req() req: AuthenticatedRequest, @Body() input: EmployeeAiChatDto) {
    return this.service.chat(req.user!, input);
  }

  @Get('settings')
  @Permissions('ai.chat')
  settings(@Req() req: AuthenticatedRequest) { return this.service.aiSettings(req.user!); }

  @Patch('settings')
  @Permissions('ai.chat')
  saveSettings(@Req() req: AuthenticatedRequest, @Body() input: AiSettingsDto) { return this.service.saveAiSettings(req.user!, input); }

  @Patch('settings/mode')
  @Permissions('ai.chat')
  selectMode(@Req() req: AuthenticatedRequest, @Body() input: AiModeDto) { return this.service.selectAiMode(req.user!, input.mode); }

  @Delete('settings')
  @Permissions('ai.chat')
  clearSettings(@Req() req: AuthenticatedRequest) { return this.service.clearAiSettings(req.user!); }

  @Post('settings/models')
  @Permissions('ai.chat')
  models(@Req() req: AuthenticatedRequest, @Body() input: AiModelsDto) { return this.service.availableModels(req.user!, input); }

  @Post('settings/test')
  @Permissions('ai.chat')
  testSettings(@Req() req: AuthenticatedRequest, @Body() input: AiSettingsTestDto) { return this.service.testAiSettings(req.user!, input); }

  @Get('usage')
  @Permissions('ai.chat')
  usage(@Req() req: AuthenticatedRequest) { return this.service.usageSummary(req.user!); }

  @Get('tokens')
  @Permissions('ai.chat')
  tokenOverview(@Req() req: AuthenticatedRequest) { return this.service.tokenOverview(req.user!); }

  @Get('tokens/packages')
  @Permissions('ai.chat')
  tokenPackages(@Req() req: AuthenticatedRequest) { return this.service.tokenPackages(req.user!); }

  @Post('tokens/purchase')
  @Permissions('ai.chat')
  purchaseTokens(@Req() req: AuthenticatedRequest, @Body() input: AiTokenPurchaseDto) { return this.service.purchaseTokens(req.user!, input); }
}
