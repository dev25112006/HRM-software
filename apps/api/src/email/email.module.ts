import { Module } from '@nestjs/common';
import { EmailController } from './email.controller';
import { PlatformEmailController } from './platform-email.controller';
import { EmailService } from './email.service';
import { PlatformGuard } from '../platform/platform.guard';

@Module({ controllers: [EmailController, PlatformEmailController], providers: [EmailService, PlatformGuard], exports: [EmailService] })
export class EmailModule {}
