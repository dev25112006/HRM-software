import { apiFetch } from '@/lib/http';

export type AttendanceStatus = 'PRESENT' | 'LATE' | 'ABSENT' | 'ON_LEAVE' | 'HALF_DAY' | 'EARLY_LEAVE';
export type AttendanceWorkLocation = 'OFFICE' | 'WFH' | 'REMOTE';

export interface AttendanceRecord {
  id: string;
  organizationId: string;
  employeeProfileId: string;
  shiftId?: string | null;
  date: string;
  checkInAt?: string | null;
  checkOutAt?: string | null;
  status: AttendanceStatus;
  workLocation: AttendanceWorkLocation;
  lateMinutes: number;
  actualWorkMinutes?: number | null;
  invalidRecord?: boolean;
  source: string;
  notes?: string | null;
  correctionReason?: string | null;
  employeeProfile?: {
    id: string;
    employeeId?: string;
    user?: { firstName: string; lastName: string; email: string };
    department?: { id: string; name: string } | null;
  };
  shift?: { id: string; name: string; startTime: string; endTime: string } | null;
  breaks?: Array<{ id: string; startedAt: string; endedAt: string | null; durationMinutes: number | null }>;
}

export interface MyAttendanceRecord {
  id: string;
  date: string;
  status: AttendanceStatus;
  workLocation?: AttendanceWorkLocation;
  checkInAt: string | null;
  checkOutAt: string | null;
  correctionReason?: string | null;
  lateMinutes: number;
  actualWorkMinutes: number | null;
  invalidRecord?: boolean;
  shift: { name: string; startTime: string; endTime: string } | null;
  breaks: Array<{ id: string; startedAt: string; endedAt: string | null; durationMinutes: number | null }>;
}

export interface AttendanceSummary {
  date: string;
  timeZone?: string;
  totalEmployees: number;
  totalRecords: number;
  present: number;
  late: number;
  absent: number;
  onLeave: number;
  halfDay: number;
  earlyLeave: number;
  notCheckedIn: number;
  incomplete?: number;
  notScheduled?: number;
  future?: number;
  unpaidLeaveDays?: number;
  halfDayLeaveCount?: number;
  attendanceDuringApprovedLeave?: number;
  total?: number;
  statusCounts?: Record<string, number>;
  workLocationCounts?: Record<AttendanceWorkLocation, number>;
}

export interface AttendanceRangeSummary {
  from: string;
  to: string;
  timeZone: string;
  summary: {
    total: number; totalEmployees: number; totalRecords: number; statusCounts: Record<string, number>; workLocationCounts: Record<AttendanceWorkLocation, number>;
    present: number; late: number; halfDay: number; earlyLeave: number; absent: number; onLeave: number;
    incomplete: number; notScheduled: number; future: number; totalProductiveMinutes: number;
    unpaidLeaveDays: number; halfDayLeaveCount: number;
  };
  days?: Array<{ date: string; summary: AttendanceSummary; classifications: Array<{ employeeProfileId: string; employeeId?: string; status: string; workLocation: AttendanceWorkLocation | null; eligible: boolean; invalidRecord: boolean; scheduledWorkday: boolean; sourceDetails: { attendanceRecordId?: string; attendanceSource?: string; correctionReason?: string | null; correctedById?: string | null; shiftId?: string | null; shiftAssignmentId?: string; shiftAssignmentIds?: string[]; leaveApplicationIds?: string[]; holidayIds?: string[]; issueType?: string; scheduleSource?: string; workdays?: number[] }; approvedLeavePaid?: boolean; approvedLeaveDays?: number }> }>;
}

export interface AdminAttendanceEmployee {
  id: string;
  employeeId: string;
  departmentId: string | null;
  user: { firstName: string; lastName: string; email: string };
  department: { id: string; name: string } | null;
  attendance: AttendanceRecord | null;
}

export interface AdminAttendanceRoster {
  date: string;
  organizationDate: string;
  timeZone: string;
  data: AdminAttendanceEmployee[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface AdminBulkAttendanceResult {
  action: 'PUNCH_IN' | 'PUNCH_OUT';
  departmentId: string | null;
  selected: number;
  updated: number;
  skipped: number;
  failed: number;
  results: Array<{ employeeId: string; id?: string; status: 'UPDATED' | 'SKIPPED' | 'FAILED'; reason?: string }>;
}

export interface Shift {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  crossesMidnight: boolean;
  gracePeriodMinutes: number;
  breakMinutes: number;
  workdays: number[];
  isActive: boolean;
}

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
    } catch {
      // ignore
    }
    throw new Error(Array.isArray(message) ? message.join(', ') : message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function fetchAttendance(params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== '' && value !== null) search.set(key, String(value));
  });
  return request<{ data: AttendanceRecord[]; meta: { page: number; pageSize: number; total: number; totalPages: number } }>(`/attendance?${search.toString()}`);
}

export async function fetchMyAttendanceHistory(params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== '' && value !== null) search.set(key, String(value));
  });
  return request<{ data: MyAttendanceRecord[]; meta: { page: number; pageSize: number; total: number; totalPages: number } }>(`/attendance/my/history?${search.toString()}`);
}

export async function fetchAttendanceSummary(date?: string) {
  const query = date ? `?date=${encodeURIComponent(date)}` : '';
  return request<AttendanceSummary>(`/attendance/summary${query}`);
}

export async function fetchMyAttendanceRangeSummary(from: string, to: string) {
  const query = new URLSearchParams({ dateFrom: from, dateTo: to });
  return request<AttendanceRangeSummary>(`/attendance/my/summary?${query}`);
}

export async function fetchAdminAttendanceRoster(params: { date?: string; departmentId?: string; search?: string; page?: number; pageSize?: number }) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => { if (value !== undefined && value !== '') search.set(key, String(value)); });
  return request<AdminAttendanceRoster>(`/attendance/admin/roster?${search.toString()}`);
}

export async function fetchAttendanceRequirements() {
  const response = await apiFetch('/attendance/requirements', { cache: 'no-store' });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body === 'object' && body && 'message' in body ? String((body as { message: unknown }).message) : 'Attendance policy could not be loaded.');
  return body as { requireLocation: boolean; allowAdminQuickPunchWithReason: boolean; geofenceRequired: boolean; maxGpsAccuracyMeters: number; allowImageUploadFallback: boolean; allowWfh: boolean; allowRemote: boolean; officeLocations: Array<{ id: string; name: string; latitude: number; longitude: number; allowedRadiusMeters: number }> };
}

export async function adminAttendancePunch(action: 'PUNCH_IN' | 'PUNCH_OUT', employeeId: string, reason: string) {
  return request<AttendanceRecord>(`/attendance/admin/${action === 'PUNCH_IN' ? 'punch-in' : 'punch-out'}`, { method: 'POST', body: JSON.stringify({ employeeId, reason }) });
}

export async function bulkAdminAttendance(action: 'PUNCH_IN' | 'PUNCH_OUT', payload: { employeeIds: string[]; departmentId?: string; reason: string }) {
  return request<AdminBulkAttendanceResult>(`/attendance/admin/bulk-punch-${action === 'PUNCH_IN' ? 'in' : 'out'}`, { method: 'POST', body: JSON.stringify(payload) });
}

export async function checkIn(payload: { employeeId?: string; source?: string; notes?: string; date?: string }) {
  return request<AttendanceRecord>('/attendance/check-in', { method: 'POST', body: JSON.stringify(payload) });
}

export async function checkOut(payload: { employeeId?: string; notes?: string }) {
  return request<AttendanceRecord>('/attendance/check-out', { method: 'POST', body: JSON.stringify(payload) });
}

export async function updateAttendance(id: string, payload: { status?: AttendanceStatus; checkInAt?: string; checkOutAt?: string; notes?: string; reason: string }) {
  return request<AttendanceRecord>(`/attendance/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export type AttendanceAuditEntry = { id: string; action: string; oldValues: Record<string, unknown> | null; newValues: Record<string, unknown> | null; createdAt: string; user: { firstName: string; lastName: string } | null };
export async function manualManageAttendance(payload: { employeeId: string; date: string; status: AttendanceStatus; workLocation?: AttendanceWorkLocation; checkInAt?: string; checkOutAt?: string; reason: string }) {
  return request<AttendanceRecord>('/attendance/admin/manual', { method: 'POST', body: JSON.stringify(payload) });
}
export async function fetchManualAttendanceAudit(id: string) { return request<AttendanceAuditEntry[]>(`/attendance/admin/${encodeURIComponent(id)}/history`); }

export type AttendanceRegularisation = {
  id: string; date: string; proposedCheckInAt: string | null; proposedCheckOutAt: string | null;
  reason: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; reviewNote: string | null;
  employeeProfile?: { employeeId: string; user: { firstName: string; lastName: string; email: string } };
};
export async function createAttendanceRegularisation(payload: { date: string; checkInAt?: string; checkOutAt?: string; reason: string }) {
  return request<AttendanceRegularisation>('/attendance/regularisation', { method: 'POST', body: JSON.stringify(payload) });
}
export async function fetchMyAttendanceRegularisations() { return request<AttendanceRegularisation[]>('/attendance/regularisation/me'); }
export async function fetchAttendanceRegularisations(status = 'PENDING') { return request<AttendanceRegularisation[]>(`/attendance/regularisation?status=${encodeURIComponent(status)}`); }
export async function reviewAttendanceRegularisation(id: string, decision: 'approve' | 'reject', note: string) {
  return request<AttendanceRegularisation>(`/attendance/regularisation/${encodeURIComponent(id)}/${decision}`, { method: 'POST', body: JSON.stringify({ note }) });
}
export type OvertimeRequest = { id: string; date: string; requestedMinutes: number; reason: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; reviewNote: string | null; employeeProfile?: { employeeId: string; user: { firstName: string; lastName: string } } };
export async function createOvertimeRequest(payload: { date: string; requestedMinutes: number; reason: string }) { return request<OvertimeRequest>('/attendance/overtime', { method: 'POST', body: JSON.stringify(payload) }); }
export async function fetchMyOvertimeRequests() { return request<OvertimeRequest[]>('/attendance/overtime/me'); }
export async function fetchOvertimeRequests(status = 'PENDING') { return request<OvertimeRequest[]>(`/attendance/overtime?status=${encodeURIComponent(status)}`); }
export async function reviewOvertimeRequest(id: string, decision: 'approve' | 'reject', note: string) { return request<OvertimeRequest>(`/attendance/overtime/${encodeURIComponent(id)}/${decision}`, { method: 'POST', body: JSON.stringify({ note }) }); }

export async function fetchShifts() {
  return request<Shift[]>('/attendance/shifts');
}

export async function createShift(payload: Partial<Shift>) {
  return request<Shift>('/attendance/shifts', { method: 'POST', body: JSON.stringify(payload) });
}

export async function updateShift(id: string, payload: Partial<Shift>) {
  return request<Shift>(`/attendance/shifts/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export async function assignShift(payload: { employeeId?: string; departmentId?: string; shiftId: string; effectiveFrom: string; effectiveTo?: string }) {
  return request<unknown>('/attendance/shift-assignments', { method: 'POST', body: JSON.stringify(payload) });
}
