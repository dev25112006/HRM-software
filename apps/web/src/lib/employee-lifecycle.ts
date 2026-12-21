import { apiFetch } from "@/lib/http";

export type LifecycleTask = {
  id: string;
  title: string;
  description?: string | null;
  kind: string;
  status: string;
  priority: string;
  required: boolean;
  dueAt?: string | null;
  assignedToId?: string | null;
  assignedTo?: { id: string; firstName: string; lastName: string } | null;
  relatedEntityType?: string | null;
  relatedEntityId?: string | null;
  comments?: Array<{
    id: string;
    body: string;
    createdAt: string;
    author: { firstName: string; lastName: string };
  }>;
  attachments?: Array<{
    id: string;
    filename: string;
    fileSize: number;
    createdAt: string;
  }>;
};

export type LifecycleStage = {
  id: string;
  key: string;
  title: string;
  sortOrder: number;
  status: string;
  tasks: LifecycleTask[];
};

export type LifecycleApproval = {
  id: string;
  step: string;
  status: string;
  assignedToId?: string | null;
  assignedTo?: { id: string; firstName: string; lastName: string } | null;
};

export type LifecycleCase = {
  id: string;
  type: string;
  status: string;
  title: string;
  managerApproverId?: string | null;
  reason?: string | null;
  separationType?: string | null;
  effectiveDate: string;
  lastWorkingDate?: string | null;
  progress: number;
  employeeProfile: {
    id: string;
    employeeId: string;
    userId: string;
    employmentStatus: string;
    department?: { id: string; name: string } | null;
    designation?: { id: string; name: string } | null;
    user: { firstName: string; lastName: string; email: string };
  };
  approvals: LifecycleApproval[];
  stages: LifecycleStage[];
  events?: Array<{
    id: string;
    action: string;
    message: string;
    createdAt: string;
    actor?: { firstName: string; lastName: string } | null;
  }>;
};

export type LifecycleEmployeeOption = {
  id: string;
  employeeId: string;
  hireDate: string;
  department?: { id: string; name: string } | null;
  designation?: { id: string; name: string } | null;
  user: { id: string; firstName: string; lastName: string; email: string };
};

export type LifecycleTemplate = {
  id: string;
  name: string;
  type: string;
  description?: string | null;
  isActive: boolean;
  definition: {
    stages: Array<{
      key: string;
      title: string;
      sortOrder: number;
      tasks: Array<{
        title: string;
        description?: string;
        kind: string;
        priority: string;
        required: boolean;
        dueDays?: number;
        assignee?: string;
      }>;
    }>;
  };
};

export type LifecycleDashboard = {
  total: number;
  pendingApproval: number;
  inProgress: number;
  completed: number;
  overdueTasks: number;
  recentCases: LifecycleCase[];
};

export async function lifecycleApi<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const response = await apiFetch(path, init);
  let body: unknown = null;
  try {
    body = await response.json();
  } catch (error) {
    if (response.ok && response.status !== 204) {
      throw new Error("The lifecycle API returned an invalid response.", {
        cause: error,
      });
    }
  }
  if (!response.ok) {
    const message =
      typeof body === "object" && body !== null && "message" in body
        ? (body as { message?: unknown }).message
        : undefined;
    throw new Error(
      typeof message === "string"
        ? message
        : `Request failed (${response.status})`,
    );
  }
  return body as T;
}

export function lifecycleStatusLabel(status: string) {
  return status
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function lifecycleDate(value?: string | null) {
  if (!value) return "Not set";
  return new Date(value).toLocaleDateString();
}
