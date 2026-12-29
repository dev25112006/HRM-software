import { Module } from '@nestjs/common';
import { DocumentsController } from './documents.controller';
import { DocumentStorage } from './document-storage';
import { DocumentsService } from './documents.service';
import { OrganizationBrandingService } from './organization-branding.service';
import { StorageModule } from '../storage/storage.module';

@Module({ imports: [StorageModule], controllers: [DocumentsController], providers: [DocumentsService, DocumentStorage, OrganizationBrandingService], exports: [DocumentStorage, DocumentsService, OrganizationBrandingService] })
export class DocumentsModule {}
