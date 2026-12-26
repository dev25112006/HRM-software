import { Module } from '@nestjs/common';
import { PlatformGuard } from '../platform/platform.guard';
import { EmployeesModule } from '../employees/employees.module';
import { DocumentsModule } from '../documents/documents.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { AttendanceSummaryService } from '../attendance/attendance-summary.service';
import { LeaveModule } from '../leave/leave.module';
import { ReportTimingInterceptor } from './report-timing.interceptor';

@Module({ imports: [EmployeesModule, DocumentsModule, LeaveModule], controllers: [ReportsController], providers: [ReportsService, PlatformGuard, AttendanceSummaryService, ReportTimingInterceptor] })
export class ReportsModule {}
