
import { Module } from '@nestjs/common';
import { SubscriptionsController } from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';
import { PlanEntitlementsModule } from '../services/plan-entitlements.module';
import { CommerceModule } from '../commerce/commerce.module';
import { PlatformGuard } from './platform.guard';

@Module({
  imports: [PlanEntitlementsModule, CommerceModule],
  controllers: [SubscriptionsController],
  providers: [
    SubscriptionsService,
    PlatformGuard,
  ],
  exports: [
    SubscriptionsService,
    PlanEntitlementsModule,
  ],
})
export class SubscriptionsModule {}
