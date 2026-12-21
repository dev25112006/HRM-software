import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';

@Injectable()
export class PermissionsGuard implements CanActivate {
  private readonly implications: Record<string, string[]> = {
    'attendance.manage': ['attendance.view', 'attendance.checkin', 'attendance.checkout'],
    'employees.create': ['employees.view'],
    'employees.update': ['employees.view'],
    'employees.deactivate': ['employees.view'],
    'leave.approve': ['leave.view'],
    'leave.manage.types': ['leave.view'],
    'leave.manage.balances': ['leave.view'],
    'payroll.manage.salary': ['payroll.view'],
    'payroll.manage.periods': ['payroll.view'],
    'payroll.calculate': ['payroll.view'],
    'payroll.review': ['payroll.view'],
    'payroll.approve': ['payroll.view'],
    'payroll.finalize': ['payroll.view'],
    'vendors.manage': ['vendors.view'],
  };

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const request = context.switchToHttp().getRequest();
    const user = request.user;
    const permissions: string[] = user?.permissions ?? [];
    const ok = required.every((p) => permissions.includes(p) || permissions.some((held) => this.implications[held]?.includes(p)));
    if (!ok) throw new ForbiddenException('Insufficient permissions');
    return true;
  }
}
