import { ForbiddenException, Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { AccountAccessAction, AccountAccessStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { AuthService } from '../auth/auth.service';
import { EmailService } from '../email/email.service';
import { randomTokenBase64Url, sha256 } from '../auth/crypto';

type Actor = { sub: string; orgId: string | null; role: string | null };

@Injectable()
export class AccountAccessService {
  constructor(private readonly prisma: PrismaService, private readonly notifications: NotificationsService, private readonly gateway: NotificationsGateway, private readonly auth: AuthService, private readonly email: EmailService) {}
  private scope(actor: Actor) {
    if (!actor.orgId || !['org_admin', 'hr_manager'].includes(actor.role ?? '')) throw new ForbiddenException('Account access administration is not available to this role');
    return actor.orgId;
  }

  async list(actor: Actor) {
    const organizationId = this.scope(actor);
    const memberships = await this.prisma.organizationMembership.findMany({
      where: { organizationId, role: { key: actor.role === 'hr_manager' ? 'employee' : { in: ['hr_manager', 'employee'] } } },
      orderBy: [{ role: { key: 'asc' } }, { user: { lastName: 'asc' } }],
      select: { userId: true, isActive: true, invitedAt: true, accountAccessStatus: true, blockedAt: true, blockingReason: true, blockedBy: { select: { firstName: true, lastName: true } }, role: { select: { key: true, name: true } }, user: { select: { firstName: true, lastName: true, email: true, avatarUrl: true, isActive: true, emailVerified: true, lastLoginAt: true, createdAt: true, employeeProfiles: { where: { organizationId }, select: { id: true, employeeId: true, department: { select: { name: true } }, employmentRecords: { orderBy: { effectiveFrom: 'desc' }, select: { employmentStatus: true }, take: 1 } } } } } },
    });
    const emails = memberships.map(({ user }) => user.email);
    const invitations = emails.length ? await this.prisma.organizationInvitation.findMany({ where: { organizationId, email: { in: emails } }, orderBy: { createdAt: 'desc' }, select: { id: true, email: true, status: true, expiresAt: true, createdAt: true } }) : [];
    const latestInvites = new Map<string, (typeof invitations)[number]>();
    for (const invite of invitations) if (!latestInvites.has(invite.email.toLowerCase())) latestInvites.set(invite.email.toLowerCase(), invite);
    const inviteIds = [...latestInvites.values()].map(({ id }) => id);
    const deliveryEvents = inviteIds.length ? await this.prisma.emailNotification.findMany({ where: { organizationId, relatedEntityType: 'OrganizationInvitation', relatedEntityId: { in: inviteIds }, category: { in: ['ACCOUNT_ACCESS', 'EMPLOYEE_WELCOME'] } }, orderBy: { createdAt: 'desc' }, select: { relatedEntityId: true, category: true, status: true, createdAt: true } }) : [];
    const deliveryByInvitationAndCategory = new Map<string, (typeof deliveryEvents)[number]>();
    for (const event of deliveryEvents) if (event.relatedEntityId && !deliveryByInvitationAndCategory.has(`${event.relatedEntityId}:${event.category}`)) deliveryByInvitationAndCategory.set(`${event.relatedEntityId}:${event.category}`, event);
    return memberships.map((membership) => {
      const invite = latestInvites.get(membership.user.email.toLowerCase());
      const invitationDelivery = invite ? deliveryByInvitationAndCategory.get(`${invite.id}:ACCOUNT_ACCESS`) : null;
      const welcomeDelivery = invite ? deliveryByInvitationAndCategory.get(`${invite.id}:EMPLOYEE_WELCOME`) : null;
      const invitationStatus = invite?.status === 'PENDING' && invite.expiresAt <= new Date() ? 'EXPIRED' : invite?.status ?? 'NONE';
      const profile = membership.user.employeeProfiles[0];
      const toDeliveryStatus = (delivery: typeof invitationDelivery) => delivery?.status === 'SENT' ? 'SENT' : delivery?.status === 'FAILED' ? 'FAILED' : delivery ? 'QUEUED' : invite ? 'NOT_SENT' : 'NONE';
      return { ...membership, employeeId: profile?.employeeId ?? null, department: profile?.department?.name ?? null, employmentStatus: profile?.employmentRecords[0]?.employmentStatus ?? null, accountStatus: !membership.isActive ? 'DEACTIVATED' : membership.accountAccessStatus === 'BLOCKED' ? 'SUSPENDED' : membership.user.isActive ? 'ACTIVE' : 'PENDING', invitationStatus, invitationDeliveryStatus: toDeliveryStatus(invitationDelivery), welcomeDeliveryStatus: toDeliveryStatus(welcomeDelivery), invitationSentAt: invitationDelivery?.status === 'SENT' ? invitationDelivery.createdAt : null, welcomeSentAt: welcomeDelivery?.status === 'SENT' ? welcomeDelivery.createdAt : null, invitationExpiresAt: invite?.expiresAt ?? null, lastLoginAt: membership.user.lastLoginAt, accountCreatedAt: membership.user.createdAt };
    });
  }

  private async manageableTarget(actor: Actor, targetUserId: string) {
    const organizationId = this.scope(actor);
    const membership = await this.prisma.organizationMembership.findFirst({ where: { userId: targetUserId, organizationId }, include: { role: true, user: { select: { id: true, email: true, firstName: true, lastName: true, isActive: true, emailVerified: true, passwordHash: true } } } });
    if (!membership) throw new NotFoundException('Account not found in this organization');
    if (membership.role?.key === 'org_admin' || (actor.role === 'hr_manager' && membership.role?.key !== 'employee') || !['employee', 'hr_manager'].includes(membership.role?.key ?? '')) throw new ForbiddenException('You cannot manage this account');
    const profile = await this.prisma.employeeProfile.findFirst({ where: { userId: targetUserId, organizationId, deletedAt: null }, select: { id: true } });
    if (!profile) throw new NotFoundException('Employee account not found');
    return { organizationId, membership, profile };
  }

  async resendInvitation(actor: Actor, targetUserId: string) {
    const { organizationId, membership } = await this.manageableTarget(actor, targetUserId);
    const target = membership.user;
    if (target.passwordHash || target.isActive) throw new ConflictException('This account is already activated. Use password reset instead.');
    const token = randomTokenBase64Url();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const invitation = await this.prisma.$transaction(async (tx) => {
      await tx.organizationInvitation.updateMany({ where: { organizationId, email: target.email, status: 'PENDING' }, data: { status: 'REVOKED', revokedAt: new Date() } });
      const created = await tx.organizationInvitation.create({ data: { organizationId, email: target.email, roleId: membership.roleId, tokenHash: sha256(token), expiresAt, invitedById: actor.sub, status: 'PENDING' }, select: { id: true, expiresAt: true } });
      await tx.organizationMembership.update({ where: { userId_organizationId: { userId: targetUserId, organizationId } }, data: { invitedById: actor.sub, invitedAt: new Date() } });
      const organization = await tx.organization.findUnique({ where: { id: organizationId }, select: { name: true } });
      const baseUrl = process.env.APP_URL?.trim() || process.env.PUBLIC_APP_URL?.trim() || 'http://localhost:3000';
      const activationUrl = new URL('/activate', baseUrl); activationUrl.hash = new URLSearchParams({ token }).toString();
      const queued = Boolean(await this.email.enqueue(tx, { organizationId, recipient: target.email, category: 'ACCOUNT_ACCESS', templateKey: 'account_access', idempotencyKey: `employee-invite:${created.id}`, relatedEntityType: 'OrganizationInvitation', relatedEntityId: created.id, data: { companyName: organization?.name ?? 'your workspace', employeeName: `${target.firstName} ${target.lastName}`, loginEmail: target.email, activationUrl: activationUrl.toString() } }));
      await tx.auditLog.create({ data: { userId: actor.sub, organizationId, action: queued ? 'account.employee_invitation.queued' : 'account.employee_invitation.delivery_disabled', entityType: 'OrganizationInvitation', entityId: created.id, newValues: { email: target.email, delivery: queued ? 'QUEUED' : 'DISABLED' } } });
      return { ...created, queued };
    });
    return { status: invitation.queued ? 'QUEUED' : 'DISABLED', sent: false, expiresAt: invitation.expiresAt };
  }

  async requestPasswordReset(actor: Actor, targetUserId: string) {
    const { organizationId, membership } = await this.manageableTarget(actor, targetUserId);
    if (!membership.user.isActive || !membership.user.passwordHash) throw new ConflictException('This account is not activated; resend its invitation instead.');
    await this.auth.requestPasswordReset(membership.user.email);
    await this.prisma.auditLog.create({ data: { userId: actor.sub, organizationId, action: 'account.password_reset.requested_by_admin', entityType: 'User', entityId: targetUserId } });
    return { accepted: true };
  }

  async setMembershipActive(actor: Actor, targetUserId: string, active: boolean, reason?: string) {
    const { organizationId, membership } = await this.manageableTarget(actor, targetUserId);
    if (targetUserId === actor.sub) throw new ForbiddenException('You cannot change your own account access');
    if (membership.isActive === active) return { changed: false, active };
    if (!active && (!reason || reason.trim().length < 3)) throw new ConflictException('A reason is required to deactivate an account');
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      if (!active) {
        const activeOffboarding = await tx.employeeLifecycleCase.findFirst({ where: { organizationId, employeeProfile: { userId: targetUserId }, type: 'OFFBOARDING', status: { in: ['PENDING_APPROVAL', 'IN_PROGRESS'] } }, include: { stages: { include: { tasks: { select: { required: true, kind: true, status: true } } } } } });
        if (activeOffboarding?.status === 'PENDING_APPROVAL') throw new ConflictException('Offboarding approval must be completed before employee account deactivation');
        const uncleared = activeOffboarding?.stages.flatMap(({ tasks }) => tasks).some((task) => task.required && task.kind !== 'IT_ACCESS' && !['COMPLETED', 'NOT_APPLICABLE'].includes(task.status));
        if (uncleared) throw new ConflictException('Complete required offboarding clearance tasks before employee account deactivation');
      }
      const result = await tx.organizationMembership.updateMany({ where: { id: membership.id, isActive: membership.isActive }, data: { isActive: active } });
      if (result.count !== 1) throw new ConflictException('Account access changed concurrently. Refresh and retry.');
      if (!active) {
        await tx.session.updateMany({ where: { userId: targetUserId, organizationId, revokedAt: null }, data: { revokedAt: now } });
        await tx.organizationInvitation.updateMany({ where: { organizationId, email: membership.user.email, status: 'PENDING' }, data: { status: 'REVOKED', revokedAt: now } });
      }
      await tx.auditLog.create({ data: { userId: actor.sub, organizationId, action: active ? 'account_access.activate' : 'account_access.deactivate', entityType: 'OrganizationMembership', entityId: membership.id, newValues: { targetUserId, active, reason: active ? null : reason!.trim() } as Prisma.InputJsonValue } });
    });
    if (!active) this.gateway.disconnectMembership(organizationId, targetUserId);
    return { changed: true, active };
  }

  history(actor: Actor, targetUserId?: string) {
    const organizationId = this.scope(actor);
    return this.prisma.accountAccessHistory.findMany({ where: { organizationId, ...(targetUserId ? { targetUserId } : {}) }, orderBy: { createdAt: 'desc' }, take: 250, include: { actorUser: { select: { firstName: true, lastName: true } }, targetUser: { select: { firstName: true, lastName: true, email: true } } } });
  }

  async setBlocked(actor: Actor, targetUserId: string, action: AccountAccessAction, reason?: string) {
    const organizationId = this.scope(actor);
    if (targetUserId === actor.sub) throw new ForbiddenException('You cannot change your own account access');
    const membership = await this.prisma.organizationMembership.findFirst({ where: { userId: targetUserId, organizationId, isActive: true }, include: { role: true, user: { select: { firstName: true, lastName: true } } } });
    if (!membership) throw new NotFoundException('Account not found in this organization');
    const targetRole = membership.role?.key;
    if (targetRole === 'org_admin' || (actor.role === 'hr_manager' && targetRole !== 'employee') || !['employee', 'hr_manager'].includes(targetRole ?? '')) throw new ForbiddenException('You cannot change this account access');
    if (action === AccountAccessAction.BLOCK && (!reason || reason.trim().length < 3)) throw new ConflictException('A reason is required to block an account');
    if (membership.accountAccessStatus === (action === AccountAccessAction.BLOCK ? AccountAccessStatus.BLOCKED : AccountAccessStatus.ACTIVE)) return { changed: false, status: membership.accountAccessStatus };

    const history = await this.prisma.$transaction(async (tx) => {
      if (action === AccountAccessAction.BLOCK) {
        const activeOffboarding = await tx.employeeLifecycleCase.findFirst({
          where: { organizationId, employeeProfile: { userId: targetUserId }, type: 'OFFBOARDING', status: { in: ['PENDING_APPROVAL', 'IN_PROGRESS'] } },
          include: { stages: { include: { tasks: { select: { required: true, kind: true, status: true } } } } },
        });
        if (activeOffboarding?.status === 'PENDING_APPROVAL') {
          throw new ConflictException('Offboarding approval must be completed before employee account deactivation');
        }
        const unclearedTasks = activeOffboarding?.stages.flatMap(({ tasks }) => tasks).filter((task) =>
          task.required && task.kind !== 'IT_ACCESS' && !['COMPLETED', 'NOT_APPLICABLE'].includes(task.status),
        ) ?? [];
        if (unclearedTasks.length) {
          throw new ConflictException('Complete required offboarding clearance tasks before employee account deactivation');
        }
      }
      const updated = await tx.organizationMembership.updateMany({ where: { id: membership.id, accountAccessStatus: membership.accountAccessStatus }, data: action === AccountAccessAction.BLOCK ? { accountAccessStatus: AccountAccessStatus.BLOCKED, blockedAt: new Date(), blockedById: actor.sub, blockingReason: reason!.trim() } : { accountAccessStatus: AccountAccessStatus.ACTIVE, blockedAt: null, blockedById: null, blockingReason: null } });
      if (updated.count !== 1) throw new ConflictException('Account access changed concurrently. Refresh and retry.');
      const entry = await tx.accountAccessHistory.create({ data: { organizationId, targetUserId, actorUserId: actor.sub, action, reason: action === AccountAccessAction.BLOCK ? reason!.trim() : null } });
      await tx.auditLog.create({ data: { userId: actor.sub, organizationId, action: `account_access.${action.toLowerCase()}`, entityType: 'OrganizationMembership', entityId: membership.id, newValues: { targetUserId, reason: action === AccountAccessAction.BLOCK ? reason!.trim() : null } as Prisma.InputJsonValue } });
      if (action === AccountAccessAction.BLOCK) await tx.session.updateMany({ where: { userId: targetUserId, organizationId, revokedAt: null }, data: { revokedAt: new Date() } });
      return entry;
    });

    if (action === AccountAccessAction.BLOCK) this.gateway.disconnectMembership(organizationId, targetUserId);
    const recipients = await this.prisma.organizationMembership.findMany({ where: { organizationId, isActive: true, accountAccessStatus: 'ACTIVE', userId: { notIn: [actor.sub, targetUserId] }, role: { key: { in: ['org_admin', 'hr_manager'] } } }, select: { userId: true } });
    await this.notifications.createForRecipients(recipients.map(({ userId }) => ({ organizationId, recipientUserId: userId, eventKey: `account-access:${history.id}:${action}`, eventType: `ACCOUNT_${action}`, title: `Employee account ${action === AccountAccessAction.BLOCK ? 'blocked' : 'unblocked'}`, message: `${membership.user.firstName} ${membership.user.lastName}'s organization access was ${action === AccountAccessAction.BLOCK ? 'blocked' : 'restored'}.`, relatedEntityType: 'OrganizationMembership', relatedEntityId: membership.id })));
    return { changed: true, status: action === AccountAccessAction.BLOCK ? AccountAccessStatus.BLOCKED : AccountAccessStatus.ACTIVE };
  }
}
