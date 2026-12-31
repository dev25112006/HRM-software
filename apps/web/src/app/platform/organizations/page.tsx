'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import * as P from '@/lib/platform';
import { useAuth } from '@/lib/use-auth';

export default function PlatformOrganizationsPage() {
  const { user: authUser } = useAuth();
  const canManageTenants = authUser?.permissions.includes('platform.tenants.manage') ?? false;
  const [organizations, setOrganizations] = useState<P.PlatformOrganization[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [appliedStatus, setAppliedStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [createdOrganizationId, setCreatedOrganizationId] = useState('');
  const [failedInviteOrganizationId, setFailedInviteOrganizationId] = useState('');
  const [resendingInvite, setResendingInvite] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<P.PlatformOrganization | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [plans, setPlans] = useState<P.PlatformPlan[]>([]);
  const [draft, setDraft] = useState({ organizationName: '', slug: '', organizationEmail: '', adminFullName: '', adminEmail: '', planId: '', status: 'TRIAL', billingInterval: '', trialDays: '14', reason: '' });
  const [slugEdited, setSlugEdited] = useState(false);
  const selectedPlan = useMemo(() => plans.find((plan) => plan.id === draft.planId), [draft.planId, plans]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await P.fetchPlatformOrganizations({
        page,
        limit: meta.pageSize,
        search: appliedSearch || undefined,
        status: appliedStatus || undefined,
      });
      setOrganizations(result.data);
      setMeta(result.meta);
      setPage(result.meta.page);
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Failed to load organizations.'); }
    finally { setLoading(false); }
  }, [appliedSearch, appliedStatus, meta.pageSize, page]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void P.fetchPlans().then((items) => setPlans(items.filter((plan) => plan.isActive && plan.product?.slug === 'hrm' && plan.product.isActive))).catch((cause) => setError(cause instanceof Error ? cause.message : 'Failed to load subscription plans.')); }, []);

  const applyFilters = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAppliedSearch(search.trim());
    setAppliedStatus(status);
    setPage(1);
  };

  const clearFilters = () => {
    setSearch('');
    setStatus('');
    setAppliedSearch('');
    setAppliedStatus('');
    setPage(1);
  };

  const friendlyError = (cause: unknown) => {
    const raw = cause instanceof Error ? cause.message : '';
    const messages: Record<string, string> = {
      ORGANIZATION_SLUG_ALREADY_IN_USE: 'That workspace slug is already in use. Choose a different slug.',
      ADMIN_EMAIL_ALREADY_IN_USE: 'That admin email already belongs to an account. Use a different email.',
      ORGANIZATION_EMAIL_ALREADY_IN_USE: 'That organization contact email is already in use.',
      ACTIVE_HRM_PLAN_NOT_FOUND: 'The selected plan is no longer available. Refresh the page and choose an active plan.',
      INVALID_ORGANIZATION_SLUG: 'Use lowercase letters, numbers, and single hyphens for the workspace slug.',
    };
    return messages[raw] ?? (raw || 'Workspace creation failed.');
  };

  const submitCreate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError(''); setMessage(''); setCreating(true);
    try {
      const result = await P.createManualWorkspace({ ...draft, trialDays: draft.status === 'TRIAL' ? Number(draft.trialDays) : undefined, billingInterval: draft.billingInterval || undefined });
      const queued = ['QUEUED', 'PENDING', 'PROCESSING', 'RETRYING', 'SENT', 'DELIVERED'].includes(result.emailDelivery.status) || result.emailDelivery.sent;
      const delivery = ['SENT', 'DELIVERED'].includes(result.emailDelivery.status) ? 'accepted by the provider' : queued ? 'queued for delivery' : 'could not be queued';
      setMessage(`Workspace created. Admin invitation ${delivery} to ${result.invitation.email}.`); setCreatedOrganizationId(result.organization.id); setFailedInviteOrganizationId(queued ? '' : result.organization.id);
      setCreateOpen(false); setDraft({ organizationName: '', slug: '', organizationEmail: '', adminFullName: '', adminEmail: '', planId: '', status: 'TRIAL', billingInterval: '', trialDays: '14', reason: '' }); setSlugEdited(false);
      setPage(1); setAppliedSearch(''); setAppliedStatus(''); setSearch(''); setStatus(''); const refreshed = await P.fetchPlatformOrganizations({ page: 1, limit: meta.pageSize }); setOrganizations(refreshed.data); setMeta(refreshed.meta);
    } catch (cause) { setError(friendlyError(cause)); }
    finally { setCreating(false); }
  };

  const resendAdminInvitation = async () => {
    if (!failedInviteOrganizationId) return;
    setResendingInvite(true); setError('');
    try { const result = await P.resendManualAdminInvitation(failedInviteOrganizationId); const queued = ['QUEUED', 'PENDING', 'PROCESSING', 'RETRYING', 'SENT', 'DELIVERED'].includes(result.emailDelivery.status) || result.emailDelivery.sent; const delivery = ['SENT', 'DELIVERED'].includes(result.emailDelivery.status) ? 'accepted by the provider' : queued ? 'queued for delivery' : 'could not be queued'; setMessage(`Admin invitation ${delivery} to ${result.invitation.email}.`); if (queued) setFailedInviteOrganizationId(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Invitation resend failed.'); }
    finally { setResendingInvite(false); }
  };

  const changeStatus = async (id: string, next: 'ACTIVE' | 'SUSPENDED') => {
    if (!confirm(`Change organization status to ${next}?`)) return;
    try { await P.updateOrganizationStatus(id, next); setMessage('Organization status updated.'); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Status update failed.'); }
  };

  const deleteWorkspace = async () => {
    if (!deleteTarget || deleteConfirmation !== deleteTarget.slug) return;
    setDeleting(true); setError(''); setMessage('');
    try {
      const result = await P.deletePlatformOrganization(deleteTarget.id);
      setMessage(`Workspace ${result.name} (${result.slug}) was deleted.`);
      setDeleteTarget(null); setDeleteConfirmation('');
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Workspace deletion failed.'); }
    finally { setDeleting(false); }
  };

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Organizations</h1>
        <div className="flex flex-wrap gap-2"><button type="button" onClick={() => setCreateOpen(true)} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Create Workspace</button>
        <Link href="/platform/provisioning" className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Paid customer provisioning</Link></div>
      </div>
      {error && <p role="alert" className="rounded-lg border border-border bg-muted p-3 text-sm">{error} <button onClick={() => { void load(); }} className="ml-2 underline">Retry</button></p>}
      {message && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/50 p-3 text-sm"><span>{message}</span><div className="flex gap-3">{createdOrganizationId && <Link className="font-medium text-primary underline" href={`/platform/organizations/${createdOrganizationId}`}>View workspace</Link>}{failedInviteOrganizationId && <button type="button" onClick={() => void resendAdminInvitation()} disabled={resendingInvite} className="font-medium text-primary underline disabled:opacity-50">{resendingInvite ? 'Resending...' : 'Resend admin invitation'}</button>}</div></div>}

      <form onSubmit={applyFilters} className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs text-muted-foreground">Search name or slug
          <input aria-label="Search organizations" placeholder="Search name or slug" value={search} onChange={(event) => setSearch(event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground" />
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">Status
          <select aria-label="Filter by organization status" value={status} onChange={(event) => setStatus(event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground">
            <option value="">All statuses</option><option value="PENDING_PROVISIONING">Pending account provisioning</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option><option value="CLOSED">Closed</option>
          </select>
        </label>
        <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Apply filters</button>
        <button type="button" onClick={clearFilters} className="rounded-lg border border-border px-4 py-2 text-sm font-medium">Clear</button>
      </form>

      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        {loading ? <div className="h-40 animate-pulse bg-muted" aria-label="Loading organizations" /> : error ? (
          <p className="px-4 py-8 text-sm text-muted-foreground">Organization results are unavailable. Retry the request to continue.</p>
        ) : organizations.length === 0 ? (
          <p className="px-4 py-8 text-sm text-muted-foreground">{appliedSearch || appliedStatus ? 'No organizations match these filters.' : 'No organizations found.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-muted text-xs uppercase tracking-wider text-muted-foreground"><tr><th className="px-4 py-3">Name</th><th className="px-4 py-3">Slug</th><th className="px-4 py-3">Plan</th><th className="px-4 py-3">Currency</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Members</th><th className="px-4 py-3">Actions</th></tr></thead>
              <tbody className="divide-y divide-border">{organizations.map((organization) => (
                <tr key={organization.id} className="hover:bg-muted/50">
                  <td className="px-4 py-3">{organization.name}</td><td className="px-4 py-3">{organization.slug}</td><td className="px-4 py-3">{organization.tenantSubscription?.plan?.name ?? 'No subscription'}</td><td className="px-4 py-3">{organization.tenantSubscription?.billingCurrency ?? organization.tenantSubscription?.price?.currency ?? '—'}</td><td className="px-4 py-3">{organization.status.replaceAll('_', ' ')}</td><td className="px-4 py-3">{organization._count?.memberships ?? 0}</td>
                  <td className="flex gap-3 px-4 py-3"><Link href={`/platform/organizations/${organization.id}`} className="text-primary hover:underline">View</Link>{organization.status === 'SUSPENDED' && <button onClick={() => changeStatus(organization.id, 'ACTIVE')} className="font-medium text-primary">Activate</button>}{organization.status === 'ACTIVE' && <button onClick={() => changeStatus(organization.id, 'SUSPENDED')} className="font-medium text-muted-foreground">Suspend</button>}{canManageTenants && <button type="button" onClick={() => { setDeleteTarget(organization); setDeleteConfirmation(''); setError(''); }} className="font-medium text-destructive">Delete workspace</button>}</td>
                </tr>
              ) )}</tbody>
            </table>
          </div>
        )}
      </div>

      <nav aria-label="Organization pages" className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <p className="text-muted-foreground">{meta.total} organizations · Page {meta.page} of {meta.totalPages}</p>
        <div className="flex gap-2">
          <button type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={loading || page <= 1} className="rounded-lg border border-border px-3 py-2 disabled:opacity-50">Previous</button>
          <button type="button" onClick={() => setPage((current) => Math.min(meta.totalPages, current + 1))} disabled={loading || page >= meta.totalPages} className="rounded-lg border border-border px-3 py-2 disabled:opacity-50">Next</button>
        </div>
      </nav>
      {deleteTarget && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"><section role="dialog" aria-modal="true" aria-labelledby="delete-workspace-title" className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-2xl"><h2 id="delete-workspace-title" className="text-xl font-semibold">Delete workspace?</h2><p className="mt-3 text-sm text-muted-foreground">This will close and remove tenant access for <strong className="text-foreground">{deleteTarget.name}</strong> (<code>{deleteTarget.slug}</code>). Historical tenant and audit data is retained. Workspaces with issued invoices or verified payments cannot be deleted.</p><label className="mt-4 grid gap-1.5 text-sm">Type the workspace slug to confirm: <code>{deleteTarget.slug}</code><input value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2" autoComplete="off" /></label>{error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}<div className="mt-5 flex justify-end gap-2"><button type="button" disabled={deleting} onClick={() => { setDeleteTarget(null); setDeleteConfirmation(''); }} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button><button type="button" disabled={deleting || deleteConfirmation !== deleteTarget.slug} onClick={() => void deleteWorkspace()} className="rounded-lg bg-destructive px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{deleting ? 'Deleting…' : 'Delete workspace'}</button></div></section></div>}
      {createOpen && <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/40 p-4 sm:items-center" role="presentation"><section role="dialog" aria-modal="true" aria-labelledby="create-workspace-title" className="my-4 w-full max-w-2xl rounded-2xl border border-border bg-card p-5 shadow-2xl sm:p-7"><div className="flex items-start justify-between gap-4"><div><h2 id="create-workspace-title" className="text-xl font-semibold">Create Workspace</h2><p className="mt-1 text-sm text-muted-foreground">Provision a tenant and invite its Organization Admin.</p></div><button type="button" onClick={() => setCreateOpen(false)} aria-label="Close" className="rounded-lg border px-3 py-1.5 text-sm">Close</button></div>
      <form onSubmit={submitCreate} className="mt-5 grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1.5 text-sm">Workspace name<input required minLength={2} maxLength={120} value={draft.organizationName} onChange={(event) => { const value = event.target.value; setDraft((current) => ({ ...current, organizationName: value, ...(!slugEdited ? { slug: value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) } : {}) })); }} className="rounded-lg border border-border bg-background px-3 py-2" /></label>
        <label className="grid gap-1.5 text-sm">Workspace slug<input required minLength={2} maxLength={60} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={draft.slug} onChange={(event) => { setSlugEdited(true); setDraft((current) => ({ ...current, slug: event.target.value.toLowerCase() })); }} className="rounded-lg border border-border bg-background px-3 py-2" /></label>
        <label className="grid gap-1.5 text-sm">Organization contact email <span className="text-xs text-muted-foreground">Optional</span><input type="email" maxLength={254} value={draft.organizationEmail} onChange={(event) => setDraft((current) => ({ ...current, organizationEmail: event.target.value }))} className="rounded-lg border border-border bg-background px-3 py-2" /></label>
        <label className="grid gap-1.5 text-sm">Organization Admin name<input required minLength={2} maxLength={120} value={draft.adminFullName} onChange={(event) => setDraft((current) => ({ ...current, adminFullName: event.target.value }))} className="rounded-lg border border-border bg-background px-3 py-2" /></label>
        <label className="grid gap-1.5 text-sm">Organization Admin email<input required type="email" maxLength={254} value={draft.adminEmail} onChange={(event) => setDraft((current) => ({ ...current, adminEmail: event.target.value }))} className="rounded-lg border border-border bg-background px-3 py-2" /></label>
        <label className="grid gap-1.5 text-sm">Subscription plan<select required value={draft.planId} onChange={(event) => setDraft((current) => ({ ...current, planId: event.target.value, billingInterval: '' }))} className="rounded-lg border border-border bg-background px-3 py-2"><option value="">Select active plan</option>{plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}</select>{plans.length === 0 && <span className="text-xs text-amber-700">No active HRM plans are available. Configure a plan before creating a workspace.</span>}</label>
        <label className="grid gap-1.5 text-sm">Billing cycle (optional)<select value={draft.billingInterval} onChange={(event) => setDraft((current) => ({ ...current, billingInterval: event.target.value }))} className="rounded-lg border border-border bg-background px-3 py-2"><option value="">No catalog price (complimentary)</option>{['MONTHLY', 'YEARLY'].filter((interval) => selectedPlan?.prices?.some((price) => price.isActive !== false && price.currency === 'INR' && price.amountMinor > 0 && price.billingInterval === interval)).map((interval) => <option key={interval} value={interval}>{interval === 'MONTHLY' ? 'Monthly' : 'Yearly'}</option>)}</select></label>
        <label className="grid gap-1.5 text-sm">Subscription status<select value={draft.status} onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value }))} className="rounded-lg border border-border bg-background px-3 py-2"><option value="TRIAL">Trial</option><option value="ACTIVE">Active (admin assigned; no payment recorded)</option><option value="SUSPENDED">Suspended</option></select></label>
        {draft.status === 'TRIAL' && <label className="grid gap-1.5 text-sm">Trial duration (days)<input required type="number" min={1} max={90} value={draft.trialDays} onChange={(event) => setDraft((current) => ({ ...current, trialDays: event.target.value }))} className="rounded-lg border border-border bg-background px-3 py-2" /></label>}
        {selectedPlan && <div className="rounded-lg bg-muted/60 p-3 text-sm sm:col-span-2"><p className="font-medium">{selectedPlan.name} plan limits</p><p className="mt-1 text-muted-foreground">Registered users: {String(selectedPlan.entitlements?.maxUsers ?? 'Not specified')} | Employees: {String(selectedPlan.entitlements?.maxEmployees ?? selectedPlan.entitlements?.employeeLimit ?? 'Not specified')}</p><p className="mt-1 text-xs text-muted-foreground">Limits come from plan entitlements. Selecting a billing cycle assigns its catalog price; no payment is created.</p></div>}
        <label className="grid gap-1.5 text-sm sm:col-span-2">Provisioning reason<input required minLength={3} maxLength={500} value={draft.reason} onChange={(event) => setDraft((current) => ({ ...current, reason: event.target.value }))} placeholder="For example: complimentary pilot approved by the platform team" className="rounded-lg border border-border bg-background px-3 py-2" /></label>
        <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:col-span-2 sm:flex-row sm:justify-end"><button type="button" onClick={() => setCreateOpen(false)} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button><button disabled={creating || !plans.length} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{creating ? 'Creating workspace...' : 'Create workspace and invite admin'}</button></div>
      </form></section></div>}
    </section>
  );
}
