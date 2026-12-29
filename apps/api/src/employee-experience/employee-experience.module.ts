import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AssetsController, HelpdeskController, TrainingController } from './employee-experience.controller';
import { EmployeeExperienceService } from './employee-experience.service';

@Module({ imports: [DocumentsModule, NotificationsModule], controllers: [TrainingController, HelpdeskController, AssetsController], providers: [EmployeeExperienceService], exports: [EmployeeExperienceService] })
export class EmployeeExperienceModule {}
