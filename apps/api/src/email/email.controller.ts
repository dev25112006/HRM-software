import { BadRequestException, Body, Controller, DefaultValuePipe, Get, Headers, ParseEnumPipe, ParseIntPipe, Post, Query, Param, Req, Put, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { EmailNotificationStatus } from '@prisma/client';
import { AuthenticatedRequest } from '../auth/auth.types';
import { Public } from '../auth/decorators/public.decorator';
import { EmailService } from './email.service';

class SaveEmailConfigurationDto {
  @IsOptional() @IsIn(['SMTP', 'RESEND']) provider?: 'SMTP' | 'RESEND';
  // Legacy fields remain accepted for already-integrated clients. The product
  // UI submits only senderEmail and appPassword for Google SMTP.
  @IsOptional() @IsString() @MaxLength(255) host?: string;
  @IsOptional() @IsInt() @Min(1) @Max(65535) port?: number;
  @IsOptional() @IsBoolean() secure?: boolean;
  @IsOptional() @IsString() @MaxLength(255) username?: string;
  @IsOptional() @IsString() @MaxLength(1024) password?: string;
  @IsOptional() @IsString() @MaxLength(1024) appPassword?: string;
  @IsOptional() @IsString() @MaxLength(1024) resendApiKey?: string;
  @IsEmail() @MaxLength(254) senderEmail!: string;
  @IsOptional() @IsString() @MaxLength(120) senderName?: string;
}

class EmailNotificationSettingsDto {
  @IsOptional() @IsBoolean() employeeWelcome?: boolean;
  @IsOptional() @IsBoolean() accountAccess?: boolean;
  @IsOptional() @IsBoolean() interviewNotifications?: boolean;
  @IsOptional() @IsBoolean() payslipNotifications?: boolean;
}

const EDITABLE_EMAIL_TEMPLATE_KEYS = ['employee_welcome', 'interview_invitation', 'interview_rescheduled', 'interview_cancelled', 'payslip_available', 'policy_assignment'] as const;
class EmailTemplateDto {
  @IsIn(EDITABLE_EMAIL_TEMPLATE_KEYS) templateKey!: typeof EDITABLE_EMAIL_TEMPLATE_KEYS[number];
  @IsString() @MinLength(1) @MaxLength(255) subject!: string;
  @IsString() @MinLength(1) @MaxLength(12000) body!: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
}

@Controller('email-management')
export class EmailController {
  constructor(private readonly email: EmailService) {}
  @Get('configuration') configuration(@Req() req: AuthenticatedRequest) { return this.email.getConfiguration(req.user!); }
  @Put('configuration') saveConfiguration(@Req() req: AuthenticatedRequest, @Body() dto: SaveEmailConfigurationDto) { return this.email.saveConfiguration(req.user!, dto); }
  @Put('notification-settings') updateNotificationSettings(@Req() req: AuthenticatedRequest, @Body() dto: EmailNotificationSettingsDto) { return this.email.updateNotificationSettings(req.user!, Object.fromEntries(Object.entries(dto).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'))); }
  @Post('verify') verify(@Req() req: AuthenticatedRequest) { return this.email.verifyConnection(req.user!); }
  @Post('test') test(@Req() req: AuthenticatedRequest, @Query('recipient') recipient?: string, @Headers('idempotency-key') idempotencyKey?: string) {
    if (!recipient) throw new BadRequestException('Provide a test recipient email');
    if (!idempotencyKey) throw new BadRequestException('Idempotency-Key is required');
    return this.email.sendTest(req.user!, recipient, idempotencyKey);
  }
  @Public() @Post('webhooks/resend') resendWebhook(@Req() req: Request & { rawBody?: Buffer }, @Headers('svix-id') eventId?: string, @Headers('svix-timestamp') timestamp?: string, @Headers('svix-signature') signature?: string) {
    if (!req.rawBody || !eventId || !timestamp || !signature) throw new UnauthorizedException('INVALID_EMAIL_WEBHOOK');
    return this.email.processResendWebhook(req.rawBody, eventId, timestamp, signature);
  }
  @Get('templates/preview') templatePreview(@Req() req: AuthenticatedRequest, @Query('template') template: Parameters<EmailService['preview']>[1]) { return this.email.preview(req.user!, template); }
  @Get('templates') templates(@Req() req: AuthenticatedRequest) { return this.email.getOrganizationTemplates(req.user!); }
  @Put('templates') saveTemplate(@Req() req: AuthenticatedRequest, @Body() dto: EmailTemplateDto) { return this.email.saveOrganizationTemplate(req.user!, dto.templateKey, dto.subject, dto.body, dto.enabled ?? true); }
  @Post('templates/preview') previewTemplate(@Req() req: AuthenticatedRequest, @Body() dto: EmailTemplateDto) { return this.email.previewOrganizationTemplate(req.user!, dto.templateKey, dto.subject, dto.body); }
  @Get('logs') logs(@Req() req: AuthenticatedRequest, @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number, @Query('pageSize', new DefaultValuePipe(25), ParseIntPipe) pageSize: number, @Query('category') category?: string, @Query('status', new ParseEnumPipe(EmailNotificationStatus, { optional: true })) status?: EmailNotificationStatus, @Query('search') search?: string) {
    return this.email.list(req.user!, page, pageSize, category, status, search);
  }
  @Post('logs/:id/retry') retry(@Req() req: AuthenticatedRequest, @Param('id') id: string) { return this.email.retry(req.user!, id); }
}
