import { Module } from "@nestjs/common";
import { DocumentsModule } from "../documents/documents.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { EmployeeLifecycleController } from "./employee-lifecycle.controller";
import { EmployeeLifecycleRemindersService } from "./employee-lifecycle-reminders.service";
import { EmployeeLifecycleService } from "./employee-lifecycle.service";

@Module({
  imports: [DocumentsModule, NotificationsModule],
  controllers: [EmployeeLifecycleController],
  providers: [EmployeeLifecycleService, EmployeeLifecycleRemindersService],
})
export class EmployeeLifecycleModule {}
