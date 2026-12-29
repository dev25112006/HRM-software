'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { PROJECT_PRIORITIES, projectPriorityLabel } from '@/lib/project-priorities';
import { apiFetch, API_BASE_URL, refreshSession } from '@/lib/http';

type TaskAttachment = { id: string; fileName: string; mimeType: string; fileSize: number; uploadedById: string; createdAt: string };
type TaskComment = { id: string; body: string; createdAt: string; author: { firstName: string; lastName: string } };
type Task = { id: string; title: string; description: string | null; status: string; priority: string; dueDate: string | null; startDate: string | null; estimatedHours: string | number | null; assignees: Array<{ user: { id: string; firstName: string; lastName: string } }>; comments: TaskComment[]; attachments: TaskAttachment[] };
type TeamMember = { user: { id: string; firstName: string; lastName: string } };
type Activity = { id: string; entityId: string; action: string; createdAt: string; user: { firstName: string; lastName: string } | null };
type Project = { id: string; code: string; name: string; managerId: string | null; members: TeamMember[]; activity?: Activity[] };

const statuses = [['TODO', 'To do'], ['IN_PROGRESS', 'In progress'], ['IN_REVIEW', 'In review'], ['BLOCKED', 'Blocked'], ['COMPLETED', 'Completed']];
const priorities = PROJECT_PRIORITIES;

async function read<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body?.message === 'string' ? body.message : 'The request could not be completed.');
  return body as T;
}

function uploadWithProgress(taskId: string, file: File, onProgress: (value: number) => void, retried = false): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', `${API_BASE_URL}/projects/tasks/${encodeURIComponent(taskId)}/attachments`);
    request.withCredentials = true;
    request.setRequestHeader('Accept', 'application/json');
    request.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(Math.round(event.loaded * 100 / event.total)); };
    request.onerror = () => reject(new Error('Upload connection failed. Check your connection and try again.'));
    request.onload = () => {
      if (request.status === 401 && !retried) {
        void refreshSession().then((refreshed) => refreshed ? resolve(uploadWithProgress(taskId, file, onProgress, true)) : reject(new Error('Your session expired. Sign in again to upload this file.'))).catch(() => reject(new Error('Your session expired. Sign in again to upload this file.')));
        return;
      }
      if (request.status < 200 || request.status >= 300) {
        let message = `Upload failed (${request.status}).`;
        try { const body = JSON.parse(request.responseText) as { message?: string | string[] }; if (typeof body.message === 'string') message = body.message; else if (Array.isArray(body.message)) message = body.message.join(', '); } catch { /* Keep the status based message. */ }
        reject(new Error(message));
        return;
      }
      onProgress(100);
      resolve();
    };
    const data = new FormData();
    data.append('file', file);
    request.send(data);
  });
}

export function TaskDetailsPanel({ task: initialTask, project, currentUserId, canEdit, canChangeStatus, canInteract, onClose, onReload }: {
  task: Task;
  project: Project;
  currentUserId?: string;
  canEdit: boolean;
  canChangeStatus: boolean;
  canInteract: boolean;
  onClose: () => void;
  onReload: () => Promise<unknown>;
}) {
  const [task, setTask] = useState(initialTask);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [comment, setComment] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const [downloadingId, setDownloadingId] = useState('');
  const [removingId, setRemovingId] = useState('');
  const [form, setForm] = useState({ title: '', description: '', status: 'TODO', priority: 'MEDIUM', startDate: '', dueDate: '', estimatedHours: '', assigneeIds: [] as string[] });

  useEffect(() => {
    setTask(initialTask);
    setForm({ title: initialTask.title, description: initialTask.description ?? '', status: initialTask.status, priority: initialTask.priority, startDate: initialTask.startDate?.slice(0, 10) ?? '', dueDate: initialTask.dueDate?.slice(0, 10) ?? '', estimatedHours: initialTask.estimatedHours == null ? '' : String(initialTask.estimatedHours), assigneeIds: initialTask.assignees.map(({ user }) => user.id) });
  }, [initialTask]);

  const reload = async () => {
    await onReload();
    const updatedProject = await read<Project & { tasks: Task[] }>(await apiFetch(`/projects/${project.id}`));
    const updatedTask = updatedProject.tasks.find((item) => item.id === task.id);
    if (updatedTask) setTask(updatedTask);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setError(''); setMessage('');
    try {
      await read(await apiFetch(`/projects/tasks/${task.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, startDate: form.startDate || null, dueDate: form.dueDate || null, estimatedHours: form.estimatedHours === '' ? undefined : Number(form.estimatedHours), assigneeIds: form.assigneeIds }) }));
      await reload(); setEditing(false); setMessage('Task changes saved.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Task changes could not be saved.'); }
    finally { setSaving(false); }
  };

  const changeStatus = async (status: string) => {
    setError('');
    try { await read(await apiFetch(`/projects/tasks/${task.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) })); await reload(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Task status could not be changed.'); }
  };

  const addComment = async (event: FormEvent) => {
    event.preventDefault(); setError('');
    try { await read(await apiFetch(`/projects/tasks/${task.id}/comments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body: comment }) })); setComment(''); await reload(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Comment could not be posted.'); }
  };

  const upload = async (file?: File) => {
    if (!file) return;
    setUploading(true); setUploadProgress(0); setUploadError(''); setMessage('');
    try { await uploadWithProgress(task.id, file, setUploadProgress); await reload(); setMessage('Attachment uploaded.'); }
    catch (cause) { setUploadError(cause instanceof Error ? cause.message : 'Attachment upload failed.'); }
    finally { setUploading(false); }
  };

  const download = async (attachment: TaskAttachment) => {
    setDownloadingId(attachment.id); setError('');
    try {
      const response = await apiFetch(`/projects/tasks/${task.id}/attachments/${attachment.id}`);
      if (!response.ok) await read(response);
      const blob = await response.blob(); const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = attachment.fileName; document.body.appendChild(anchor); anchor.click(); anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Attachment download failed.'); }
    finally { setDownloadingId(''); }
  };

  const remove = async (attachment: TaskAttachment) => {
    if (!window.confirm(`Remove attachment “${attachment.fileName}”?`)) return;
    setRemovingId(attachment.id); setError('');
    try { await read(await apiFetch(`/projects/tasks/${task.id}/attachments/${attachment.id}`, { method: 'DELETE' })); await reload(); setMessage('Attachment removed.'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Attachment could not be removed.'); }
    finally { setRemovingId(''); }
  };

  const canStatus = canChangeStatus || canEdit;
  const canRemove = (attachment: TaskAttachment) => canEdit || attachment.uploadedById === currentUserId;
  const activity = project.activity?.filter((item) => item.entityId === task.id) ?? [];

  return <div className="fixed inset-0 z-50 flex items-stretch justify-end bg-slate-950/50" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <aside role="dialog" aria-modal="true" aria-labelledby="task-title" className="h-full w-full max-w-2xl overflow-y-auto bg-card p-5 shadow-2xl sm:p-7">
      <div className="flex items-start justify-between gap-4"><div><p className="text-xs uppercase text-muted-foreground">{project.code} · {task.priority}</p><h2 id="task-title" className="mt-1 text-2xl font-bold">{task.title}</h2><p className="mt-1 text-xs text-muted-foreground">{project.name}</p></div><button type="button" onClick={onClose} aria-label="Close task details" className="rounded-lg p-2 hover:bg-muted">×</button></div>
      {message && <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{message}</p>}
      {error && <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}

      <div className="mt-5 flex flex-wrap items-end gap-3 rounded-xl bg-muted/50 p-4">
        <label className="min-w-48 flex-1 text-sm font-medium">Status<select disabled={!canStatus} value={task.status} onChange={(event) => void changeStatus(event.target.value)} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3 disabled:opacity-60">{statuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <div className="text-sm"><p className="text-xs text-muted-foreground">Due date</p><p className="mt-2 font-medium">{task.dueDate ? new Date(task.dueDate).toLocaleDateString() : 'Not set'}</p></div>
        {canEdit && <button type="button" onClick={() => { setEditing((value) => !value); setError(''); }} className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700">{editing ? 'Cancel edit' : 'Edit task'}</button>}
      </div>

      {editing && <form onSubmit={(event) => void save(event)} className="mt-4 grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2">
        <label className="text-sm font-medium sm:col-span-2">Task title<input required maxLength={200} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label>
        <label className="text-sm font-medium">Status<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3">{statuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="text-sm font-medium">Priority<select value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3">{priorities.map((value) => <option key={value} value={value}>{projectPriorityLabel(value)}</option>)}</select></label>
        <label className="text-sm font-medium">Start date<input type="date" value={form.startDate} onChange={(event) => setForm({ ...form, startDate: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label>
        <label className="text-sm font-medium">Due date<input type="date" value={form.dueDate} onChange={(event) => setForm({ ...form, dueDate: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label>
        <label className="text-sm font-medium">Estimated hours<input type="number" min="0" step="0.25" value={form.estimatedHours} onChange={(event) => setForm({ ...form, estimatedHours: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label>
        <fieldset className="text-sm sm:col-span-2"><legend className="font-medium">Assignees</legend><div className="mt-2 grid gap-2 sm:grid-cols-2">{project.members.map(({ user }) => <label key={user.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2"><input type="checkbox" checked={form.assigneeIds.includes(user.id)} onChange={(event) => setForm({ ...form, assigneeIds: event.target.checked ? [...form.assigneeIds, user.id] : form.assigneeIds.filter((id) => id !== user.id) })} />{user.firstName} {user.lastName}</label>)}</div>{!project.members.length && <p className="mt-2 text-xs text-muted-foreground">Assign project members from project settings first.</p>}</fieldset>
        <label className="text-sm font-medium sm:col-span-2">Description<textarea maxLength={5000} rows={4} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} className="mt-1 block w-full rounded-lg border border-border bg-background p-3" /></label>
        {error && <p role="alert" className="text-sm text-rose-700 sm:col-span-2">{error}</p>}
        <div className="flex justify-end sm:col-span-2"><button disabled={saving} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Saving…' : 'Save task'}</button></div>
      </form>}

      {!editing && <p className="mt-4 whitespace-pre-wrap text-sm text-muted-foreground">{task.description || 'No task description.'}</p>}
      <div className="mt-4 flex flex-wrap gap-4 text-xs text-muted-foreground"><span>Started: {task.startDate ? new Date(task.startDate).toLocaleDateString() : 'Not set'}</span><span>Estimate: {task.estimatedHours ?? 'Not set'} hours</span><span>Assigned: {task.assignees.map(({ user }) => `${user.firstName} ${user.lastName}`).join(', ') || 'Unassigned'}</span></div>

      <section className="mt-6 border-t border-border pt-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">Attachments</h3><p className="mt-1 text-xs text-muted-foreground">Private files are delivered through authenticated task access.</p></div>{canInteract && <label className="cursor-pointer rounded-lg border border-border px-3 py-2 text-sm font-semibold hover:bg-muted">{uploading ? `Uploading ${uploadProgress}%` : 'Upload attachment'}<input type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp,.mp4,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png,image/webp,video/mp4" disabled={uploading} onChange={(event) => { const input = event.currentTarget; void upload(input.files?.[0]).finally(() => { input.value = ''; }); }} className="sr-only" /></label>}</div>
        {uploading && <div className="mt-3" aria-live="polite"><div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: `${uploadProgress}%` }} /></div><p className="mt-1 text-xs text-muted-foreground">Uploading file… {uploadProgress}%</p></div>}
        {uploadError && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">{uploadError}</p>}
        <ul className="mt-3 divide-y divide-border">{task.attachments.map((attachment) => <li key={attachment.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="truncate text-sm font-medium">{attachment.fileName}</p><p className="text-xs text-muted-foreground">{(attachment.fileSize / 1024 / 1024).toFixed(2)} MB · {new Date(attachment.createdAt).toLocaleDateString()}</p></div><div className="flex gap-2"><button type="button" disabled={downloadingId === attachment.id} onClick={() => void download(attachment)} className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold disabled:opacity-60">{downloadingId === attachment.id ? 'Downloading…' : 'Download'}</button>{canRemove(attachment) && <button type="button" disabled={removingId === attachment.id} onClick={() => void remove(attachment)} className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 disabled:opacity-60 dark:border-rose-900 dark:text-rose-200">{removingId === attachment.id ? 'Removing…' : 'Remove'}</button>}</div></li>)}</ul>
        {!task.attachments.length && <p className="mt-3 rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">No attachments yet.</p>}
      </section>

      <section className="mt-6 border-t border-border pt-5"><h3 className="font-semibold">Discussion</h3><div className="mt-3 space-y-3">{task.comments.map((item) => <article key={item.id} className="rounded-lg bg-muted/50 p-3"><p className="whitespace-pre-wrap text-sm">{item.body}</p><p className="mt-2 text-xs text-muted-foreground">{item.author.firstName} {item.author.lastName} · {new Date(item.createdAt).toLocaleString()}</p></article>)}{!task.comments.length && <p className="text-sm text-muted-foreground">No comments yet.</p>}</div>{canInteract && <form onSubmit={(event) => void addComment(event)} className="mt-4 space-y-2"><textarea required maxLength={5000} value={comment} onChange={(event) => setComment(event.target.value)} rows={3} placeholder="Write a comment…" className="w-full rounded-lg border border-border bg-background p-3" /><button className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white">Post comment</button></form>}</section>

      <section className="mt-6 border-t border-border pt-5"><h3 className="font-semibold">Task activity</h3><div className="mt-3 space-y-2">{activity.map((item) => <p key={item.id} className="rounded-lg bg-muted/50 px-3 py-2 text-sm"><span className="font-medium">{item.action.replace('project.task.', '').replaceAll('.', ' ')}</span><span className="text-muted-foreground"> · {item.user ? `${item.user.firstName} ${item.user.lastName}` : 'System'} · {new Date(item.createdAt).toLocaleString()}</span></p>)}{!activity.length && <p className="text-sm text-muted-foreground">Task history is recorded, but no activity events are available yet.</p>}</div></section>
    </aside>
  </div>;
}
