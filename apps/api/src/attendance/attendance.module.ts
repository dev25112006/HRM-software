import { Module } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { AttendanceEvidenceStorage } from './attendance-evidence.storage';
import { NotificationsModule } from '../notifications/notifications.module';
import { DocumentsModule } from '../documents/documents.module';
import { AttendanceSummaryService } from './attendance-summary.service';
import { AttendanceReconciliationEngine } from './attendance-reconciliation';

@Module({
  imports: [NotificationsModule, DocumentsModule],
  controllers: [AttendanceController],
  providers: [AttendanceService, AttendanceEvidenceStorage, AttendanceSummaryService, AttendanceReconciliationEngine],
  exports: [AttendanceService],
})
export class AttendanceModule {}
