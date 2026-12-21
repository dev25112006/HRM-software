import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { EngagementController } from './engagement.controller';
import { EngagementService } from './engagement.service';

@Module({ imports: [NotificationsModule], controllers: [EngagementController], providers: [EngagementService] })
export class EngagementModule {}
