import { apiFetch } from '@/lib/http';

export type LeaveType = {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  paid: boolean;
  annualEntitlementDays: number;
  carryForwardDays: number;
  maxConsecutiveDays?: number | null;
  advanceNoticeDays: number;
  requiresDocument: boolean;
  isActive: boolean;
  usage?: { applications: number; balances: number };
  policies?: LeavePolicy[];
};

export type LeavePolicy = {
  id: string;
  effectiveFrom: string;
  annualEntitlementDays: number;
  accrualFrequency: 'NONE' | 'ANNUAL' | 'MONTHLY';
  monthlyAccrualPostingDay: number | null;
  annualAccrualMonth: number | null;
  annualAccrualDay: number | null;
  joinerProrationRule: 'NONE' | 'DAILY' | 'MONTHLY';
  exitProrationRule: 'NONE' | 'DAILY' | 'MONTHLY';
  prorationRounding: 'DOWN' | 'NEAREST' | 'UP';
  effectiveDateRule: 'ON_EFFECTIVE_DATE' | 'NEXT_MONTH';
  carryForwardEligible: boolean;
  carryForwardCapDays: number;
  carryForwardExpiryMonths: number | null;
  dayCountingMode: 'CALENDAR_DAYS' | 'BUSINESS_DAYS';
  countWeekends: boolean;
  countWeeklyOffs: boolean;
  countHolidays: boolean;
  weeklyOffDays: number[];
  partialDayAllowed: boolean;
};

export type LeaveBalance = {
  id: string;
  organizationId: string;
  employeeProfileId: string;
  leaveTypeId: string;
  leavePolicyId?: string | null;
  periodStart: string;
  periodEnd: string;
  entitlementDays: number;
  annualEntitlementDays?: number;
  accruedDays: number;
  usedDays: number;
  pendingDays: number;
  requestableDays?: number;
  adjustmentDays: number;
  openingBalanceDays?: number;
  availableDays: number | null;
  carryForwardDays?: number;
  carryForwardExpiresAt?: string | null;
  carryForwardLots?: Array<{ grantDays: number; remainingDays: number; expiresAt: string }>;
  balanceValid?: boolean;
  balanceIssue?: string | null;
  reconciliationDiagnostic?: {
    reportedAvailableDays: number; calculatedAvailableDays: number; matchesReported: boolean; sourceVerified: boolean;
    status: 'RECONCILED' | 'MISMATCH' | 'UNRESOLVED_SOURCE_DATA'; formula: string;
    sourceRecordIds: Partial<Record<'policy' | 'opening' | 'accrual' | 'carryForward' | 'consumption' | 'pending' | 'adjustment', string[]>>;
    components: Record<string, number>;
  };
  leaveType?: { id: string; name: string; code: string; paid: boolean };
  employeeProfile?: { id: string; employeeId: string; user?: { firstName: string; lastName: string; email: string } };
};

export type DepartmentLeavePolicy = {
  id: string;
  departmentId: string;
  leaveTypeId: string;
  year: number;
  entitlementDays: number;
  department: { id: string; name: string };
  leaveType: { id: string; name: string; code: string };
};

export type LeaveApproval = {
  id: string;
  approverId: string;
  level: number;
  status: string;
  comment?: string | null;
  actedAt?: string | null;
};

export type LeaveApplication = {
  id: string;
  organizationId: string;
  employeeProfileId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  halfDayPeriod: string;
  daysRequested: number;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  submittedAt: string;
  reviewedById?: string | null;
  reviewedAt?: string | null;
  reviewComment?: string | null;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  leavePolicy?: Partial<LeavePolicy> | null;
  balance?: { availableDays: number | null; requestableDays?: number; usedDays?: number; pendingDays?: number; balanceValid: boolean; balanceIssue?: string | null };
  leaveType?: { id: string; code: string; name: string; paid: boolean };
  employeeProfile?: { id: string; employeeId: string; user?: { firstName: string; lastName: string; email: string } };
  approvals?: LeaveApproval[];
};

export type Paginated<T> = { data: T[]; meta: { page: number; pageSize: number; total: number; totalPages: number } };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      message = body?.message ?? body?.error ?? message;
    } catch {}
    throw new Error(Array.isArray(message) ? message.join(', ') : message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function fetchLeaveTypes(params: Record<string, string | number | boolean | undefined> = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== '' && v !== null) search.set(k, String(v));
  });
  return request<Paginated<LeaveType>>(`/leave/types?${search.toString()}`);
}

export async function createLeaveType(payload: Record<string, unknown>) {
  return request<LeaveType>('/leave/types', { method: 'POST', body: JSON.stringify(payload) });
}

export async function updateLeaveType(id: string, payload: Record<string, unknown>) {
  return request<LeaveType>(`/leave/types/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export async function createLeavePolicy(id: string, payload: Omit<LeavePolicy, 'id'>) {
  const result = await apiFetch(`/leave/types/${id}/policies`, { method: 'POST', body: JSON.stringify(payload) });
  if (!result.ok) throw new Error('Could not save leave policy.');
  return result.json() as Promise<LeavePolicy>;
}

export async function deleteLeaveType(id: string) {
  return request<{ deleted: boolean; id: string }>(`/leave/types/${id}/delete`, { method: 'PATCH' });
}

export async function fetchBalances(params: Record<string, string | number | undefined> = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== '' && v !== null) search.set(k, String(v));
  });
  return request<Paginated<LeaveBalance>>(`/leave/balances?${search.toString()}`);
}

export async function fetchEmployeeBalances(employeeId: string) {
  return request<Paginated<LeaveBalance>>(`/leave/balances/${employeeId}`);
}

export async function fetchMyBalances() {
  return request<Paginated<LeaveBalance>>('/leave/balances/mine');
}

export async function adjustBalance(payload: Record<string, unknown>) {
  return request<LeaveBalance>('/leave/balances/adjust', { method: 'POST', body: JSON.stringify(payload) });
}

export async function reviewBalanceReconciliation(balanceId: string) {
  return request<{ balance: LeaveBalance; eligiblePolicies: LeavePolicy[]; reconciliationHistory: Array<{ userId: string | null; createdAt: string; oldValues: unknown; newValues: unknown }>; alreadyReconciled: boolean; blockers: string[] }>(`/leave/balances/reconciliation/${balanceId}`);
}

export async function reconcileBalance(payload: { balanceId: string; leavePolicyId: string; openingBalanceDays: number }) {
  return request<{ balanceId: string; leavePolicyId: string; openingBalanceDays: number; calculation: { availableDays: number } }>('/leave/balances/reconciliation', { method: 'POST', body: JSON.stringify(payload) });
}

export async function previewBalanceReconciliation(payload: { balanceId: string; leavePolicyId: string; openingBalanceDays: number }) {
  return request<{ calculation: { availableDays: number }; components: Record<string, number> }>('/leave/balances/reconciliation/preview', { method: 'POST', body: JSON.stringify(payload) });
}

export async function fetchDepartmentLeavePolicies(year: number) {
  return request<DepartmentLeavePolicy[]>(`/leave/department-policies?year=${year}`);
}

export async function setDepartmentLeavePolicy(payload: { departmentId: string; leaveTypeId: string; year: number; entitlementDays: number }) {
  return request<DepartmentLeavePolicy>('/leave/department-policies', { method: 'POST', body: JSON.stringify(payload) });
}

export async function fetchApplications(params: Record<string, string | number | undefined> = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== '' && v !== null) search.set(k, String(v));
  });
  return request<Paginated<LeaveApplication>>(`/leave/applications?${search.toString()}`);
}

export async function fetchMyApplications(params: Record<string, string | number | undefined> = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => { if (value !== undefined && value !== '' && value !== null) search.set(key, String(value)); });
  return request<Paginated<LeaveApplication>>(`/leave/applications/mine?${search.toString()}`);
}

export async function fetchApplication(id: string) {
  return request<LeaveApplication>(`/leave/applications/${id}`);
}

export async function createApplication(payload: Record<string, unknown>) {
  return request<LeaveApplication>('/leave/applications', { method: 'POST', body: JSON.stringify(payload) });
}

export async function fetchPendingApprovals() {
  return request<LeaveApproval & { leaveApplication: LeaveApplication }[]>('/leave/approvals/pending');
}

export async function approveApplication(id: string, comment?: string) {
  return request<LeaveApplication>(`/leave/applications/${id}/approve`, { method: 'POST', body: JSON.stringify({ comment }) });
}

export async function rejectApplication(id: string, reason: string) {
  return request<LeaveApplication>(`/leave/applications/${id}/reject`, { method: 'POST', body: JSON.stringify({ reason }) });
}

export async function cancelApplication(id: string, reason?: string) {
  return request<LeaveApplication>(`/leave/applications/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) });
}
