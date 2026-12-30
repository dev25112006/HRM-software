import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { AuthenticatedRequest } from '../auth/auth.types';
import { PlatformGuard } from '../platform/platform.guard';
import { PlatformPermissions } from '../platform/platform.decorator';
import { EmailService } from './email.service';

class PlatformSmtpConfigurationDto {
  @IsBoolean() enabled!: boolean;
  @IsString() @MaxLength(253) host!: string;
  @IsInt() @Min(1) @Max(65535) port!: number;
  @IsIn(['TLS', 'SSL']) encryption!: 'TLS' | 'SSL';
  @IsString() @MaxLength(255) username!: string;
  @IsEmail() @MaxLength(254) senderEmail!: string;
  @IsOptional() @IsString() @MaxLength(120) senderName?: string;
  @IsOptional() @IsString() @MaxLength(1024) password?: string;
}

class PlatformSmtpTestDto {
  @IsEmail() @MaxLength(254) recipient!: string;
}

@Controller('api/v1/admin/platform-email')
export class PlatformEmailController {
  constructor(private readonly email: EmailService) {}

  @Get('configuration')
  @UseGuards(PlatformGuard)
  @PlatformPermissions('platform.tenants.view')
  configuration() {
    return this.email.getPlatformSmtpConfiguration();
  }

  @Post('configuration')
  @UseGuards(PlatformGuard)
  @PlatformPermissions('platform.tenants.manage')
  save(@Req() req: AuthenticatedRequest, @Body() dto: PlatformSmtpConfigurationDto) {
    return this.email.savePlatformSmtpConfiguration(req.user!, dto);
  }

  @Post('test')
  @UseGuards(PlatformGuard)
  @PlatformPermissions('platform.tenants.manage')
  test(@Req() req: AuthenticatedRequest, @Body() dto: PlatformSmtpTestDto) {
    return this.email.sendPlatformSmtpTest(req.user!, dto.recipient);
  }
}
