'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/http';
import { Button } from '@/components/ui/Button';
import { DocumentItem, DocumentProfile, fetchDocumentFile, readApi } from './document-api';

type HistoryEntry = { id: string; version: number; status: string; filename: string; mimeType: string; fileSize: number; createdAt: string; uploaderFirstName: string; uploaderLastName: string; reviews: Array<{ status: string; remarks: string | null; createdAt: string; reviewer: { firstName: string; lastName: string } }> };
const label: Record<DocumentItem['status'], string> = { NOT_UPLOADED: 'Not Uploaded', SUBMITTED: 'Submitted', UNDER_REVIEW: 'Under Review', APPROVED: 'Approved', REJECTED: 'Rejected', RESUBMISSION_REQUIRED: 'Resubmission Required', EXPIRED: 'Expired' };

export default function EmployeeDocumentDetail({ employeeId }: { employeeId: string }) {
  const [profile, setProfile] = useState<DocumentProfile | null>(null); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<string | null>(null); const [remarks, setRemarks] = useState<Record<string, string>>({}); const [decisions, setDecisions] = useState<Record<string, string>>({}); const [expiries, setExpiries] = useState<Record<string, string>>({}); const [history, setHistory] = useState<Record<string, HistoryEntry[]>>({});
  const [categoryFilter, setCategoryFilter] = useState('all'); const [statusFilter, setStatusFilter] = useState('all');
  const load = useCallback(async () => { setLoading(true); setError(''); try { setProfile(await readApi<DocumentProfile>(await apiFetch(`/documents/employees/${encodeURIComponent(employeeId)}`))); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load this employee file.'); } finally { setLoading(false); } }, [employeeId]);
  useEffect(() => { void load(); }, [load]);

  const submitDecision = async (item: DocumentItem) => {
    if (!item.versionId) return;
    const status = decisions[item.versionId] ?? 'APPROVED'; const remark = remarks[item.versionId]?.trim();
    if (status !== 'APPROVED' && !remark) { setError('Add a remark before rejecting or requesting resubmission.'); return; }
    setBusy(item.versionId); setError(''); setNotice('');
    try { await readApi(await apiFetch(`/documents/versions/${encodeURIComponent(item.versionId)}/review`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status, remarks: remark || undefined }) })); setNotice(`${item.name} marked ${status.toLowerCase().replace(/_/g, ' ')}.`); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The review could not be saved.'); }
    finally { setBusy(null); }
  };

  const uploadForEmployee = async (item: DocumentItem, file?: File) => {
    if (!file) return;
    const extension = file.name.split('.').pop()?.toLowerCase();
    const accepted = file.type === 'application/pdf' ? ['pdf'] : file.type === 'image/jpeg' ? ['jpg', 'jpeg'] : file.type === 'image/png' ? ['png'] : [];
    const limit = profile?.uploadMaxFileSizeBytes ?? 5 * 1024 * 1024;
    if (!accepted.includes(extension ?? '')) { setError('Choose a PDF, JPG, JPEG, or PNG file with a matching file type.'); return; }
    if (file.size > limit) { setError(`Choose a file no larger than ${(limit / (1024 * 1024)).toFixed(0)} MB.`); return; }
    setBusy(item.documentTypeId); setError(''); setNotice('');
    try {
      const body = new FormData(); body.append('file', file);
      if (item.requiresExpiry && expiries[item.documentTypeId]) body.append('expiryDate', new Date(`${expiries[item.documentTypeId]}T00:00:00.000Z`).toISOString());
      await readApi(await apiFetch(`/documents/employees/${encodeURIComponent(employeeId)}/types/${encodeURIComponent(item.documentTypeId)}`, { method: 'POST', body }));
      setNotice(`${item.name} added as a new document version.`); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The document could not be uploaded.'); }
    finally { setBusy(null); }
  };

  const openFile = async (item: DocumentItem) => {
    if (!item.versionId) return;
    try { const url = URL.createObjectURL(await fetchDocumentFile(item.versionId)); const link = document.createElement('a'); link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 60_000); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The document could not be opened.'); }
  };

  const toggleHistory = async (item: DocumentItem) => {
    const documentId = item.id;
    if (!documentId) return;
    if (history[documentId]) { setHistory((value) => { const next = { ...value }; delete next[documentId]; return next; }); return; }
    try { const entries = await readApi<HistoryEntry[]>(await apiFetch(`/documents/history/${encodeURIComponent(documentId)}`)); setHistory((value) => ({ ...value, [documentId]: entries })); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load document history.'); }
  };

  if (loading && !profile) return <div className="h-80 animate-pulse rounded-2xl bg-muted" />;
  if (!profile) return <section className="space-y-4"><h1 className="text-2xl font-bold">Employee Documents</h1><p role="alert" className="text-sm text-red-600">{error || 'Employee file not found.'}</p><Button onClick={() => void load()}>Retry</Button></section>;
  const filteredDocuments = profile.documents.filter((item) => (categoryFilter === 'all' || item.category === categoryFilter) && (statusFilter === 'all' || item.status === statusFilter));
  const uploadLimit = profile.uploadMaxFileSizeBytes ?? 5 * 1024 * 1024;
  return <div className="space-y-5">
    <header><p className="text-sm text-muted-foreground"><Link href="/documents/employees" className="hover:underline">Employee Documents</Link> / {profile.employee.employeeId}</p><h1 className="mt-1 text-2xl font-bold">{profile.employee.firstName} {profile.employee.lastName}</h1><p className="mt-1 text-sm text-muted-foreground">{profile.employee.employeeId} · {profile.employee.email} · {profile.employee.department ?? 'Unassigned'}{profile.employee.designation ? ` · ${profile.employee.designation}` : ''}</p></header>
    {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/30 dark:text-red-200">{error}</p>}{notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">{notice}</p>}
    <section className="rounded-2xl border border-border bg-card p-5"><div className="flex flex-wrap items-center justify-between gap-4"><div><p className="text-sm text-muted-foreground">Required document completion</p><p className="text-3xl font-bold">{profile.completion.hasRequirements ? `${profile.completion.overallPercent}%` : 'Setup needed'}</p>{!profile.completion.hasRequirements && <p className="mt-1 text-xs text-muted-foreground">No mandatory requirements are configured for this employee.</p>}</div><div className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4"><Metric name="Missing" value={profile.completion.missingMandatoryCount} /><Metric name="Pending" value={profile.completion.pendingVerificationCount} /><Metric name="Rejected" value={profile.completion.rejectedCount} /><Metric name="Approved" value={profile.completion.approvedCount} /></div></div><div className="mt-4 h-2.5 overflow-hidden rounded-full bg-muted"><div role="progressbar" aria-valuenow={profile.completion.overallPercent} aria-valuemin={0} aria-valuemax={100} className="h-full bg-blue-600" style={{ width: `${profile.completion.overallPercent}%` }} /></div></section>
    <div className="flex flex-wrap gap-3"><label className="text-sm">Category<select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="ml-2 h-10 rounded-lg border border-border bg-background px-3"><option value="all">All categories</option>{[...new Set(profile.documents.map((item) => item.category))].map((value) => <option key={value} value={value}>{value.replace(/_/g, ' ')}</option>)}</select></label><label className="text-sm">Status<select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="ml-2 h-10 rounded-lg border border-border bg-background px-3"><option value="all">All statuses</option>{[...new Set(profile.documents.map((item) => item.status))].map((value) => <option key={value} value={value}>{value.replace(/_/g, ' ')}</option>)}</select></label></div>
    <section className="space-y-4">{filteredDocuments.map((item) => <article key={item.documentTypeId} className="space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">{item.name}</h2><span className="rounded-full bg-muted px-2.5 py-1 text-xs">{label[item.status]}</span><span className="text-xs text-muted-foreground">{item.isRequired ? 'Required' : 'Optional'} · {item.category.replace(/_/g, ' ')}</span></div><p className="mt-1 text-xs text-muted-foreground">{item.currentVersion ? `Current version ${item.currentVersion}` : 'No submission'}{item.uploadedAt ? ` · Submitted ${new Date(item.uploadedAt).toLocaleString()}` : ''}{item.uploader ? ` · Uploaded by ${item.uploader}` : ''}</p>{item.reviewerRemarks && <p className="mt-2 text-sm text-red-700 dark:text-red-300">Latest reviewer note: {item.reviewerRemarks}</p>}</div>
        <div className="flex flex-wrap gap-2">{item.versionId && <Button variant="outline" size="sm" onClick={() => void openFile(item)}>Preview current version</Button>}{item.id && <Button variant="ghost" size="sm" onClick={() => void toggleHistory(item)}>Version history</Button>}</div></div>
      {item.versionId && ['SUBMITTED', 'UNDER_REVIEW'].includes(item.status) && <div className="grid gap-3 rounded-xl bg-muted/40 p-3 sm:grid-cols-[200px_1fr_auto] sm:items-end"><label className="text-sm">Decision<select value={decisions[item.versionId] ?? 'APPROVED'} onChange={(e) => setDecisions((state) => ({ ...state, [item.versionId!]: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-2"><option value="APPROVED">Approve</option><option value="REJECTED">Reject</option><option value="RESUBMISSION_REQUIRED">Request resubmission</option></select></label><label className="text-sm">Review remark{(decisions[item.versionId] ?? 'APPROVED') !== 'APPROVED' ? ' (required)' : ' (optional)'}<textarea rows={2} maxLength={2000} value={remarks[item.versionId] ?? ''} onChange={(e) => setRemarks((state) => ({ ...state, [item.versionId!]: e.target.value }))} className="mt-1 block w-full rounded-lg border border-border bg-background p-2" /></label><Button disabled={busy === item.versionId} onClick={() => void submitDecision(item)}>{busy === item.versionId ? 'Saving…' : 'Save review'}</Button></div>}
      <div className="flex flex-wrap items-end gap-3 border-t border-border pt-3"><label className="text-xs text-muted-foreground">Upload on behalf of employee · PDF, DOC, DOCX, JPG, JPEG, PNG, WebP, MP4 · max {(uploadLimit / (1024 * 1024)).toFixed(0)} MB<input type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp,.mp4,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png,image/webp,video/mp4" disabled={busy !== null} onChange={(e) => { void uploadForEmployee(item, e.target.files?.[0]); e.currentTarget.value = ''; }} className="mt-1 block max-w-full text-sm" /></label>{item.requiresExpiry && <label className="text-xs text-muted-foreground">Expiry date<input type="date" value={expiries[item.documentTypeId] ?? ''} onChange={(e) => setExpiries((state) => ({ ...state, [item.documentTypeId]: e.target.value }))} className="mt-1 block h-9 rounded-lg border border-border bg-background px-2 text-sm text-foreground" /></label>}</div>
      {item.id && history[item.id] && <div className="border-t border-border pt-3"><h3 className="text-sm font-semibold">Submission history</h3><ol className="mt-2 space-y-2">{history[item.id]!.map((entry) => <li key={entry.id} className="rounded-lg border border-border p-3 text-sm"><div className="flex flex-wrap justify-between gap-2"><span className="font-medium">Version {entry.version} · {entry.status.replace(/_/g, ' ')}</span><span className="text-muted-foreground">{new Date(entry.createdAt).toLocaleString()}</span></div><p className="mt-1 text-xs text-muted-foreground">Uploaded by {entry.uploaderFirstName} {entry.uploaderLastName}</p>{entry.reviews.map((review, index) => <p key={`${entry.id}-${index}`} className="mt-2 text-xs">{review.status.replace(/_/g, ' ')} · {review.reviewer.firstName} {review.reviewer.lastName}{review.remarks ? `: ${review.remarks}` : ''}</p>)}</li>)}</ol></div>}
    </article>)}</section>
  </div>;
}

function Metric({ name, value }: { name: string; value: number }) { return <div><p className="text-xl font-semibold">{value}</p><p className="text-xs text-muted-foreground">{name}</p></div>; }
