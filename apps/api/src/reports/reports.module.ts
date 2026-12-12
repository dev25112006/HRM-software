import { Module } from '@nestjs/common';
import { PlatformGuard } from '../platform/platform.guard';
import { EmployeesModule } from '../employees/employees.module';
import { DocumentsModule } from '../documents/documents.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({ imports: [EmployeesModule, DocumentsModule], controllers: [ReportsController], providers: [ReportsService, PlatformGuard] })
export class ReportsModule {}
