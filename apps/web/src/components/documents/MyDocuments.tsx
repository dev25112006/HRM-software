'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/http';
import { Button } from '@/components/ui/Button';
import { Completion, DocumentItem, DocumentProfile, fetchDocumentFile, readApi } from './document-api';

const statusLabels: Record<DocumentItem['status'], string> = {
  NOT_UPLOADED: 'Not Uploaded', SUBMITTED: 'Submitted', UNDER_REVIEW: 'Under Review', APPROVED: 'Approved', REJECTED: 'Rejected', RESUBMISSION_REQUIRED: 'Resubmission Required', EXPIRED: 'Expired',
};
const badgeStyles: Record<DocumentItem['status'], string> = {
  NOT_UPLOADED: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200', SUBMITTED: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200', UNDER_REVIEW: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200', APPROVED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200', REJECTED: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200', RESUBMISSION_REQUIRED: 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200', EXPIRED: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
};

export default function MyDocuments() {
  const [profile, setProfile] = useState<DocumentProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [expiry, setExpiry] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setProfile(await readApi<DocumentProfile>(await apiFetch('/documents/me'))); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load your documents.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const upload = async (item: DocumentItem, file?: File) => {
    if (!file) return;
    const extension = file.name.split('.').pop()?.toLowerCase();
    const accepted = file.type === 'application/pdf' ? ['pdf'] : file.type === 'image/jpeg' ? ['jpg', 'jpeg'] : file.type === 'image/png' ? ['png'] : [];
    const limit = profile?.uploadMaxFileSizeBytes ?? 5 * 1024 * 1024;
    if (!accepted.includes(extension ?? '')) { setError('Choose a PDF, JPG, JPEG, or PNG file with a matching file type.'); return; }
    if (file.size > limit) { setError(`Choose a file smaller than ${(limit / (1024 * 1024)).toFixed(limit % (1024 * 1024) ? 1 : 0)} MB.`); return; }
    if (profile?.usage?.maxStorageMb != null && file.size > Math.max(0, profile.usage.maxStorageMb * 1024 * 1024 - profile.usage.organizationStorageBytes)) { setError('This file exceeds the organization storage remaining. Contact your administrator.'); return; }
    setBusy(item.documentTypeId); setError(''); setNotice('');
    try {
      const body = new FormData(); body.append('file', file);
      if (expiry[item.documentTypeId]) body.append('expiryDate', new Date(`${expiry[item.documentTypeId]}T00:00:00.000Z`).toISOString());
      await readApi(await apiFetch(`/documents/me/types/${encodeURIComponent(item.documentTypeId)}`, { method: 'POST', body }));
      setNotice(`${item.name} uploaded for HR review.`); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The document could not be uploaded.'); }
    finally { setBusy(null); }
  };

  const openFile = async (item: DocumentItem, download: boolean) => {
    if (!item.versionId) return;
    setError('');
    try {
      const url = URL.createObjectURL(await fetchDocumentFile(item.versionId, download));
      if (download) {
        const link = document.createElement('a'); link.href = url; link.download = item.filename || item.name; link.click();
      } else {
        const link = document.createElement('a'); link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.click();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The private document could not be opened.'); }
  };

  if (loading && !profile) return <div className="space-y-5" aria-busy="true"><div className="h-9 w-56 animate-pulse rounded bg-muted" /><div className="h-36 animate-pulse rounded-2xl bg-muted" /><div className="h-72 animate-pulse rounded-2xl bg-muted" /></div>;
  if (!profile && error) return <section className="space-y-4 rounded-2xl border border-border bg-card p-6"><h1 className="text-2xl font-semibold">Documents</h1><p role="alert" className="text-sm text-red-600">{error}</p><Button onClick={() => void load()}>Retry</Button></section>;
  if (!profile) return null;

  const completion: Completion = profile.completion;
  const isProfessional = profile.planKey === 'professional';
  const documentLimitReached = profile.usage?.maxDocumentsPerEmployee != null && profile.usage.documentCount >= profile.usage.maxDocumentsPerEmployee;
  return <div className="space-y-6">
    <header><h1 className="text-2xl font-bold tracking-tight">My Documents</h1><p className="mt-1 text-sm text-muted-foreground">Your private employee file and document review status.</p></header>
    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">{error}</p>}
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">{notice}</p>}
    <section className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6" aria-label="Profile completion">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-sm font-medium text-muted-foreground">Profile completion</p><p className="mt-1 text-4xl font-bold">{completion.hasRequirements ? `${completion.overallPercent}%` : 'Setup needed'}</p></div><div className="grid grid-cols-2 gap-x-7 gap-y-3 text-sm sm:grid-cols-4"><Metric label="Approved" value={completion.approvedCount} /><Metric label="Pending review" value={completion.pendingVerificationCount} /><Metric label="Rejected" value={completion.rejectedCount} /><Metric label="Missing required" value={completion.missingMandatoryCount} /></div></div>
      <div className="mt-5 h-3 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-blue-600 transition-[width]" style={{ width: `${completion.overallPercent}%` }} role="progressbar" aria-valuenow={completion.overallPercent} aria-valuemin={0} aria-valuemax={100} aria-label={`Document profile ${completion.overallPercent}% complete`} /></div>
      <p className="mt-2 text-xs text-muted-foreground">Only required documents approved by HR count toward completion. {completion.hasRequirements ? `${completion.completedRequired} of ${completion.totalRequired} required documents approved.` : 'No mandatory documents are configured yet. Ask HR to configure document requirements.'}</p>
    </section>
    <section className="grid gap-3 rounded-2xl border border-border bg-card p-5 shadow-sm sm:grid-cols-3" aria-label="Document usage">
      <Metric label="Your uploaded documents" value={profile.usage?.documentCount ?? profile.documents.filter((item) => item.versionId).length} />
      <div><p className="text-xl font-semibold">{formatMb(profile.usage?.organizationStorageBytes ?? 0)}</p><p className="text-xs text-muted-foreground">Organization storage used{profile.usage?.maxStorageMb == null ? ' · quota not configured' : ` · ${formatMb(profile.usage.maxStorageMb * 1024 * 1024)} available total`}</p>{profile.usage?.maxStorageMb != null && <p className="mt-1 text-xs text-muted-foreground">{formatMb(Math.max(0, profile.usage.maxStorageMb * 1024 * 1024 - (profile.usage.organizationStorageBytes ?? 0)))} remaining</p>}</div>
      <div><p className="text-xl font-semibold">{profile.usage?.maxDocumentsPerEmployee == null ? 'No plan cap' : Math.max(0, profile.usage.maxDocumentsPerEmployee - (profile.usage.documentCount ?? 0))}</p><p className="text-xs text-muted-foreground">Remaining document uploads for you{profile.usage?.maxDocumentsPerEmployee == null ? '' : ` · maximum ${profile.usage.maxDocumentsPerEmployee}`}</p></div>
    </section>
    <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm" aria-labelledby="employee-documents-heading">
      <div className="border-b border-border px-5 py-4"><h2 id="employee-documents-heading" className="font-semibold">{isProfessional ? 'Your two Professional documents' : 'Document checklist'}</h2>{isProfessional && <p className="mt-1 text-sm text-muted-foreground">One CV / Resume and one Aadhaar Card. Aadhaar identifiers are not extracted or shown as text; the private encrypted file is available only to authorized viewers.</p>}<p className="mt-1 text-sm text-muted-foreground">PDF, DOC, DOCX, JPG, JPEG, PNG, WebP, or MP4 · Maximum {( (profile.uploadMaxFileSizeBytes ?? 5 * 1024 * 1024) / (1024 * 1024) ).toFixed(0)} MB per file. Approved documents are read-only. Rejected documents can be replaced without losing their history.</p></div>
      <div className={isProfessional ? 'mt-4 grid gap-4 md:grid-cols-2' : 'divide-y divide-border'}>
        {profile.documents.map((item) => <article key={item.documentTypeId} className={isProfessional ? 'rounded-xl border border-border bg-background p-5' : 'grid gap-3 p-4 sm:grid-cols-[minmax(180px,1fr)_auto] sm:items-center sm:p-5'}>
          <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="font-medium">{item.name}</h3><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${badgeStyles[item.status]}`}>{statusLabels[item.status]}</span><span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">{item.isRequired ? 'Required' : 'Optional'}</span></div>
            <p className="mt-1 text-xs text-muted-foreground">{item.category.replace(/_/g, ' ')}{item.uploadedAt ? ` · Uploaded ${new Date(item.uploadedAt).toLocaleDateString()}` : ''}{item.currentVersion ? ` · Version ${item.currentVersion}` : ''}{item.expiryDate ? ` · Expires ${new Date(item.expiryDate).toLocaleDateString()}` : ''}</p>
            {item.reviewerRemarks && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/30 dark:text-red-200"><span className="font-semibold">Reviewer note:</span> {item.reviewerRemarks}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            {item.versionId && <><Button variant="outline" size="sm" onClick={() => void openFile(item, false)}>Preview</Button><Button variant="ghost" size="sm" onClick={() => void openFile(item, true)}>Download</Button></>}
            {item.canUpload && (!documentLimitReached || item.versionId) && <div className="flex flex-wrap items-center gap-2">
              {item.requiresExpiry && <label className="text-xs text-muted-foreground">Expires<input aria-label={`${item.name} expiry date`} type="date" value={expiry[item.documentTypeId] ?? ''} onChange={(event) => setExpiry((state) => ({ ...state, [item.documentTypeId]: event.target.value }))} className="mt-1 block h-9 rounded-lg border border-border bg-background px-2 text-sm text-foreground" /></label>}
              <label className="inline-flex h-9 cursor-pointer items-center rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700">{busy === item.documentTypeId ? 'Uploading…' : item.status === 'NOT_UPLOADED' ? 'Upload' : 'Replace'}<input type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp,.mp4,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png,image/webp,video/mp4" className="sr-only" disabled={busy !== null} onChange={(event) => { void upload(item, event.target.files?.[0]); event.currentTarget.value = ''; }} /></label>
            </div>}
            {item.canUpload && documentLimitReached && !item.versionId && <p className="text-xs text-amber-700">Your plan allows up to {profile.usage?.maxDocumentsPerEmployee} uploaded documents. Contact HR to replace or remove an existing document.</p>}
          </div>
        </article>)}
      </div>
      {!profile.documents.length && <p className="p-8 text-center text-sm text-muted-foreground">No active document types are available yet.</p>}
    </section>
  </div>;
}

function Metric({ label, value }: { label: string; value: number }) {
  return <div><p className="text-xl font-semibold">{value}</p><p className="text-xs text-muted-foreground">{label}</p></div>;
}

function formatMb(bytes: number) { return `${(bytes / (1024 * 1024)).toFixed(2)} MB`; }
