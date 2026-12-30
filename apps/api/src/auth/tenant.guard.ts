import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from './decorators/public.decorator';

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest();
    const path: string = request?.path ?? '';
    if (path.startsWith('/platform')) return true;
    const user = request?.user as { orgId?: string | null; role?: string | null } | undefined;
    if (path === '/global-search/platform' && user?.role === 'platform_admin' && user.orgId === null) return true;
    // Commerce's platform administration endpoints live under /api/v1/admin
    // rather than /platform. Let platform identities reach their endpoint
    // PlatformGuard, which verifies the persisted platform role and grants.
    if (path.startsWith('/api/v1/admin/')) {
      return user?.orgId === null && user.role === 'platform_admin';
    }
    // The platform settings page is mounted under /settings for historical
    // compatibility. Only allow a platform-scoped identity to reach its
    // controller-level PlatformGuard; tenant identities remain tenant-scoped.
    if (path === '/settings/platform' || path === '/api/v1/settings/platform') {
      return user?.orgId === null && user.role === 'platform_admin';
    }
    // Platform reports are separately protected by PlatformGuard and require a platform permission.
    if (path === '/reports/platform') return true;
    if (path.startsWith('/auth') || path === '/' || path.startsWith('/health')) {
      return true;
    }

    if ((path.startsWith('/subscriptions') || path.startsWith('/plans')) && user?.orgId === null) return true;
    return !!user?.orgId;
  }
}
