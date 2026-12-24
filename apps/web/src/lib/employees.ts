import { apiFetch } from '@/lib/http';

export type EmploymentStatus = 'ACTIVE' | 'PROBATION' | 'LEAVE_WITHOUT_PAY' | 'NOTICE_PERIOD' | 'TERMINATED' | 'RESIGNED' | 'RETIRED' | 'INACTIVE';
export type EmploymentType = 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERN' | 'SEASONAL' | 'TEMPORARY' | 'FREELANCER';

export interface EmployeeUser {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string | null;
  avatarUrl?: string | null;
}

export interface EmployeeDepartment {
  id: string;
  name: string;
}

export interface EmployeeDesignation {
  id: string;
  name: string;
}

export interface EmployeeBranch {
  id: string;
  name: string;
}

export interface Employee {
  id: string;
  employeeId: string;
  organizationId: string;
  userId: string;
  user: EmployeeUser;
  branchId?: string | null;
  branch?: EmployeeBranch | null;
  departmentId?: string | null;
  department?: EmployeeDepartment | null;
  designationId?: string | null;
  designation?: EmployeeDesignation | null;
  hireDate: string;
  employmentType: EmploymentType;
  employmentStatus: EmploymentStatus;
  managerId?: string | null;
  manager?: { id: string; employeeId: string; user?: { firstName: string; lastName: string } } | null;
  dateOfBirth?: string | null;
  gender?: string | null;
  nationality?: string | null;
  personalEmail?: string | null;
  profileDetails?: EmployeeProfileDetails | null;
  organization?: { id: string; name: string } | null;
  employeeRole?: string | null;
  workShift?: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeProfileDetails {
  personalEmail?: string | null;
  alternatePhone?: string | null;
  maritalStatus?: string | null;
  bloodGroup?: string | null;
  currentAddress?: string | null;
  permanentAddress?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  postalCode?: string | null;
  emergencyContactName?: string | null;
  emergencyContactRelationship?: string | null;
  emergencyContactPhone?: string | null;
  emergencyContactEmail?: string | null;
  probationEndDate?: string | null;
  confirmationDate?: string | null;
  workLocation?: string | null;
  businessUnit?: string | null;
  team?: string | null;
  costCenter?: string | null;
  employeeCategory?: string | null;
  noticePeriodDays?: number | null;
  contractStartDate?: string | null;
  contractEndDate?: string | null;
  exitDate?: string | null;
  exitReason?: string | null;
}

export type EmployeeProfileOptionCategory =
  | 'BUSINESS_UNIT'
  | 'TEAM'
  | 'WORK_LOCATION'
  | 'COST_CENTER'
  | 'EMPLOYEE_CATEGORY'
  | 'NATIONALITY'
  | 'MARITAL_STATUS';

export interface EmployeeProfileOption {
  id: string;
  category: EmployeeProfileOptionCategory;
  value: string;
}

export interface EmployeeListResponse {
  data: Employee[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

export interface EmployeeStats {
  total: number;
  active: number;
  onLeave: number;
  newJoiners: number;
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
      if (typeof body?.requestId === 'string') message = `${message} (reference: ${body.requestId})`;
    } catch {
      // ignore
    }
    throw new Error(Array.isArray(message) ? message.join(', ') : message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function fetchEmployees(params: Record<string, string | number | boolean | undefined>): Promise<EmployeeListResponse> {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== '' && value !== null) search.set(key, String(value));
  });
  return request<EmployeeListResponse>(`/employees?${search.toString()}`);
}

export async function fetchEmployee(id: string): Promise<Employee> {
  return request<Employee>(`/employees/${id}/profile`);
}

export async function fetchEmployeeProfileOptions(): Promise<EmployeeProfileOption[]> {
  return request<EmployeeProfileOption[]>('/employees/profile-options');
}

export async function createEmployeeProfileOption(
  category: EmployeeProfileOptionCategory,
  value: string,
): Promise<EmployeeProfileOption> {
  return request<EmployeeProfileOption>('/employees/profile-options', {
    method: 'POST',
    body: JSON.stringify({ category, value }),
  });
}

export async function fetchEmployeeStats(): Promise<EmployeeStats> {
  return request<EmployeeStats>('/employees/stats');
}

export const STANDARD_DEPARTMENTS = [
  'Operations',
  'Marketing',
  'Sales',
  'Finance & Accounting',
  'Human Resources (HR)',
  'Information Technology (IT)',
] as const;

const departmentAliases: Record<(typeof STANDARD_DEPARTMENTS)[number], string[]> = {
  Operations: ['operations'],
  Marketing: ['marketing'],
  Sales: ['sales'],
  'Finance & Accounting': ['finance & accounting', 'finance', 'accounting'],
  'Human Resources (HR)': ['human resources (hr)', 'human resources', 'hr'],
  'Information Technology (IT)': ['information technology (it)', 'information technology', 'it'],
};

/** Maps existing tenant-owned department IDs to the standard labels without changing stored rows. */
export function standardDepartmentOptions(rows: { id: string; name: string }[]): { id: string; name: string }[] {
  const normalizedRows = rows.map((row) => ({ ...row, normalized: row.name.trim().toLocaleLowerCase() }));
  return STANDARD_DEPARTMENTS.flatMap((name) => {
    const aliases = departmentAliases[name];
    const match = normalizedRows.find((row) => aliases.includes(row.normalized));
    return match ? [{ id: match.id, name }] : [];
  });
}

export async function fetchDepartments(): Promise<{ id: string; name: string }[]> {
  return standardDepartmentOptions(await request<{ id: string; name: string }[]>('/employees/departments'));
}

export async function fetchDepartmentOptions(): Promise<{ id: string; name: string }[]> {
  const response = await request<{ data: { id: string; name: string }[]; count: number; limit: number | null; reached: boolean }>('/settings/departments');
  if (!Array.isArray(response.data)) {
    throw new Error('The departments API returned an invalid response.');
  }
  return standardDepartmentOptions(response.data);
}

export async function createDepartment(name: string): Promise<{ id: string; name: string }> {
  return request<{ id: string; name: string }>('/settings/departments', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
}

export async function fetchBranches(): Promise<{ id: string; name: string }[]> {
  return request<{ id: string; name: string }[]>('/employees/branches');
}

export async function fetchDesignations(): Promise<{ id: string; name: string }[]> {
  return request<{ id: string; name: string }[]>('/employees/designations');
}

export async function createBranch(payload: { name: string; city?: string; country?: string }): Promise<{ id: string; name: string }> {
  return request<{ id: string; name: string }>('/employees/branches', { method: 'POST', body: JSON.stringify(payload) });
}

export async function createDesignation(payload: { name: string; departmentId?: string }): Promise<{ id: string; name: string }> {
  return request<{ id: string; name: string }>('/employees/designations', { method: 'POST', body: JSON.stringify(payload) });
}

export async function createEmployee(payload: Record<string, unknown>): Promise<Employee> {
  return request<Employee>('/employees', { method: 'POST', body: JSON.stringify(payload) });
}

export async function updateEmployee(id: string, payload: Record<string, unknown>): Promise<Employee> {
  return request<Employee>(`/employees/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export async function updateEmployeeStatus(id: string, status: EmploymentStatus, reason?: string): Promise<Employee> {
  return request<Employee>(`/employees/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status, ...(reason ? { reason } : {}) }) });
}

export async function archiveEmployee(id: string, reason: string): Promise<{ changed: boolean; archived: boolean }> {
  return request(`/employees/${id}/archive`, { method: 'POST', body: JSON.stringify({ reason }) });
}

export async function restoreEmployee(id: string): Promise<{ changed: boolean; archived: boolean; employmentStatus: EmploymentStatus }> {
  return request(`/employees/${id}/restore`, { method: 'POST' });
}

export async function deleteEmployeePermanently(id: string): Promise<{ deleted: true; fileCleanupPending: number }> {
  return request(`/employees/${id}`, { method: 'DELETE' });
}
