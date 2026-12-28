import { Module } from '@nestjs/common';
import { PayrollController } from './payroll.controller';
import { PayrollService } from './payroll.service';
import { DocumentsModule } from '../documents/documents.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { EmailModule } from '../email/email.module';
import { RolesGuard } from '../auth/roles.guard';
import { AttendanceReconciliationEngine } from '../attendance/attendance-reconciliation';

@Module({
  imports: [DocumentsModule, NotificationsModule, EmailModule],
  controllers: [PayrollController],
  providers: [PayrollService, RolesGuard, AttendanceReconciliationEngine],
  exports: [PayrollService],
})
export class PayrollModule {}
