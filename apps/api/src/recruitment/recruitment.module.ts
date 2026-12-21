import { Module } from '@nestjs/common';
import { RecruitmentController } from './recruitment.controller';
import { RecruitmentService } from './recruitment.service';
import { PublicRecruitmentController } from './public-recruitment.controller';
import { PublicRecruitmentService } from './public-recruitment.service';
import { DocumentsModule } from '../documents/documents.module';
import { EmployeeLifecycleModule } from '../employee-lifecycle/employee-lifecycle.module';
import { EmailModule } from '../email/email.module';

@Module({
  imports: [DocumentsModule, EmployeeLifecycleModule, EmailModule],
  controllers: [RecruitmentController, PublicRecruitmentController],
  providers: [RecruitmentService, PublicRecruitmentService],
  exports: [RecruitmentService],
})
export class RecruitmentModule {}
