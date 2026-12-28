import { Module } from '@nestjs/common';
import { ProvisioningModule } from '../provisioning/provisioning.module';
import { CommerceController } from './commerce.controller';
import { CommerceService } from './commerce.service';
import { PlatformGuard } from '../platform/platform.guard';
import { EmailModule } from '../email/email.module';

@Module({ imports: [ProvisioningModule, EmailModule], controllers: [CommerceController], providers: [CommerceService, PlatformGuard], exports: [CommerceService] })
export class CommerceModule {}
