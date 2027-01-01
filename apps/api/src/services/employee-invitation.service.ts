import { Injectable, BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { hashPassword, randomTokenBase64Url, sha256 } from '../auth/crypto';
import { PlanEntitlementService } from './plan-entitlement.service';

@Injectable()
export class EmployeeInvitationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly planEntitlementService: PlanEntitlementService,
  ) {}

  async sendInvitation(userId: string, data: {
    organizationId: string;
    email: string;
    role?: string;
    name?: string;
  }) {
    const { organizationId, email, role, name } = data;

    // Check organization membership
    const membership = await this.prisma.organizationMembership.findFirst({
      where: { userId, organizationId, isActive: true },
    });
    if (!membership) throw new ForbiddenException('Not a member of this organization');

    // Check for existing user with same email
    const existingUser = await this.prisma.user.findUnique({ where: { email } });
    if (existingUser) throw new BadRequestException('An account with this email already exists');

    // Check for existing pending invitation
    const existingInvitation = await this.prisma.organizationInvitation.findFirst({
      where: { organizationId, email, status: 'PENDING' },
    });
    if (existingInvitation) throw new BadRequestException('A pending invitation already exists for this email');


    // Get or create role
    let targetRole = await this.prisma.role.findFirst({ where: { organizationId, key: role || 'employee' } });
    if (!targetRole) {
      targetRole = await this.prisma.role.create({
        data: { name: name || 'Employee', key: role || 'employee', scope: 'ORGANIZATION', organizationId, isSystem: true },
      });
    }

    const rawToken = randomTokenBase64Url();
    const tokenHash = sha256(rawToken);
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

    const invitation = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;
      const [registeredUsers, reservedInvitations] = await Promise.all([
        this.planEntitlementService.countBillableUsers(tx, organizationId),
        tx.organizationInvitation.count({ where: { organizationId, status: 'PENDING', expiresAt: { gt: new Date() } } }),
      ]);
      await this.planEntitlementService.enforceRegisteredUserLimit(tx, organizationId, registeredUsers + reservedInvitations + 1);
      if (targetRole.key === 'employee') {
        const [employees, pendingEmployeeInvitations] = await Promise.all([
          this.planEntitlementService.countBillableEmployees(tx, organizationId),
          tx.organizationInvitation.findMany({ where: { organizationId, status: 'PENDING', expiresAt: { gt: new Date() }, role: { key: 'employee' } }, select: { email: true } }),
        ]);
        const pendingEmails = [...new Set(pendingEmployeeInvitations.map(({ email }) => email.toLowerCase()))];
        const alreadyRepresented = pendingEmails.length
          ? await tx.organizationMembership.count({ where: { organizationId, role: { key: 'employee' }, user: { email: { in: pendingEmails }, deletedAt: null, platformRoleId: null } } })
          : 0;
        const unrepresentedPending = Math.max(0, pendingEmails.length - alreadyRepresented);
        await this.planEntitlementService.enforceEmployeeLimit(tx, organizationId, employees + unrepresentedPending + 1);
      }
      return tx.organizationInvitation.create({ data: { organizationId, email, roleId: targetRole.id, tokenHash, expiresAt, invitedById: userId, status: 'PENDING' } });
    });

    return { invitation, rawToken, message: 'Invitation sent successfully' };
  }

  async acceptInvitation(token: string, password: string) {
    const tokenHash = sha256(token);
    const invitation = await this.prisma.organizationInvitation.findUnique({
      where: { tokenHash },
      include: { role: true, organization: true },
    });

    if (!invitation) throw new BadRequestException('Invalid invitation');
    if (invitation.status !== 'PENDING') throw new BadRequestException('Invitation is no longer valid');
    if (invitation.expiresAt < new Date()) throw new BadRequestException('Invitation has expired');

    // Create user
    const hashedPassword = hashPassword(password);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${invitation.organizationId} FOR UPDATE`;
      const [registeredUsers, reservedInvitations] = await Promise.all([
        this.planEntitlementService.countBillableUsers(tx, invitation.organizationId),
        tx.organizationInvitation.count({ where: { organizationId: invitation.organizationId, status: 'PENDING', expiresAt: { gt: new Date() } } }),
      ]);
      await this.planEntitlementService.enforceRegisteredUserLimit(tx, invitation.organizationId, Math.max(registeredUsers + 1, registeredUsers + reservedInvitations));
      if (invitation.role?.key === 'employee') {
        const [employees, pendingEmployeeInvitations] = await Promise.all([
          this.planEntitlementService.countBillableEmployees(tx, invitation.organizationId),
          tx.organizationInvitation.count({ where: { organizationId: invitation.organizationId, status: 'PENDING', expiresAt: { gt: new Date() }, role: { key: 'employee' } } }),
        ]);
        await this.planEntitlementService.enforceEmployeeLimit(tx, invitation.organizationId, employees + pendingEmployeeInvitations);
      }
      const user = await tx.user.create({ data: { email: invitation.email, passwordHash: hashedPassword, firstName: 'New', lastName: 'Employee', isActive: true } });
      const membership = await tx.organizationMembership.create({ data: { userId: user.id, organizationId: invitation.organizationId, roleId: invitation.roleId ?? undefined, isActive: true, joinedAt: new Date() } });
      await tx.organizationInvitation.update({ where: { id: invitation.id }, data: { status: 'REDEEMED', redeemedAt: new Date() } });
      return { user, membership };
    });

    return { ...result, message: 'Account created and invitation accepted' };
  }
}
