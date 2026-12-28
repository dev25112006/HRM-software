import {
  Body,
  Delete,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  ParseUUIDPipe,
  Req,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
  UseGuards,
  Header,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { UploadedFile as UploadedBinaryFile } from '../common/uploaded-file';
import type { Request } from 'express';

import { PROFILE_PHOTO_MAX_BYTES, SettingsService } from './settings.service';
import { SETUP_STEP_COUNT } from './setup-readiness';
import { fileUploadLimitBytes } from '../documents/file-upload-limits';
import { PlatformSettingsDto } from './platform-settings.dto';
import { OrganizationSettingsDto } from './organization-settings.dto';
import { PersonalSettingsDto } from './personal-settings.dto';
import { CreateOrganizationRoleDto, UpdateRolePermissionsDto } from './role-permissions.dto';
import { CreateDepartmentDto, UpdateDepartmentDto } from './department.dto';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { IsString, Matches, MinLength } from 'class-validator';
import { PlatformGuard } from '../platform/platform.guard';
import { PlatformPermissions } from '../platform/platform.decorator';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';

class SetupWizardUpdateDto {
  @IsOptional() @IsInt() @Min(1) @Max(SETUP_STEP_COUNT) currentStep?: number;
  @IsOptional() @IsInt() @Min(1) @Max(SETUP_STEP_COUNT) skipStep?: number;
  @IsOptional() @IsInt() @Min(1) @Max(SETUP_STEP_COUNT) reviewStep?: number;
  @IsOptional() @IsBoolean() dismiss?: boolean;
}

class ChangePasswordDto {
  @IsString() currentPassword!: string;
  @IsString() @MinLength(12) @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d]).+$/, { message: 'New password must include lower-case, upper-case, number, and symbol characters' }) newPassword!: string;
}

function uploadLimitBytes(): number {
  return fileUploadLimitBytes('company-branding');
}

function profilePhotoUploadLimitBytes(): number {
  return Math.min(PROFILE_PHOTO_MAX_BYTES, fileUploadLimitBytes('profile-photos'));
}

interface AuthenticatedRequest extends Request {
  user?: {
    sub?: string;
    userId?: string;
    id?: string;
    orgId?: string | null;
    role?: string | null;
    sid?: string;
    permissions?: string[];
  };
}

@Controller('settings')
export class SettingsController {
  constructor(
    private readonly settingsService: SettingsService,
  ) {}

  private getUserId(req: AuthenticatedRequest): string {
    const userId = req.user?.sub ?? req.user?.userId ?? req.user?.id;

    if (!userId) {
      throw new ForbiddenException('User ID required');
    }

    return userId;
  }

  @Get('platform')
  @UseGuards(PlatformGuard)
  @PlatformPermissions('platform.tenants.view')
  async getPlatformSettings(@Req() req: AuthenticatedRequest) {
    return this.settingsService.getPlatformSettings(req.user?.role ?? null, this.getUserId(req));
  }

  @Patch('platform')
  @UseGuards(PlatformGuard)
  @PlatformPermissions('platform.tenants.manage')
  async updatePlatformSettings(
    @Body() dto: PlatformSettingsDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.settingsService.updatePlatformSettings(req.user?.role ?? null, this.getUserId(req), dto);
  }

  @Get('organization')
  async getOrganizationSettings(
    @Req() req: AuthenticatedRequest,
  ) {
    const userId = this.getUserId(req);
    const organizationId = req.user?.orgId;

    if (!organizationId) {
      throw new ForbiddenException('Organization ID required');
    }

    return this.settingsService.getOrganizationSettings(
      organizationId,
      userId,
      req.user?.role ?? null,
    );
  }

  @Get('setup-wizard')
  getSetupWizard(@Req() req: AuthenticatedRequest) {
    const organizationId = req.user?.orgId;
    if (!organizationId) throw new ForbiddenException('Organization ID required');
    return this.settingsService.getSetupWizard(organizationId, this.getUserId(req), req.user?.role ?? null);
  }

  @Patch('setup-wizard')
  updateSetupWizard(@Body() dto: SetupWizardUpdateDto, @Req() req: AuthenticatedRequest) {
    const organizationId = req.user?.orgId;
    if (!organizationId) throw new ForbiddenException('Organization ID required');
    return this.settingsService.updateSetupWizard(organizationId, this.getUserId(req), req.user?.role ?? null, dto);
  }

  @Get('organization/languages')
  async getOrganizationLanguageSettings(@Req() req: AuthenticatedRequest) {
    const organizationId = req.user?.orgId;
    if (!organizationId) throw new ForbiddenException('Organization ID required');
    return this.settingsService.getOrganizationLanguageSettings(organizationId, this.getUserId(req));
  }

  @Patch('organization')
  async updateOrganizationSettings(
    @Body() dto: OrganizationSettingsDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const userId = this.getUserId(req);
    const organizationId = req.user?.orgId;

    if (!organizationId) {
      throw new ForbiddenException('Organization ID required');
    }

    return this.settingsService.updateOrganizationSettings(
      organizationId,
      userId,
      req.user?.role ?? null,
      dto,
    );
  }

  @Post('organization/logo')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: uploadLimitBytes(), files: 1 } }))
  uploadOrganizationLogo(@Req() req: AuthenticatedRequest, @UploadedFile() file?: UploadedBinaryFile) {
    const organizationId = req.user?.orgId;
    if (!organizationId) throw new ForbiddenException('Organization ID required');
    return this.settingsService.uploadOrganizationLogo(organizationId, this.getUserId(req), file);
  }

  @Delete('organization/logo')
  removeOrganizationLogo(@Req() req: AuthenticatedRequest) {
    const organizationId = req.user?.orgId;
    if (!organizationId) throw new ForbiddenException('Organization ID required');
    return this.settingsService.removeOrganizationLogo(organizationId, this.getUserId(req));
  }

  @Get('organization/logo')
  @Header('Cache-Control', 'private, no-store')
  async getOrganizationLogo(@Req() req: AuthenticatedRequest) {
    const organizationId = req.user?.orgId;
    if (!organizationId) throw new ForbiddenException('Organization ID required');
    const logo = await this.settingsService.readOrganizationLogo(organizationId, this.getUserId(req));
    return new StreamableFile(logo.buffer, { type: logo.mimeType, disposition: 'inline' });
  }

  @Public()
  @Get('public/branding/:slug/logo')
  @Header('Cache-Control', 'public, max-age=300, stale-while-revalidate=600')
  async getPublicOrganizationLogo(@Param('slug') slug: string) {
    const logo = await this.settingsService.readPublicOrganizationLogo(slug);
    return new StreamableFile(logo.buffer, { type: logo.mimeType, disposition: 'inline' });
  }

  @Public()
  @Get('public/branding/:slug')
  getPublicOrganizationBranding(@Param('slug') slug: string) {
    return this.settingsService.readPublicOrganizationBranding(slug);
  }

  @Get('departments')
  @Permissions('employees.view')
  listDepartments(@Req() req: AuthenticatedRequest) {
    const organizationId = req.user?.orgId;
    if (!organizationId) throw new ForbiddenException('Organization ID required');
    return this.settingsService.listDepartments(organizationId, this.getUserId(req));
  }

  @Post('departments')
  @Permissions('employees.create')
  createDepartment(@Req() req: AuthenticatedRequest, @Body() dto: CreateDepartmentDto) {
    const organizationId = req.user?.orgId;
    if (!organizationId) throw new ForbiddenException('Organization ID required');
    return this.settingsService.createDepartment(organizationId, this.getUserId(req), dto);
  }

  @Patch('departments/:id')
  @Permissions('employees.update')
  updateDepartment(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDepartmentDto) {
    const organizationId = req.user?.orgId;
    if (!organizationId) throw new ForbiddenException('Organization ID required');
    return this.settingsService.updateDepartment(organizationId, this.getUserId(req), id, dto);
  }

  @Get('departments/:id/archive-preview')
  @Permissions('employees.update')
  previewDepartmentArchive(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const organizationId = req.user?.orgId;
    if (!organizationId) throw new ForbiddenException('Organization ID required');
    return this.settingsService.previewDepartmentArchive(organizationId, this.getUserId(req), id);
  }

  @Patch('departments/:id/archive')
  @Permissions('employees.update')
  archiveDepartment(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const organizationId = req.user?.orgId;
    if (!organizationId) throw new ForbiddenException('Organization ID required');
    return this.settingsService.deleteDepartment(organizationId, this.getUserId(req), id);
  }

  @Delete('departments/:id')
  @Permissions('employees.delete')
  deleteDepartment(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const organizationId = req.user?.orgId;
    if (!organizationId) throw new ForbiddenException('Organization ID required');
    return this.settingsService.deleteDepartment(organizationId, this.getUserId(req), id);
  }

  @Get('organization/roles')
  async getOrganizationRoles(@Req() req: AuthenticatedRequest) {
    return this.settingsService.getOrganizationRoles(req.user?.orgId ?? null, this.getUserId(req));
  }

  @Get('organization/permissions')
  async getOrganizationPermissions(@Req() req: AuthenticatedRequest) {
    return this.settingsService.getOrganizationPermissions(req.user?.orgId ?? null, this.getUserId(req));
  }

  @Post('organization/roles')
  async createOrganizationRole(@Req() req: AuthenticatedRequest, @Body() dto: CreateOrganizationRoleDto) {
    return this.settingsService.createOrganizationRole(req.user?.orgId ?? null, this.getUserId(req), dto);
  }

  @Patch('organization/roles/:roleId/permissions')
  async updateOrganizationRolePermissions(
    @Req() req: AuthenticatedRequest,
    @Param('roleId') roleId: string,
    @Body() dto: UpdateRolePermissionsDto,
  ) {
    return this.settingsService.updateOrganizationRolePermissions(req.user?.orgId ?? null, this.getUserId(req), roleId, dto.permissionKeys);
  }

  @Get('personal')
  async getPersonalSettings(
    @Req() req: AuthenticatedRequest,
  ) {
    return this.settingsService.getPersonalSettings(
      this.getUserId(req),
      req.user?.orgId ?? null,
    );
  }

  @Get('upload-limits')
  getUploadLimits() {
    return { imageMaxBytes: this.settingsService.getUploadLimitBytes(), profilePhotoMaxBytes: this.settingsService.getProfilePhotoLimitBytes() };
  }

  @Patch('personal')
  async updatePersonalSettings(
    @Body() dto: PersonalSettingsDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.settingsService.updatePersonalSettings(
      this.getUserId(req),
      dto,
      req.user?.orgId ?? null,
    );
  }

  @Post('personal/photo')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: profilePhotoUploadLimitBytes(), files: 1 } }))
  uploadOwnProfilePhoto(@Req() req: AuthenticatedRequest, @UploadedFile() file?: UploadedBinaryFile) {
    return this.settingsService.uploadOwnProfilePhoto(this.getUserId(req), req.user?.orgId ?? null, file);
  }

  @Delete('personal/photo')
  removeOwnProfilePhoto(@Req() req: AuthenticatedRequest) {
    return this.settingsService.removeOwnProfilePhoto(this.getUserId(req), req.user?.orgId ?? null);
  }

  @Get('profile-photos/:userId')
  @Header('Cache-Control', 'private, no-store')
  async getProfilePhoto(@Req() req: AuthenticatedRequest, @Param('userId', ParseUUIDPipe) userId: string) {
    const photo = await this.settingsService.readProfilePhoto({ sub: this.getUserId(req), orgId: req.user?.orgId, role: req.user?.role, permissions: req.user?.permissions }, userId);
    return new StreamableFile(photo.buffer, { type: photo.mimeType, disposition: 'inline' });
  }

  @Patch('personal/password')
  async changePassword(
    @Body() dto: ChangePasswordDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.settingsService.changePassword(
      this.getUserId(req),
      dto,
      req.user?.sid,
    );
  }

  @Get('personal/sessions')
  listPersonalSessions(@Req() req: AuthenticatedRequest) {
    return this.settingsService.listPersonalSessions(this.getUserId(req), req.user?.sid);
  }

  @Get('personal/security-activity')
  listPersonalSecurityActivity(@Req() req: AuthenticatedRequest) {
    return this.settingsService.listPersonalSecurityActivity(this.getUserId(req));
  }

  @Delete('personal/sessions/:sessionId')
  revokePersonalSession(@Req() req: AuthenticatedRequest, @Param('sessionId', ParseUUIDPipe) sessionId: string) {
    return this.settingsService.revokePersonalSession(this.getUserId(req), sessionId);
  }

  @Post('personal/sessions/revoke-others')
  revokeOtherSessions(@Req() req: AuthenticatedRequest) {
    return this.settingsService.revokeOtherSessions(this.getUserId(req), req.user?.sid);
  }
}
