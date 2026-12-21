import { Module } from '@nestjs/common';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';
import { OrganizationIdGuard } from '../auth/org-id.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { SelfOnlyGuard } from '../auth/self-only.guard';
import { DocumentsModule } from '../documents/documents.module';
import { PlatformGuard } from '../platform/platform.guard';

@Module({ imports: [DocumentsModule],
  controllers: [SettingsController],
  providers: [
    SettingsService,
    OrganizationIdGuard,
    RolesGuard,
    PermissionsGuard,
    SelfOnlyGuard,
    PlatformGuard,
  ],
  exports: [SettingsService],
})
export class SettingsModule {}
