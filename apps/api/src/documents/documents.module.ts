import { Module } from '@nestjs/common';
import { DocumentsController } from './documents.controller';
import { DocumentStorage } from './document-storage';
import { DocumentsService } from './documents.service';
import { OrganizationBrandingService } from './organization-branding.service';
import { R2StorageProvider } from './r2-storage.provider';

@Module({ controllers: [DocumentsController], providers: [DocumentsService, DocumentStorage, OrganizationBrandingService, R2StorageProvider], exports: [DocumentStorage, DocumentsService, OrganizationBrandingService] })
export class DocumentsModule {}
