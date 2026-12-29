import { apiFetch } from '@/lib/http';

export type EngagementPostType = 'ANNOUNCEMENT' | 'COMPANY_NEWS' | 'TEAM_CELEBRATION';
export type EngagementPostStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export type EngagementAudienceType = 'ALL_EMPLOYEES' | 'SPECIFIC_EMPLOYEES' | 'DEPARTMENTS' | 'DESIGNATIONS' | 'ROLES' | 'CUSTOM';
export type EngagementAudience = { type: EngagementAudienceType; summary: string; employeeProfileIds: string[]; departmentIds: string[]; designationIds: string[]; roleIds: string[] };
export type EngagementAudienceOptions = {
  employees: { id: string; employeeId: string; name: string; department: { id: string; name: string } | null; designation: { id: string; name: string } | null }[];
  departments: { id: string; name: string }[];
  designations: { id: string; name: string; department: { name: string } | null }[];
  roles: { id: string; key: string; name: string }[];
};
export type EngagementPost = { id: string; type: EngagementPostType; status: EngagementPostStatus; audienceType?: EngagementAudienceType; audience?: EngagementAudience; title: string; content: string; publishAt: string | null; expiresAt: string | null; createdAt: string; createdBy: { firstName: string; lastName: string }; };
export type EngagementBirthday = { id: string; employeeName: string; department: string; date: string; daysUntil: number };
export type EngagementFeed = { data: EngagementPost[]; birthdays: EngagementBirthday[]; stats: { published: number; drafts: number; scheduled: number; archived: number }; meta: { page: number; pageSize: number; total: number; totalPages: number } };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof body === 'object' && body && 'message' in body ? (body as { message: unknown }).message : `Engagement request failed (${response.status})`;
    throw new Error(Array.isArray(message) ? message.join(', ') : String(message));
  }
  return body as T;
}

export function fetchEngagementFeed(params: { type?: string; status?: string; search?: string; limit?: number } = {}) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => { if (value !== undefined && value !== '') query.set(key, String(value)); });
  return request<EngagementFeed>(`/engagement${query.size ? `?${query}` : ''}`);
}

export function fetchEngagementAudienceOptions() { return request<EngagementAudienceOptions>('/engagement/audience-options'); }

export type EngagementPostInput = Pick<EngagementPost, 'type' | 'title' | 'content'> & { status: EngagementPostStatus; publishAt: string | null; expiresAt: string | null; audienceType: EngagementAudienceType; employeeProfileIds: string[]; departmentIds: string[]; designationIds: string[]; roleIds: string[] };
export function createEngagementPost(input: EngagementPostInput) { return request<EngagementPost>('/engagement', { method: 'POST', body: JSON.stringify(input) }); }
export function updateEngagementPost(id: string, input: EngagementPostInput) { return request<EngagementPost>(`/engagement/${id}`, { method: 'PATCH', body: JSON.stringify(input) }); }
export function archiveEngagementPost(id: string) { return request<{ archived: boolean }>(`/engagement/${id}`, { method: 'DELETE' }); }
export function sendBirthdayWish(employeeProfileId: string, message: string) { return request<{ sent: boolean; employee: string }>(`/engagement/birthdays/${encodeURIComponent(employeeProfileId)}/wish`, { method: 'POST', body: JSON.stringify({ message }) }); }
