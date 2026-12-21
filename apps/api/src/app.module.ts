import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { resolve } from 'node:path';
import { HealthModule } from './health/health.module';
import { PrismaModule } from './prisma/prisma.module';
import { EmployeesModule } from './employees/employees.module';
import { AttendanceModule } from './attendance/attendance.module';
import { LeaveModule } from './leave/leave.module';
import { RecruitmentModule } from './recruitment/recruitment.module';
import { PayrollModule } from './payroll/payroll.module';
import { PlatformModule } from './platform/platform.module';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { PermissionsGuard } from './auth/guards/permissions.guard';
import { TenantGuard } from './auth/tenant.guard';
import { OriginGuard } from './common/origin.guard';
import { SettingsModule } from './settings/settings.module';
import { ProvisioningModule } from './provisioning/provisioning.module';
import { CommerceModule } from './commerce/commerce.module';
import { VendorsModule } from './vendors/vendors.module';
import { SubscriptionAccessGuard } from './auth/subscription-access.guard';
import { DocumentsModule } from './documents/documents.module';
import { ReportsModule } from './reports/reports.module';
import { AccountAccessModule } from './account-access/account-access.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AiModule } from './ai/ai.module';
import { EmployeeExperienceModule } from './employee-experience/employee-experience.module';
import { EmployeeLifecycleModule } from './employee-lifecycle/employee-lifecycle.module';
import { EngagementModule } from './engagement/engagement.module';
import { HolidaysModule } from './holidays/holidays.module';
import { EmailModule } from './email/email.module';
import { ProjectsModule } from './projects/projects.module';
import { PoliciesModule } from './policies/policies.module';
import { GlobalSearchModule } from './global-search/global-search.module';
import { StorageModule } from './storage/storage.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, cache: true, envFilePath: resolve(process.cwd(), '..', '..', '.env') }),
    PrismaModule,
    StorageModule,
    HealthModule,
    AuthModule,
    EmployeesModule,
    AttendanceModule,
    LeaveModule,
    RecruitmentModule,
    PayrollModule,
    PlatformModule,
    SettingsModule,
    ProvisioningModule,
    CommerceModule,
    VendorsModule,
    DocumentsModule,
    ReportsModule,
    NotificationsModule,
    AccountAccessModule,
    AiModule,
    EmployeeExperienceModule,
    EmployeeLifecycleModule,
    EngagementModule,
    HolidaysModule,
    EmailModule,
    ProjectsModule,
    PoliciesModule,
    GlobalSearchModule,
  ],
  controllers: [],
  providers: [
    { provide: APP_GUARD, useClass: OriginGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: TenantGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_GUARD, useClass: SubscriptionAccessGuard },
  ],
})
export class AppModule {}
