import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

interface AuthenticatedUser {
  permissions?: string[];
}

interface AuthenticatedRequest {
  user?: AuthenticatedUser;
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredPermissions =
      this.reflector.getAllAndOverride<string[]>(
        'permissions',
        [context.getHandler(), context.getClass()],
      );

    if (!requiredPermissions?.length) {
      return true;
    }

    const request =
      context.switchToHttp().getRequest<AuthenticatedRequest>();

    const user = request.user;

    if (!user || !Array.isArray(user.permissions)) {
      throw new ForbiddenException('Authentication required');
    }

    const hasAllPermissions = requiredPermissions.every(
      (permission) => user.permissions!.includes(permission),
    );

    if (!hasAllPermissions) {
      // Do not echo the permission catalogue or the caller's grants in an API
      // error. Authorization decisions stay server-side and the response is
      // intentionally non-diagnostic.
      throw new ForbiddenException('Insufficient permissions');
    }

    return true;
  }
}
