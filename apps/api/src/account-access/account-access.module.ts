import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { AuthModule } from '../auth/auth.module';
import { EmailModule } from '../email/email.module';
import { AccountAccessController } from './account-access.controller';
import { AccountAccessService } from './account-access.service';

@Module({ imports: [NotificationsModule, AuthModule, EmailModule], controllers: [AccountAccessController], providers: [AccountAccessService] })
export class AccountAccessModule {}
