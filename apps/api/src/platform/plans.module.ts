import { Module } from '@nestjs/common';
import { PlansController } from './plans.controller';
import { PlansService } from './plans.service';
import { PlatformGuard } from './platform.guard';

@Module({
  controllers: [PlansController],
  providers: [PlansService, PlatformGuard],
  exports: [PlansService],
})
export class PlansModule {}
