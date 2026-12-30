import { Module } from '@nestjs/common';
import {
  PlatformController,
  PublicController,
} from './platform.controller';
import { PlatformService } from './platform.service';
import { PlatformGuard } from './platform.guard';
import { SubscriptionsModule } from './subscriptions.module';
import { CommerceModule } from '../commerce/commerce.module';
import { ProvisioningModule } from '../provisioning/provisioning.module';
import { AuthModule } from '../auth/auth.module';
import { EmailModule } from '../email/email.module';

@Module({
  imports: [SubscriptionsModule, CommerceModule, ProvisioningModule, AuthModule, EmailModule],
  controllers: [PlatformController, PublicController],
  providers: [PlatformService, PlatformGuard],
  exports: [PlatformService],
})
export class PlatformModule {}
