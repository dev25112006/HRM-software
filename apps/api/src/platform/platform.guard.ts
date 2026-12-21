import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../prisma/prisma.service';
import { PLATFORM_PERMISSIONS_KEY } from './platform.decorator';

@Injectable()
export class PlatformGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<string[]>(PLATFORM_PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const request = context.switchToHttp().getRequest();
    const user = request.user;
    if (!user?.sub || user.orgId !== null || user.role !== 'platform_admin') {
      throw new ForbiddenException('Insufficient permissions');
    }

    const dbUser = await this.prisma.user.findUnique({
      where: { id: user.sub },
      include: { platformRole: { include: { permissions: { include: { permission: true } } } } },
    });

    if (!dbUser || !dbUser.isActive) throw new ForbiddenException('Insufficient permissions');
    if (!dbUser.platformRole || dbUser.platformRole.scope !== 'PLATFORM') throw new ForbiddenException('Insufficient permissions');

    const permissions = dbUser.platformRole.permissions.map((rp) => rp.permission.key);
    if (!required.every((p) => permissions.includes(p))) throw new ForbiddenException('Insufficient permissions');

    request.user.platformPermissions = permissions;
    return true;
  }
}
