'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, FileText, Gift, Megaphone, Pencil, Plus, Search, Users } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { PageHeader } from '@/components/ui/PageHeader';
import { useEngagementAccess } from '@/lib/engagement-access-context';
import { archiveEngagementPost, createEngagementPost, EngagementAudienceOptions, EngagementAudienceType, EngagementBirthday, EngagementFeed, EngagementPost, EngagementPostInput, EngagementPostStatus, EngagementPostType, fetchEngagementAudienceOptions, fetchEngagementFeed, sendBirthdayWish, updateEngagementPost } from '@/lib/engagement';
import { formatEngagementDate, getInitials } from '@/lib/engagement-format';
import { standardDepartmentOptions } from '@/lib/employees';
import { localDateTimeInputValue } from '@/lib/date-input';

const typeLabels: Record<EngagementPostType, string> = { ANNOUNCEMENT: 'Announcement', COMPANY_NEWS: 'Company news', TEAM_CELEBRATION: 'Team celebration' };
const typeIcons = { ANNOUNCEMENT: Megaphone, COMPANY_NEWS: FileText, TEAM_CELEBRATION: Users };
const filters = ['ALL', 'ANNOUNCEMENT', 'BIRTHDAY', 'COMPANY_NEWS', 'TEAM_CELEBRATION'] as const;
type FeedFilter = typeof filters[number];
type FormDraft = { type: EngagementPostType; title: string; content: string; status: EngagementPostStatus; publishAt: string; expiresAt: string; audienceType: EngagementAudienceType; employeeProfileIds: string[]; departmentIds: string[]; designationIds: string[]; roleIds: string[] };
const blankDraft: FormDraft = { type: 'ANNOUNCEMENT', title: '', content: '', status: 'PUBLISHED', publishAt: '', expiresAt: '', audienceType: 'ALL_EMPLOYEES', employeeProfileIds: [], departmentIds: [], designationIds: [], roleIds: [] };

function dateTimeInput(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function postInput(draft: FormDraft): EngagementPostInput {
  return { type: draft.type, title: draft.title.trim(), content: draft.content.trim(), status: draft.status, publishAt: draft.publishAt ? new Date(draft.publishAt).toISOString() : null, expiresAt: draft.expiresAt ? new Date(draft.expiresAt).toISOString() : null, audienceType: draft.audienceType, employeeProfileIds: draft.employeeProfileIds, departmentIds: draft.departmentIds, designationIds: draft.designationIds, roleIds: draft.roleIds };
}

export function EngagementPage() {
  const { state, user, subscriptionStatus } = useEngagementAccess();
  const canManage = Boolean(user?.permissions.includes('engagement.manage'));
  const [feed, setFeed] = useState<EngagementFeed | null>(null);
  const [audienceOptions, setAudienceOptions] = useState<EngagementAudienceOptions | null>(null);
  const [audienceOptionsLoading, setAudienceOptionsLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState<FeedFilter>('ALL');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<FormDraft>(blankDraft);
  const [editing, setEditing] = useState<EngagementPost | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  const load = useCallback(async () => {
    if (state !== 'allowed') return;
    setLoading(true);
    try { setFeed(await fetchEngagementFeed({ type: filter === 'ALL' || filter === 'BIRTHDAY' ? undefined : filter, search, limit: 100 })); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Company updates could not be loaded.'); }
    finally { setLoading(false); }
  }, [filter, search, state]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (state !== 'allowed' || !canManage) return;
    let active = true;
    setAudienceOptionsLoading(true);
    void fetchEngagementAudienceOptions().then((options) => { if (active) setAudienceOptions(options); }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Announcement audience options could not be loaded.'); }).finally(() => { if (active) setAudienceOptionsLoading(false); });
    return () => { active = false; };
  }, [canManage, state]);

  const entries = useMemo(() => {
    const posts = feed?.data ?? [];
    const birthdays = filter === 'ALL' || filter === 'BIRTHDAY' ? feed?.birthdays ?? [] : [];
    const postEntries = filter === 'BIRTHDAY' ? [] : posts.map((post) => ({ kind: 'post' as const, date: post.publishAt ?? post.createdAt, post }));
    const birthdayEntries = birthdays.map((birthday) => ({ kind: 'birthday' as const, date: birthday.date, birthday }));
    return [...postEntries, ...birthdayEntries].sort((left, right) => right.date.localeCompare(left.date));
  }, [feed, filter]);

  const openCreate = () => { setEditing(null); setDraft({ ...blankDraft, publishAt: localDateTimeInputValue() }); setFormOpen(true); setNotice(''); setError(''); };
  const openEdit = (post: EngagementPost) => { setEditing(post); setDraft({ ...blankDraft, type: post.type, title: post.title, content: post.content, status: post.status, publishAt: dateTimeInput(post.publishAt), expiresAt: dateTimeInput(post.expiresAt), audienceType: post.audience?.type ?? post.audienceType ?? 'ALL_EMPLOYEES', employeeProfileIds: post.audience?.employeeProfileIds ?? [], departmentIds: post.audience?.departmentIds ?? [], designationIds: post.audience?.designationIds ?? [], roleIds: post.audience?.roleIds ?? [] }); setFormOpen(true); setNotice(''); setError(''); };
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try { if (editing) await updateEngagementPost(editing.id, postInput(draft)); else await createEngagementPost(postInput(draft)); setFormOpen(false); setNotice(editing ? 'Company update saved.' : 'Company update created.'); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Company update could not be saved.'); }
    finally { setBusy(false); }
  };
  const archive = async (post: EngagementPost) => {
    if (!window.confirm(`Archive “${post.title}”?`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await archiveEngagementPost(post.id); setNotice('Company update archived.'); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Company update could not be archived.'); }
    finally { setBusy(false); }
  };
  const wish = async (birthday: EngagementBirthday) => {
    const message = window.prompt(`Write a birthday wish for ${birthday.employeeName}:`, `Happy birthday, ${birthday.employeeName}! Wishing you a wonderful year ahead.`);
    if (message === null || !message.trim()) return;
    setBusy(true); setError(''); setNotice('');
    try { await sendBirthdayWish(birthday.id, message.trim()); setNotice(`Birthday wish sent to ${birthday.employeeName}.`); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Birthday wish could not be sent.'); }
    finally { setBusy(false); }
  };

  if (state === 'checking') return <div role="status" className="rounded-xl border border-border bg-card p-6">Checking Enterprise access…</div>;
  if (state === 'denied') return <section className="rounded-2xl border border-border bg-card p-8"><h1 className="text-2xl font-semibold">Enterprise feature</h1><p className="mt-2 text-sm text-muted-foreground">{user?.role === 'employee' || user?.permissions.includes('engagement.view') ? 'Employee engagement requires an active Enterprise subscription.' : 'Your organization role does not have access to employee engagement.'}</p></section>;

  const totalPosts = feed?.stats.published ?? 0;
  const postTypes = new Set((feed?.data ?? []).map((post) => post.type)).size;
  const birthdaysCount = feed?.birthdays.length ?? 0;

  return <div className="space-y-6">
    <PageHeader title="Engagement & Culture" description="Company updates, team celebrations, and birthdays from your organization." actions={canManage ? <button onClick={openCreate} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground"><Plus className="h-4 w-4" />New update</button> : undefined} />
    <div className="flex flex-wrap gap-2"><Badge variant="success">Enterprise{subscriptionStatus === 'TRIAL' ? ' trial' : ''}</Badge>{canManage && <Badge variant="info">Content manager</Badge>}</div>
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <div className="grid gap-4 sm:grid-cols-3"><Metric label="Published updates" value={totalPosts} icon={Megaphone} tone="blue" /><Metric label="Content categories" value={postTypes} icon={Calendar} tone="purple" /><Metric label="Upcoming birthdays" value={birthdaysCount} icon={Gift} tone="teal" /></div>
    <div className={`${feed?.birthdays.length ? 'grid xl:grid-cols-[minmax(0,1.6fr)_minmax(280px,.8fr)]' : 'block'} items-start gap-5`}>
      <section className="min-w-0 rounded-2xl border border-blue-300 bg-blue-50 p-5 shadow-sm dark:border-blue-800 dark:bg-blue-950/60 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Company updates</h2><p className="mt-1 text-sm text-muted-foreground">Announcements, internal news, and team celebrations.</p></div><label className="relative"><span className="sr-only">Search updates</span><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search updates" className="h-9 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm sm:w-52" /></label></div>
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Filter engagement feed">{filters.map((value) => <button key={value} type="button" onClick={() => setFilter(value)} className={`rounded-full px-3 py-1.5 text-xs font-medium ${filter === value ? 'bg-primary text-primary-foreground' : 'border border-border text-muted-foreground hover:bg-muted'}`}>{value === 'ALL' ? 'All updates' : value === 'BIRTHDAY' ? 'Birthdays' : typeLabels[value]}</button>)}</div>
        {loading ? <div aria-busy="true" className="mt-5 space-y-3">{[0, 1, 2].map((item) => <div key={item} className="h-28 animate-pulse rounded-xl bg-muted" />)}</div> : entries.length ? <div className="mt-5 space-y-3">{entries.map((entry) => entry.kind === 'post' ? <PostCard key={entry.post.id} post={entry.post} canManage={canManage} busy={busy} onEdit={openEdit} onArchive={archive} /> : <BirthdayCard key={`birthday-${entry.birthday.id}`} birthday={entry.birthday} canManage={canManage} busy={busy} onWish={wish} />)}</div> : <div className="mt-5 rounded-xl border border-dashed border-border p-8 text-center"><p className="font-medium">No updates to show</p><p className="mt-1 text-sm text-muted-foreground">Try another filter, or publish the first company update.</p>{canManage && <button type="button" onClick={openCreate} className="mt-4 rounded-lg border border-border px-4 py-2 text-sm font-semibold">Create update</button>}</div>}
      </section>
      {!!feed?.birthdays.length && <BirthdayList birthdays={feed.birthdays} />}
    </div>
    {formOpen && <div className="fixed inset-0 z-[70] grid place-items-center bg-slate-950/50 p-4"><section role="dialog" aria-modal="true" aria-labelledby="engagement-form-title" className="max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-2xl bg-background p-6 shadow-2xl"><div className="flex items-start justify-between gap-3"><div><h2 id="engagement-form-title" className="text-lg font-semibold">{editing ? 'Edit company update' : 'Create company update'}</h2><p className="mt-1 text-sm text-muted-foreground">Updates are visible only to this organization.</p></div><button type="button" onClick={() => setFormOpen(false)} className="rounded-lg border border-border px-3 py-1.5 text-sm">Close</button></div>
      <form onSubmit={submit} className="mt-5 space-y-4"><label className="block text-sm">Content type<select required value={draft.type} onChange={(event) => setDraft({ ...draft, type: event.target.value as EngagementPostType })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3">{Object.entries(typeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label className="block text-sm">Title<input required minLength={3} maxLength={160} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label><label className="block text-sm">Message<textarea required minLength={1} maxLength={12000} rows={5} value={draft.content} onChange={(event) => setDraft({ ...draft, content: event.target.value })} className="mt-1 block w-full rounded-lg border border-border bg-background px-3 py-2" /></label>
        <label className="block text-sm">Audience type<select required value={draft.audienceType} onChange={(event) => setDraft({ ...draft, audienceType: event.target.value as EngagementAudienceType, employeeProfileIds: [], departmentIds: [], designationIds: [], roleIds: [] })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3"><option value="ALL_EMPLOYEES">All employees</option><option value="SPECIFIC_EMPLOYEES">Specific employees</option><option value="DEPARTMENTS">By department</option><option value="DESIGNATIONS">By designation</option><option value="ROLES">By role</option><option value="CUSTOM">Custom audience</option></select></label>
        {audienceOptionsLoading && <p role="status" className="text-sm text-muted-foreground">Loading organization audience options…</p>}
        {!audienceOptionsLoading && !audienceOptions && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Organization audience options could not be loaded. Close this form, check the error above, and retry.</p>}
        {audienceOptions && draft.audienceType === 'SPECIFIC_EMPLOYEES' && <AudienceMultiSelect label="Employees" help="Select one or more active employees." options={audienceOptions.employees.map((employee) => ({ id: employee.id, label: `${employee.name} · ${employee.employeeId}`, detail: [employee.department?.name, employee.designation?.name].filter(Boolean).join(' · ') || 'No department or designation' }))} selected={draft.employeeProfileIds} onChange={(employeeProfileIds) => setDraft({ ...draft, employeeProfileIds })} />}
        {audienceOptions && (draft.audienceType === 'DEPARTMENTS' || draft.audienceType === 'CUSTOM') && <AudienceMultiSelect label="Departments" help="Department conditions combine with other custom conditions." options={standardDepartmentOptions(audienceOptions.departments).map((department) => ({ id: department.id, label: department.name }))} selected={draft.departmentIds} onChange={(departmentIds) => setDraft({ ...draft, departmentIds })} />}
        {audienceOptions && (draft.audienceType === 'DESIGNATIONS' || draft.audienceType === 'CUSTOM') && <AudienceMultiSelect label="Designations" help="Designation conditions combine with other custom conditions." options={audienceOptions.designations.map((designation) => ({ id: designation.id, label: designation.name, detail: designation.department?.name }))} selected={draft.designationIds} onChange={(designationIds) => setDraft({ ...draft, designationIds })} />}
        {audienceOptions && (draft.audienceType === 'ROLES' || draft.audienceType === 'CUSTOM') && <AudienceMultiSelect label="Organization roles" help="Only organization roles are listed. Platform roles are never available for announcement targeting." options={audienceOptions.roles.map((role) => ({ id: role.id, label: role.name, detail: role.key }))} selected={draft.roleIds} onChange={(roleIds) => setDraft({ ...draft, roleIds })} />}
        {draft.audienceType === 'CUSTOM' && <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">Custom conditions combine with AND across categories. Within each category, selected values combine with OR. A specific employee must satisfy every selected category.</p>}
        <div className="grid gap-4 sm:grid-cols-2"><label className="block text-sm">Status<select value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value as EngagementPostStatus })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3"><option value="DRAFT">Draft</option><option value="PUBLISHED">Published / scheduled</option></select></label><label className="block text-sm">Publish at<input type="datetime-local" value={draft.publishAt} onChange={(event) => setDraft({ ...draft, publishAt: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label></div><label className="block text-sm">Expires at (optional)<input type="datetime-local" value={draft.expiresAt} onChange={(event) => setDraft({ ...draft, expiresAt: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label>{error && <p role="alert" className="text-sm text-red-700">{error}</p>}<button disabled={busy || audienceOptionsLoading || !audienceOptions} className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? 'Saving…' : editing ? 'Save update' : 'Create update'}</button></form>
    </section></div>}
  </div>;
}

function Metric({ label, value, icon: Icon, tone }: { label: string; value: number; icon: typeof Gift; tone: 'blue' | 'purple' | 'teal' }) {
  const styles = {
    blue: 'border-blue-700 bg-blue-700 text-white dark:border-blue-500 dark:bg-blue-800',
    purple: 'border-violet-700 bg-violet-700 text-white dark:border-violet-500 dark:bg-violet-800',
    teal: 'border-teal-700 bg-teal-700 text-white dark:border-teal-500 dark:bg-teal-800',
  };
  return <article className={`rounded-2xl border p-4 shadow-sm ${styles[tone]}`}><div className="flex items-center justify-between"><span className="text-sm font-medium text-white/90">{label}</span><Icon className="h-4 w-4 text-white" /></div><p className="mt-2 text-2xl font-semibold tabular-nums text-white">{value}</p></article>;
}

function PostCard({ post, canManage, busy, onEdit, onArchive }: { post: EngagementPost; canManage: boolean; busy: boolean; onEdit: (post: EngagementPost) => void; onArchive: (post: EngagementPost) => void }) {
  const Icon = typeIcons[post.type];
  return <article className="rounded-xl border border-border p-4"><div className="flex items-start gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Icon className="h-5 w-5" /></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><Badge variant={post.status === 'PUBLISHED' ? 'success' : post.status === 'DRAFT' ? 'warning' : 'default'}>{post.status}</Badge><Badge variant="info">{typeLabels[post.type]}</Badge></div><h3 className="mt-2 font-semibold">{post.title}</h3><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{post.content}</p>{canManage && post.audience && <p className="mt-2 rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground"><b>Audience: </b>{post.audience.summary}</p>}<p className="mt-3 text-xs text-muted-foreground">{post.createdBy.firstName} {post.createdBy.lastName} · {post.publishAt ? formatEngagementDate(post.publishAt) : formatEngagementDate(post.createdAt)}</p></div>{canManage && <div className="flex shrink-0 gap-1"><button type="button" onClick={() => onEdit(post)} aria-label={`Edit ${post.title}`} className="rounded-lg p-2 hover:bg-muted"><Pencil className="h-4 w-4" /></button><button type="button" disabled={busy} onClick={() => onArchive(post)} className="rounded-lg px-2 py-1 text-xs text-rose-700 hover:bg-rose-50 disabled:opacity-50">Archive</button></div>}</div></article>;
}

function AudienceMultiSelect({ label, help, options, selected, onChange }: { label: string; help: string; options: { id: string; label: string; detail?: string | null }[]; selected: string[]; onChange: (values: string[]) => void }) {
  const [search, setSearch] = useState('');
  const visible = options.filter((option) => `${option.label} ${option.detail ?? ''}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id]);
  return <fieldset className="rounded-xl border border-border p-3"><legend className="px-1 text-sm font-medium">{label}</legend><p className="mb-2 text-xs text-muted-foreground">{help}</p><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${label.toLocaleLowerCase()}`} aria-label={`Search ${label}`} className="mb-2 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm"/><div className="max-h-44 space-y-1 overflow-y-auto" role="group" aria-label={label}>{visible.map((option) => <label key={option.id} className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-muted"><input type="checkbox" checked={selected.includes(option.id)} onChange={() => toggle(option.id)} className="mt-0.5 accent-primary"/><span className="min-w-0 flex-1"><span className="block">{option.label}</span>{option.detail && <span className="block text-xs text-muted-foreground">{option.detail}</span>}</span>{selected.includes(option.id) && <span className="text-xs font-medium text-primary">Selected</span>}</label>)}{!visible.length && <p className="px-2 py-3 text-sm text-muted-foreground">No matching options.</p>}</div><p className="mt-2 text-xs text-muted-foreground">{selected.length} selected</p></fieldset>;
}

function BirthdayCard({ birthday, canManage, busy, onWish }: { birthday: EngagementBirthday; canManage: boolean; busy: boolean; onWish: (birthday: EngagementBirthday) => void }) { return <article className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-4"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-amber-500/10 text-xs font-semibold text-amber-700">{getInitials(birthday.employeeName)}</span><span className="min-w-0 flex-1"><b className="block truncate text-sm">{birthday.employeeName}</b><small className="text-muted-foreground">{birthday.department}</small></span><span className="text-right text-xs text-muted-foreground">{birthday.daysUntil === 0 ? 'Today' : `In ${birthday.daysUntil} days`}<time className="block">{formatEngagementDate(birthday.date)}</time></span>{canManage && <button type="button" disabled={busy} onClick={() => onWish(birthday)} className="rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50">Send wish</button>}</article>; }

function BirthdayList({ birthdays }: { birthdays: EngagementBirthday[] }) { return <section className="rounded-2xl border border-rose-700 bg-rose-700 p-5 text-white shadow-sm dark:border-rose-500 dark:bg-rose-800"><div className="flex items-center gap-2"><Gift className="h-4 w-4 text-white" /><h2 className="font-semibold">Upcoming birthdays</h2></div><ul className="mt-3 space-y-3">{birthdays.slice(0, 5).map((birthday) => <li key={birthday.id} className="flex items-center gap-3"><span className="grid h-8 w-8 place-items-center rounded-full bg-white/15 text-[10px] font-semibold text-white">{getInitials(birthday.employeeName)}</span><span className="min-w-0 flex-1"><b className="block truncate text-sm">{birthday.employeeName}</b><small className="text-white/75">{birthday.department}</small></span><time className="text-xs text-white/80">{birthday.daysUntil === 0 ? 'Today' : formatEngagementDate(birthday.date)}</time></li>)}{!birthdays.length && <li className="text-sm text-white/75">No upcoming birthdays.</li>}</ul></section>; }
