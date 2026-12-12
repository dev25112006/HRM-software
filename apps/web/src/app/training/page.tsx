'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { BookOpen, Calendar, CheckCircle2, GraduationCap, Play } from 'lucide-react';
import { useAuth } from '@/lib/use-auth';
import { apiFetch } from '@/lib/http';
import { localDateInputValue } from '@/lib/date-input';

type Enrollment = { enrollmentId: string; programId: string; title: string; description: string; learningObjectives: string[]; provider?: string | null; instructor?: string | null; category?: string; videoUrl?: string | null; startsAt?: string | null; endsAt?: string | null; status: string; startedAt?: string | null; completedAt?: string | null };
type CatalogCourse = { id: string; title: string; description: string; learningObjectives: string[]; provider?: string | null; instructor?: string | null; category?: string; videoUrl?: string | null; startsAt?: string | null; endsAt?: string | null; enrollmentId?: string | null; enrollmentStatus?: string | null };
type Program = { id: string; title: string; description: string; category?: string; videoUrl?: string | null; isPublished: boolean; archivedAt?: string | null; assignedCount: number; completedCount: number };
type ManagementEnrollment = { id: string; status: string; title: string; employeeProfileId: string; employeeId: string; firstName: string; lastName: string; email: string };
type Options = { departments: Array<{ id: string; name: string }>; employees: Array<{ id: string; employeeId: string; firstName: string; lastName: string }> };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, init); const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.message === 'string' ? body.message : `Request failed (${response.status})`);
  return body as T;
}
const inputStyle = 'h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground';
const statusText = (status: string) => status.replaceAll('_', ' ').toLowerCase();

function videoEmbedUrl(value?: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value); const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (['youtube.com', 'm.youtube.com', 'youtu.be'].includes(host)) {
      const id = host === 'youtu.be' ? url.pathname.split('/').filter(Boolean)[0] : url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.startsWith('/embed/') ? url.pathname.split('/')[2] : null;
      return id && /^[A-Za-z0-9_-]{6,20}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
    }
    if (['drive.google.com', 'docs.google.com'].includes(host)) {
      const id = url.pathname.match(/\/(?:file|document|spreadsheets|presentation)\/d\/([^/]+)/)?.[1] ?? url.searchParams.get('id');
      return id && /^[A-Za-z0-9_-]{8,200}$/.test(id) ? `https://drive.google.com/file/d/${id}/preview` : null;
    }
  } catch { return null; }
  return null;
}

function TrainingVideo({ url }: { url?: string | null }) {
  if (!url) return null;
  const embed = videoEmbedUrl(url);
  return <div className="mt-4 space-y-2"><div className="aspect-video overflow-hidden rounded-xl border border-border bg-muted">{embed ? <iframe title="Training video" src={embed} className="h-full w-full" loading="lazy" referrerPolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowFullScreen sandbox="allow-scripts allow-same-origin allow-presentation allow-forms" /> : <div className="grid h-full place-items-center text-sm text-muted-foreground">Video preview unavailable; open the content in a new tab.</div>}</div><a href={url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-primary underline">Open training content externally</a>{/drive\.google\.com|docs\.google\.com/i.test(url) && <p className="text-xs text-muted-foreground">Google Drive sharing permissions must allow assigned employees to access this content.</p>}</div>;
}

export default function TrainingPage() {
  const { user, loading: authLoading } = useAuth();
  const manager = user?.permissions.includes('training.manage') ?? false;
  const [assigned, setAssigned] = useState<Enrollment[]>([]); const [catalog, setCatalog] = useState<CatalogCourse[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]); const [enrollments, setEnrollments] = useState<ManagementEnrollment[]>([]); const [options, setOptions] = useState<Options>({ departments: [], employees: [] });
  const [selectedEmployees, setSelectedEmployees] = useState<string[]>([]); const [departmentId, setDepartmentId] = useState('');
  const [title, setTitle] = useState(''); const [description, setDescription] = useState(''); const [category, setCategory] = useState('General'); const [videoUrl, setVideoUrl] = useState(''); const [objectives, setObjectives] = useState(''); const [provider, setProvider] = useState(''); const [instructor, setInstructor] = useState(''); const [startsAt, setStartsAt] = useState(localDateInputValue()); const [endsAt, setEndsAt] = useState(localDateInputValue()); const [published, setPublished] = useState(false);
  const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true); setError('');
    try {
      if (manager) {
        const [courseRows, enrollmentRows, managementOptions] = await Promise.all([
          request<Program[]>('/training/management'), request<ManagementEnrollment[]>('/training/management/enrollments'), request<Options>('/training/management/options'),
        ]);
        setPrograms(courseRows); setEnrollments(enrollmentRows); setOptions(managementOptions);
      } else {
        const [mine, courses] = await Promise.all([request<Enrollment[]>('/training/me'), request<CatalogCourse[]>('/training/catalog')]);
        setAssigned(mine); setCatalog(courses);
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Training information could not be loaded.'); }
    finally { setLoading(false); }
  }, [manager, user]);
  useEffect(() => { void load(); }, [load]);

  const createProgram = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      await request('/training/programs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, description, category, videoUrl: videoUrl || undefined, learningObjectives: objectives.split('\n').map((item) => item.trim()).filter(Boolean), provider: provider || undefined, instructor: instructor || undefined, startsAt: startsAt || undefined, endsAt: endsAt || undefined, isPublished: published }) });
      setTitle(''); setDescription(''); setCategory('General'); setVideoUrl(''); setObjectives(''); setProvider(''); setInstructor(''); setStartsAt(localDateInputValue()); setEndsAt(localDateInputValue()); setNotice('Training program created.'); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Training program could not be created.'); }
    finally { setBusy(false); }
  };
  const assignProgram = async (programId: string) => {
    if (!departmentId && !selectedEmployees.length) { setError('Select a department or one or more employees first.'); return; }
    setBusy(true); setError(''); setNotice('');
    try { const result = await request<{ newEnrollments: number }>(`/training/programs/${programId}/assign`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(departmentId ? { departmentId } : {}), ...(selectedEmployees.length ? { employeeProfileIds: selectedEmployees } : {}) }) }); setNotice(`${result.newEnrollments} new enrollment${result.newEnrollments === 1 ? '' : 's'} assigned.`); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Training could not be assigned.'); }
    finally { setBusy(false); }
  };
  const updateProgram = async (programId: string, patch: { isPublished?: boolean; archived?: boolean }) => {
    setBusy(true); setError(''); setNotice('');
    try { await request(`/training/programs/${programId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }); setNotice(patch.archived ? 'Training program archived.' : patch.isPublished ? 'Course published to employees.' : 'Course unpublished.'); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Training program could not be updated.'); }
    finally { setBusy(false); }
  };
  const transition = async (path: string, message: string) => { setBusy(true); setError(''); setNotice(''); try { await request(path, { method: 'POST' }); setNotice(message); await load(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Training status could not be updated.'); } finally { setBusy(false); } };

  if (authLoading || loading) return <div className="space-y-4" aria-busy="true"><div className="h-10 w-64 animate-pulse rounded bg-muted"/><div className="h-48 animate-pulse rounded-2xl bg-muted"/><div className="h-48 animate-pulse rounded-2xl bg-muted"/></div>;
  return <main className="mx-auto max-w-6xl space-y-6">
    <header className="flex items-start gap-3"><span className="grid h-12 w-12 place-items-center rounded-2xl bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200"><GraduationCap className="h-6 w-6"/></span><div><p className="text-xs font-semibold uppercase tracking-widest text-primary">Enterprise learning</p><h1 className="mt-1 text-2xl font-bold">Training &amp; Development</h1><p className="mt-1 text-sm text-muted-foreground">{manager ? 'Create programs, assign learning, and review completion requests.' : 'Your assigned learning and published courses.'}</p></div></header>
    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">{error}</p>}{notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">{notice}</p>}
    {manager ? <>
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm"><h2 className="font-semibold">Create a training program</h2><form onSubmit={createProgram} className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Program title<input required maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} className={`${inputStyle} mt-1`}/></label>
        <label className="text-sm">Category<input required maxLength={80} value={category} onChange={(e) => setCategory(e.target.value)} className={`${inputStyle} mt-1`}/></label>
        <label className="text-sm">Provider<input maxLength={160} value={provider} onChange={(e) => setProvider(e.target.value)} className={`${inputStyle} mt-1`}/></label>
        <label className="text-sm sm:col-span-2">Description<textarea required minLength={2} maxLength={5000} value={description} onChange={(e) => setDescription(e.target.value)} className="mt-1 min-h-20 w-full rounded-lg border border-border bg-background p-3 text-sm"/></label>
        <label className="text-sm sm:col-span-2">YouTube or Google Drive training URL<input type="url" maxLength={2048} value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} placeholder="https://youtu.be/... or https://drive.google.com/..." className={`${inputStyle} mt-1`}/><span className="mt-1 block text-xs text-muted-foreground">Drive sharing permissions must allow assigned employees to access this content.</span></label>
        <label className="text-sm">Instructor<input maxLength={160} value={instructor} onChange={(e) => setInstructor(e.target.value)} className={`${inputStyle} mt-1`}/></label>
        <label className="text-sm">Schedule starts<input type="date" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className={`${inputStyle} mt-1`}/></label>
        <label className="text-sm">Schedule ends<input type="date" min={startsAt || undefined} value={endsAt} onChange={(e) => setEndsAt(e.target.value)} className={`${inputStyle} mt-1`}/></label>
        <label className="flex items-center gap-2 self-end pb-3 text-sm"><input type="checkbox" checked={published} onChange={(e) => setPublished(e.target.checked)}/>Publish to employee course catalog</label>
        <label className="text-sm sm:col-span-2">Learning objectives, one per line<textarea value={objectives} onChange={(e) => setObjectives(e.target.value)} maxLength={3000} className="mt-1 min-h-20 w-full rounded-lg border border-border bg-background p-3 text-sm"/></label>
        <button disabled={busy} className="h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60 sm:col-span-2">Create program</button>
      </form></section>
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm"><h2 className="font-semibold">Assign training</h2><div className="mt-3 grid gap-3 md:grid-cols-[1fr_1fr]">
        <label className="text-sm">Department (optional)<select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className={`${inputStyle} mt-1`}><option value="">Choose a department</option>{options.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <fieldset className="rounded-lg border border-border p-3"><legend className="px-1 text-sm">Or select employees</legend><div className="max-h-36 space-y-1 overflow-auto">{options.employees.map((e) => <label key={e.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedEmployees.includes(e.id)} onChange={(event) => setSelectedEmployees((values) => event.target.checked ? [...values, e.id] : values.filter((id) => id !== e.id))}/>{e.firstName} {e.lastName} <span className="text-xs text-muted-foreground">({e.employeeId})</span></label>)}</div></fieldset>
      </div><div className="mt-4 space-y-2">{programs.map((p) => <article key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"><div><p className="font-medium">{p.title}</p><p className="text-xs text-muted-foreground">{p.isPublished ? 'Published' : 'Private draft'} Â· {p.assignedCount} assigned Â· {p.completedCount} completed</p></div><div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void updateProgram(p.id, { isPublished: !p.isPublished })} className="rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-muted">{p.isPublished ? 'Unpublish' : 'Publish'}</button><button type="button" disabled={busy} onClick={() => void assignProgram(p.id)} className="rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-muted">Assign</button><button type="button" disabled={busy} onClick={() => void updateProgram(p.id, { archived: true })} className="rounded-lg border border-border px-3 py-2 text-sm text-red-700 hover:bg-red-50">Archive</button></div></article>)}{!programs.length && <p className="text-sm text-muted-foreground">No training programs yet.</p>}</div></section>
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm"><h2 className="font-semibold">Enrollment and completion review</h2><div className="mt-3 divide-y divide-border">{enrollments.map((e) => <article key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-medium">{e.title}</p><p className="text-xs text-muted-foreground">{e.firstName} {e.lastName} Â· {e.employeeId} Â· {statusText(e.status)}</p></div>{e.status === 'COMPLETION_PENDING' && <button disabled={busy} onClick={() => void transition(`/training/enrollments/${e.id}/complete`, 'Completion verified and recorded.')} className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white">Verify completion</button>}</article>)}{!enrollments.length && <p className="py-4 text-sm text-muted-foreground">No employee enrollments yet.</p>}</div></section>
    </> : <>
      <section className="space-y-3"><div className="flex items-center gap-2"><BookOpen className="h-5 w-5 text-primary"/><h2 className="font-semibold">My assigned training</h2></div>
        {assigned.map((item) => <article key={item.enrollmentId} className="rounded-2xl border border-border bg-card p-5 shadow-sm"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-primary">{item.category || 'Training'}</p><h3 className="text-lg font-semibold">{item.title}</h3><p className="mt-1 text-sm text-muted-foreground">{item.description}</p></div><span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold">{statusText(item.status)}</span></div><TrainingVideo url={item.videoUrl}/><div className="mt-3 flex flex-wrap gap-4 text-xs text-muted-foreground">{item.instructor && <span>Instructor: {item.instructor}</span>}{item.provider && <span>Provider: {item.provider}</span>}{item.startsAt && <span className="inline-flex items-center gap-1"><Calendar className="h-3.5 w-3.5"/>{new Date(item.startsAt).toLocaleDateString()}</span>}</div>{item.learningObjectives?.length > 0 && <ul className="mt-3 list-inside list-disc text-sm text-muted-foreground">{item.learningObjectives.map((objective) => <li key={objective}>{objective}</li>)}</ul>}<div className="mt-4 flex gap-2">{['ASSIGNED','ENROLLED','IN_PROGRESS'].includes(item.status) && <button disabled={busy} onClick={() => void transition(`/training/enrollments/${item.enrollmentId}/start`, 'Training progress updated.')} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"><Play className="h-4 w-4"/>{item.status === 'ASSIGNED' ? 'Enroll and start' : 'Continue training'}</button>}{item.status === 'IN_PROGRESS' && <button disabled={busy} onClick={() => void transition(`/training/enrollments/${item.enrollmentId}/request-completion`, 'Completion sent for HR review.')} className="rounded-lg border border-border px-3 py-2 text-sm">Submit completion for review</button>}{item.status === 'COMPLETED' && <span className="inline-flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4"/>Completion verified</span>}</div></article>)}{!assigned.length && <div className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No training has been assigned to you yet.</div>}
      </section>
      <section className="space-y-3"><h2 className="font-semibold">Published courses</h2><div className="grid gap-3 md:grid-cols-2">{catalog.map((course) => <article key={course.id} className="rounded-2xl border border-border bg-card p-5"><p className="text-xs font-semibold uppercase tracking-wide text-primary">{course.category || 'Training'}</p><h3 className="font-semibold">{course.title}</h3><p className="mt-2 text-sm text-muted-foreground">{course.description}</p><TrainingVideo url={course.videoUrl}/><p className="mt-3 text-xs text-muted-foreground">{[course.provider, course.instructor && `Instructor: ${course.instructor}`].filter(Boolean).join(' Â· ') || 'Course schedule and provider details are not set.'}</p>{course.enrollmentId ? <p className="mt-3 text-xs font-medium text-emerald-700">{statusText(course.enrollmentStatus || 'ENROLLED')}</p> : <button disabled={busy} onClick={() => void transition(`/training/catalog/${course.id}/enroll`, 'You are enrolled in this course.')} className="mt-4 rounded-lg border border-border px-3 py-2 text-sm font-semibold hover:bg-muted">Enroll</button>}</article>)}{!catalog.length && <p className="text-sm text-muted-foreground">No published courses are available.</p>}</div></section>
    </>}
  </main>;
}

