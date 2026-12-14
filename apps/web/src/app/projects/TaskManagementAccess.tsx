'use client';

import { useState } from 'react';
import { TaskDetailsPanel } from './TaskDetailsPanel';

type Task = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  dueDate: string | null;
  startDate: string | null;
  estimatedHours: string | null;
  assignees: Array<{ user: { id: string; firstName: string; lastName: string } }>;
  comments: Array<{ id: string; body: string; createdAt: string; author: { firstName: string; lastName: string } }>;
  attachments: Array<{ id: string; fileName: string; mimeType: string; fileSize: number; uploadedById: string; createdAt: string }>;
};
type Project = {
  id: string;
  code: string;
  name: string;
  managerId: string | null;
  members: Array<{ user: { id: string; firstName: string; lastName: string } }>;
  tasks: Task[];
  activity?: Array<{ id: string; entityId: string; action: string; createdAt: string; user: { firstName: string; lastName: string } | null }>;
};

export function TaskManagementAccess({ project, userId, canManage, onReload }: {
  project: Project;
  userId?: string;
  canManage: boolean;
  onReload: () => Promise<unknown>;
}) {
  const [selected, setSelected] = useState<Task | null>(null);
  if (!project.tasks.length) return null;
  return <>
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h2 className="font-semibold">Task management</h2><p className="mt-1 text-sm text-muted-foreground">Open a task to edit its details, assignments, status, discussion, and private attachments.</p></div>
      </div>
      <ul className="mt-3 divide-y divide-border">
        {project.tasks.map((task) => <li key={task.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0"><p className="truncate font-medium">{task.title}</p><p className="text-xs text-muted-foreground">{task.status.replaceAll('_', ' ')} · {task.priority} · {task.assignees.map(({ user }) => user.firstName).join(', ') || 'Unassigned'}</p></div>
          <button type="button" onClick={() => setSelected(task)} className="rounded-lg border border-border px-3 py-2 text-sm font-semibold hover:bg-muted">Open task</button>
        </li>)}
      </ul>
    </section>
    {selected && <TaskDetailsPanel task={selected} project={project} currentUserId={userId} canEdit={canManage || project.managerId === userId} canChangeStatus={selected.assignees.some(({ user }) => user.id === userId)} canInteract={canManage || project.managerId === userId || project.members.some(({ user }) => user.id === userId) || selected.assignees.some(({ user }) => user.id === userId)} onClose={() => setSelected(null)} onReload={onReload} />}
  </>;
}
