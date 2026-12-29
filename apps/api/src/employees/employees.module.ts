import { Module } from '@nestjs/common';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';
import { PlanEntitlementsModule } from '../services/plan-entitlements.module';
import { DocumentsModule } from '../documents/documents.module';
import { CommerceModule } from '../commerce/commerce.module';
import { EmailModule } from '../email/email.module';
import { RolesGuard } from '../auth/roles.guard';

@Module({
  imports: [PlanEntitlementsModule, DocumentsModule, CommerceModule, EmailModule],
  controllers: [EmployeesController],
  providers: [EmployeesService, RolesGuard],
  exports: [EmployeesService],
})
export class EmployeesModule {}
