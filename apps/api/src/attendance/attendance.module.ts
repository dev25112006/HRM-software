import { Module } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { AttendanceEvidenceStorage } from './attendance-evidence.storage';
import { NotificationsModule } from '../notifications/notifications.module';
import { DocumentsModule } from '../documents/documents.module';

@Module({
  imports: [NotificationsModule, DocumentsModule],
  controllers: [AttendanceController],
  providers: [AttendanceService, AttendanceEvidenceStorage],
  exports: [AttendanceService],
})
export class AttendanceModule {}
