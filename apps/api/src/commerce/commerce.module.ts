import { Module } from '@nestjs/common';
import { ProvisioningModule } from '../provisioning/provisioning.module';
import { CommerceController } from './commerce.controller';
import { CommerceService } from './commerce.service';
import { PlatformGuard } from '../platform/platform.guard';

@Module({ imports: [ProvisioningModule], controllers: [CommerceController], providers: [CommerceService, PlatformGuard], exports: [CommerceService] })
export class CommerceModule {}
