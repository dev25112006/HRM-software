import { Module } from '@nestjs/common';
import { EmployeeAiController } from './employee-ai.controller';
import { EmployeeAiService } from './employee-ai.service';
import { EmployeeAiProviderService } from './employee-ai-provider.service';
import { PrismaModule } from '../prisma/prisma.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { LeaveModule } from '../leave/leave.module';
import { PayrollModule } from '../payroll/payroll.module';
import { EmployeeExperienceModule } from '../employee-experience/employee-experience.module';
import { CommerceModule } from '../commerce/commerce.module';

@Module({ imports: [PrismaModule, AttendanceModule, LeaveModule, PayrollModule, EmployeeExperienceModule, CommerceModule], controllers: [EmployeeAiController], providers: [EmployeeAiService, EmployeeAiProviderService] })
export class AiModule {}
