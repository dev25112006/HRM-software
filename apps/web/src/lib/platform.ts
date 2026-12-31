import { apiFetch } from '@/lib/http';

export type PlatformUser = { id: string; email: string; firstName: string; lastName: string; platformPermissions: string[] };
export type PlatformOrganization = { id: string; name: string; email?: string | null; slug: string; status: 'PENDING_PROVISIONING' | 'ACTIVE' | 'SUSPENDED' | 'CLOSED'; createdAt: string; updatedAt: string; tenantSubscription?: { billingCurrency?: string | null; price?: { currency: string } | null; plan?: { id: string; key: string; name: string } | null } | null; _count?: { memberships: number; employeeProfiles: number } };
export type PlatformOrganizationLeaveTypes = { organization: { id: string; name: string }; data: Array<{ id: string; code: string; name: string; description?: string | null; paid: boolean; annualEntitlementDays: number; carryForwardDays: number; maxConsecutiveDays?: number | null; advanceNoticeDays: number; requiresDocument: boolean; isActive: boolean; usage: { applications: number; balances: number } }> };
export type PlatformOverview = {
  totalOrganizations: number; activeOrganizations: number; suspendedOrganizations: number;
  totalUsers: number; totalEmployees: number; activeSubscriptions: number; trialSubscriptions: number;
  expiredSubscriptions: number; expiringSubscriptions: number; availablePlans: number;
  pendingPayments: number; successfulPayments: number; failedPayments: number; verifiedRevenueMinor: number;
  verifiedRevenueByCurrency?: Array<{ currency: string; amountMinor: number }>;
  invitations?: { pending: number; failedEmail: number };
  systemStatus?: { smtpEmail: 'ACTIVE' | 'BLOCKED'; payuGateway: 'CONFIGURED' | 'NOT_CONFIGURED' };
  planDistribution: Array<{ id?: string; key: string; name: string; count: number }>;
  recentOrganizations: PlatformOrganization[];
  recentSubscriptions: Array<{ id: string; status: string; updatedAt: string; trialEndsAt?: string | null; endsAt?: string | null; organization: { id: string; name: string }; plan: { key: string; name: string }; price?: { billingInterval: string; amountMinor: number; currency: string } | null }>;
  recentPayments: Array<{ providerPaymentId: string; provider: string; status: string; amountMinor: number; currency: string; createdAt: string; verifiedAt?: string | null; order: { organizationName: string; ownerEmail: string; planSnapshot: unknown } }>;
  recentActivities: PlatformAuditLog[];
  monthlyMetrics: Array<{ month: string; organizations: number; subscriptions: number; users: number; verifiedPayments: number; revenueMinor: number }>;
};
export type PlatformInvitation = { id: string; organizationId: string; email: string; roleId?: string | null; status: string; expiresAt: string; redeemedAt?: string | null; revokedAt?: string | null; createdAt: string; organization?: { id: string; name: string; slug: string }; role?: { id: string; name: string; key: string } | null; invitationToken?: string };
export type PlatformInvitationDelivery = { lastEmailAttemptAt?: string | null; deliveryStatus?: string; deliveryFailureReason?: string | null; deliveryFailureMessage?: string | null; deliveredAt?: string | null };
export type PaidProvisioning = {
  id: string; status: string; primaryAdminUserId?: string | null;
  order: { id: string; organizationName: string; ownerName: string; ownerEmail: string; amountMinor: number; currency: string; plan: { id: string; key: string; name: string }; payments: Array<{ provider: string; verifiedAt: string }> ; emailAttempts?: Array<{ kind: string; status: string; createdAt: string; sentAt?: string | null }> };
  organization: PlatformOrganization & { tenantSubscription?: { plan: { id: string; key: string; name: string } } | null };
  primaryAdmin?: { id: string; email: string; firstName: string; lastName: string } | null;
};
export type PlatformDemoRequest = { id: string; name: string; email: string; company: string; phone?: string | null; message?: string | null; status: string; createdAt: string };
export type PlatformPlan = { id: string; key: string; name: string; description?: string | null; isActive: boolean; entitlements?: Record<string, unknown> | null; product?: { slug: string; name: string; isActive: boolean } | null; prices?: Array<{ id: string; billingInterval: 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY' | 'ONE_TIME'; pricingKind?: 'BASE' | 'ADD_ON' | 'LEGACY_FLAT'; amountMinor: number; currency: string; version: number; isActive?: boolean }> };
export type PlanModuleOption = { key: string; label: string };
export type PlatformSubscription = { id: string; organizationId: string; billingCountry?: string | null; billingCurrency?: string | null; scheduledEmployeeCapacity?: number | null; scheduledEmployeeCapacityAt?: string | null; scheduledEmployeeCapacityCancelledAt?: string | null; planId: string; priceId?: string | null; status: string; startsAt: string; endsAt?: string | null; trialEndsAt?: string | null; plan?: PlatformPlan; price?: { id: string; billingInterval: 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY' | 'ONE_TIME'; amountMinor: number; currency: string } | null; scheduledChange?: { targetPlanName: string; effectiveAt: string; seatLimit: number | null; employeeLimit?: number | null; billingInterval?: 'MONTHLY' | 'YEARLY' } | null; usage?: { registeredUsers: number; employeeCount?: number; billableEmployeeCount?: number; additionalEmployeeCapacity?: number; activeEmployees?: number; baseEmployeeCapacity?: number; purchasedAdditionalEmployeeCapacity?: number; totalEmployeeCapacity?: number; seatLimit: number | null; employeeLimit: number | null; availableSeats: number | null; availableEmployees: number | null; flatMonthlyFeeMinor: number | null; perUserMonthlyFeeMinor: number; billingInterval: 'MONTHLY' | 'YEARLY' | null; billingTotalMinor: number | null; monthlyTotalMinor: number | null } ; payments?: Array<{ id: string; provider: string; providerPaymentId: string; status: string; amountMinor: number; currency: string; verifiedAt?: string | null; createdAt: string }>; events?: Array<{ id: string; action: string; oldValues?: Record<string, unknown> | null; newValues?: Record<string, unknown> | null; createdAt: string; actor?: { firstName: string; lastName: string } | null }>; redemptions?: Array<{ id: string; status: string; discountMinor: number; originalTotalMinor: number; finalTotalMinor: number; confirmedAt?: string | null; reservationExpiresAt?: string | null; createdAt: string; discount: { id: string; name: string; code: string; isFoundingOffer: boolean; discountType: string; value: number; currency?: string | null }; order: { id: string; status: string; amountMinor: number; currency: string; discountCode?: string | null; discountMinor: number } }> };
export type PlatformAuditLog = { id: string; userId?: string | null; organizationId?: string | null; action: string; entityType: string; entityId: string; createdAt: string; ipAddress?: string | null; oldValues?: unknown; newValues?: unknown; metadata?: unknown; user?: { email: string; firstName?: string; lastName?: string } | null; organization?: { name: string; slug: string } | null };
export type Paginated<T> = { data: T[]; meta: { page: number; pageSize: number; total: number; totalPages: number } };
export type PlatformSubscriptionOverviewRow = {
  organization: PlatformOrganization;
  subscription: PlatformSubscription | null;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try { const body = await res.json(); message = body?.message ?? body?.error ?? message; } catch {}
    const error = new Error(Array.isArray(message) ? message.join(', ') : message) as Error & { status: number };
    error.status = res.status;
    throw error;
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function fetchPlatformMe() { return request<PlatformUser>('/platform/me'); }
export async function fetchPlatformOverview() { return request<PlatformOverview>('/platform/overview'); }
export type PlatformOrganizationsPage = Paginated<PlatformOrganization>;

export async function fetchPlatformOrganizations(params: Record<string, string | number | undefined> = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== '' && v !== null) search.set(k, String(v)); });
  return request<PlatformOrganizationsPage>(`/platform/organizations?${search.toString()}`);
}

export async function fetchPlatformSubscriptions(params: Record<string, string | number | undefined> = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => { if (value !== undefined && value !== '' && value !== null) search.set(key, String(value)); });
  return request<Paginated<PlatformSubscriptionOverviewRow>>(`/platform/subscriptions?${search.toString()}`);
}
export async function fetchPlatformOrganization(id: string) { return request<PlatformOrganization>(`/platform/organizations/${id}`); }
export async function createManualWorkspace(payload: Record<string, unknown>) { return request<{ organization: Pick<PlatformOrganization, 'id' | 'name' | 'slug' | 'status'>; subscription: { status: string; planId: string; priceId?: string | null; trialEndsAt?: string | null }; invitation: { email: string; expiresAt: string }; emailDelivery: { status: string; sent: boolean } }>('/platform/organizations/manual', { method: 'POST', body: JSON.stringify(payload) }); }
export async function resendManualAdminInvitation(id: string) { return request<{ invitation: { email: string; expiresAt: string }; emailDelivery: { status: string; sent: boolean } }>(`/platform/organizations/${encodeURIComponent(id)}/admin-invitation/resend`, { method: 'POST' }); }
export async function fetchPlatformOrganizationLeaveTypes(id: string) { return request<PlatformOrganizationLeaveTypes>(`/platform/organizations/${id}/leave-types`); }
export async function updateOrganizationStatus(id: string, status: string) { return request<PlatformOrganization>(`/platform/organizations/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }); }
export async function deletePlatformOrganization(id: string) { return request<{ deleted: true; organizationId: string; name: string; slug: string }>(`/platform/organizations/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
export async function fetchPaidProvisioning() { return request<PaidProvisioning[]>('/platform/provisioning/pending'); }
export async function createProvisionedAdmin(orderId: string, payload: Record<string, unknown>) { return request<{ organizationId: string; admin: { id: string; email: string; firstName: string; lastName: string }; emailDelivery: { status: string; sent: boolean } }>(`/platform/provisioning/${encodeURIComponent(orderId)}/create-admin`, { method: 'POST', body: JSON.stringify(payload) }); }
export async function resendProvisionedAdminCredentials(orderId: string, payload: Record<string, unknown> = {}) { return request<{ organizationId: string; emailDelivery: { status: string; sent: boolean } }>(`/platform/provisioning/${encodeURIComponent(orderId)}/resend-credentials`, { method: 'POST', body: JSON.stringify(payload) }); }
export async function fetchPlatformInvitations(organizationId?: string) {
  const q = organizationId ? `?organizationId=${encodeURIComponent(organizationId)}` : '';
  return request<Array<PlatformInvitation & PlatformInvitationDelivery>>(`/platform/invitations${q}`);
}
export async function createPlatformInvitation(payload: Record<string, unknown>) { return request<PlatformInvitation>('/platform/invitations', { method: 'POST', body: JSON.stringify(payload) }); }
export async function revokePlatformInvitation(id: string, reason?: string) { return request<PlatformInvitation>(`/platform/invitations/${id}/revoke`, { method: 'POST', body: JSON.stringify({ reason }) }); }
export async function issuePlatformInvitationLink(id: string) { return request<{ invitationId: string; expiresAt: string; activationUrl: string }>(`/platform/invitations/${encodeURIComponent(id)}/issue-link`, { method: 'POST' }); }
export async function reinviteOrganizationUser(id: string) { return request<{ invitationId: string; expiresAt: string; activationUrl: string; emailDelivery: { status: string } }>(`/platform/invitations/${encodeURIComponent(id)}/reinvite`, { method: 'POST' }); }
export async function resetOrganizationInvitationOwner(id: string) { return request<{ accepted: boolean }>(`/platform/invitations/${encodeURIComponent(id)}/reset-owner-password`, { method: 'POST' }); }
export async function resendPlatformInvitation(id: string) { return request<{ invitationId: string; expiresAt: string; emailDelivery: { status: string; notificationId: string } }>(`/platform/invitations/${encodeURIComponent(id)}/resend`, { method: 'POST' }); }

export type PlatformAdminInvitation = { id: string; email: string; platformRoleId: string; status: string; expiresAt: string; redeemedAt?: string | null; revokedAt?: string | null; createdAt: string; platformRole?: { id: string; key: string; name: string } | null; invitationToken?: string };
export async function fetchPlatformAdminInvitations(params: Record<string, string | number | undefined> = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== '' && v !== null) search.set(k, String(v)); });
  return request<{ data: PlatformAdminInvitation[]; meta: { page: number; pageSize: number; total: number; totalPages: number } }>(`/platform/admin-invitations?${search.toString()}`);
}
export async function createPlatformAdminInvitation(payload: Record<string, unknown>) { return request<PlatformAdminInvitation>('/platform/admin-invitations', { method: 'POST', body: JSON.stringify(payload) }); }
export async function revokePlatformAdminInvitation(id: string, reason?: string) { return request<PlatformAdminInvitation>(`/platform/admin-invitations/${id}/revoke`, { method: 'POST', body: JSON.stringify({ reason }) }); }
export async function validatePlatformAdminInvitation(token: string) { return request<{ email: string; role: { id: string; key: string; name: string }; expiresAt: string }>('/public/platform-admin-invitations/validate', { method: 'POST', body: JSON.stringify({ token }) }); }
export async function acceptPlatformAdminInvitation(payload: { token: string; password: string; confirmPassword?: string; firstName?: string; lastName?: string }) { return request<{ id: string; email: string }>('/public/platform-admin-invitations/accept', { method: 'POST', body: JSON.stringify(payload) }); }

export async function fetchPlatformRoles() { return request<{ id: string; key: string; name: string }[]>('/platform/roles'); }

export type PlatformUserRecord = { id: string; email: string; firstName: string; lastName: string; phone?: string | null; avatarUrl?: string | null; timeZone: string; locale: string; isActive: boolean; lastLoginAt?: string | null; createdAt: string; updatedAt: string; platformRoleId?: string | null; platformRole?: { id: string; key: string; name: string; scope: string } | null };
export async function fetchPlatformUsers(params: Record<string, string | number | undefined> = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== '' && v !== null) search.set(k, String(v)); });
  return request<{ data: PlatformUserRecord[]; meta: { page: number; pageSize: number; total: number; totalPages: number } }>(`/platform/users?${search.toString()}`);
}
export async function fetchPlatformUser(id: string) { return request<PlatformUserRecord>(`/platform/users/${id}`); }
export async function updatePlatformUser(id: string, payload: Record<string, unknown>) { return request<PlatformUserRecord>(`/platform/users/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }); }
export async function updatePlatformUserStatus(id: string, isActive: boolean) { return request<PlatformUserRecord>(`/platform/users/${id}/status`, { method: 'PATCH', body: JSON.stringify({ isActive }) }); }
export async function resetPlatformUserPassword(id: string) { return request<{ accepted: boolean }>(`/platform/users/${encodeURIComponent(id)}/password-reset`, { method: 'POST' }); }

export async function fetchPublicPlans() { return request<PlatformPlan[]>('/public/plans'); }
export async function submitDemoRequest(payload: Record<string, unknown>) { return request<PlatformDemoRequest>('/public/demo-requests', { method: 'POST', body: JSON.stringify(payload) }); }

export async function fetchPlans() { return request<PlatformPlan[]>('/platform/plans'); }
export async function fetchPlanModules() { return request<PlanModuleOption[]>('/platform/plans/modules'); }
export async function createPlan(payload: Record<string, unknown>) { return request<PlatformPlan>('/platform/plans', { method: 'POST', body: JSON.stringify(payload) }); }
export async function updatePlan(id: string, payload: Record<string, unknown>) { return request<PlatformPlan>(`/platform/plans/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }); }
export async function fetchOrganizationSubscription(id: string) { return request<PlatformSubscription>(`/platform/organizations/${id}/subscription`); }
export async function assignSubscription(id: string, payload: Record<string, unknown>) { return request<PlatformSubscription>(`/platform/organizations/${id}/subscription`, { method: 'POST', body: JSON.stringify(payload) }); }
export async function updateSubscriptionStatus(id: string, status: string) { return request<PlatformSubscription>(`/platform/organizations/${id}/subscription/status`, { method: 'PATCH', body: JSON.stringify({ status }) }); }
export async function scheduleEmployeeCapacityReduction(id: string, quantity: number) { return request<Record<string, unknown>>(`/subscriptions/${id}/employee-capacity/schedule`, { method: 'POST', body: JSON.stringify({ quantity }) }); }
export async function cancelEmployeeCapacityReduction(id: string) { return request<Record<string, unknown>>(`/subscriptions/${id}/employee-capacity/cancel`, { method: 'POST' }); }
export async function fetchAuditLogs(params: Record<string, string | number | undefined> = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== '' && v !== null) search.set(k, String(v)); });
  return request<Paginated<PlatformAuditLog>>(`/platform/audit-logs?${search.toString()}`);
}
