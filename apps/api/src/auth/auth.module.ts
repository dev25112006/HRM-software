import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { MfaController } from './mfa.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { PermissionsGuard } from './guards/permissions.guard';
import { TenantGuard } from './tenant.guard';
import { EmailModule } from '../email/email.module';

@Module({
  controllers: [AuthController, MfaController],
  imports: [EmailModule],
  providers: [AuthService, JwtAuthGuard, PermissionsGuard, TenantGuard],
  exports: [AuthService, JwtAuthGuard, PermissionsGuard, TenantGuard],
})
export class AuthModule {}
