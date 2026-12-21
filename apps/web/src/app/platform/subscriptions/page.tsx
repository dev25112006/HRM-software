'use client';

import { formatCurrency } from '@/lib/currency';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as P from '@/lib/platform';
import { localDateInputValue } from '@/lib/date-input';

const pageSize = 25;
const statusOptions = [
  { value: 'TRIAL', label: 'Trial' }, { value: 'ACTIVE', label: 'Active' },
  { value: 'PAST_DUE', label: 'Past due' }, { value: 'SUSPENDED', label: 'Suspended' },
  { value: 'CANCELLED', label: 'Cancelled' },
];
const filterStatusOptions = [...statusOptions, { value: 'EXPIRED', label: 'Expired' }];

function money(amountMinor: number, currency: string) {
  try { return formatCurrency(amountMinor / 100, currency); }
  catch { return `${currency} ${(amountMinor / 100).toFixed(2)}`; }
}

function currentStatus(subscription: P.PlatformSubscription | null) {
  if (!subscription) return 'Unassigned';
  const expiry = subscription.status === 'TRIAL' ? subscription.trialEndsAt : subscription.endsAt;
  if (expiry && new Date(expiry).getTime() < Date.now() && !['CANCELLED', 'SUSPENDED'].includes(subscription.status)) return 'EXPIRED';
  return subscription.status;
}

export default function PlatformSubscriptionsPage() {
  const [rows, setRows] = useState<P.PlatformSubscriptionOverviewRow[]>([]);
  const [meta, setMeta] = useState<P.Paginated<P.PlatformSubscriptionOverviewRow>['meta'] | null>(null);
  const [plans, setPlans] = useState<P.PlatformPlan[]>([]);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [statusInput, setStatusInput] = useState('');
  const [filters, setFilters] = useState({ search: '', status: '' });
  const [organizationSearch, setOrganizationSearch] = useState('');
  const [organizationOptions, setOrganizationOptions] = useState<P.PlatformOrganization[]>([]);
  const [selectedOrganization, setSelectedOrganization] = useState<P.PlatformOrganization | null>(null);
  const [organizationLoading, setOrganizationLoading] = useState(false);
  const [organizationError, setOrganizationError] = useState<string | null>(null);
  const [orgId, setOrgId] = useState('');
  const [planKey, setPlanKey] = useState('');
  const [priceId, setPriceId] = useState('');
  const [assignmentStatus, setAssignmentStatus] = useState<'TRIAL' | 'ACTIVE'>('TRIAL');
  const [trialEndsAt, setTrialEndsAt] = useState(localDateInputValue());
  const [reviewOpen, setReviewOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const loadRequestGeneration = useRef(0);

  const load = useCallback(async () => {
    const requestGeneration = ++loadRequestGeneration.current;
    setLoading(true);
    setError(null);
    try {
      const [result, availablePlans] = await Promise.all([
        P.fetchPlatformSubscriptions({ page, limit: pageSize, search: filters.search, status: filters.status }),
        P.fetchPlans(),
      ]);
      if (requestGeneration === loadRequestGeneration.current) {
        setRows(result.data);
        setMeta(result.meta);
        setPage((current) => current === result.meta.page ? current : result.meta.page);
        setPlans(availablePlans);
      }
    } catch (err) {
      if (requestGeneration === loadRequestGeneration.current) {
        setError(err instanceof Error ? err.message : 'Failed to load subscriptions');
      }
    } finally {
      if (requestGeneration === loadRequestGeneration.current) setLoading(false);
    }
  }, [filters, page]);

  useEffect(() => {
    void load();
    return () => { loadRequestGeneration.current += 1; };
  }, [load]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      setOrganizationLoading(true);
      setOrganizationError(null);
      try {
        const result = await P.fetchPlatformOrganizations({ page: 1, limit: 100, search: organizationSearch.trim() });
        if (active) setOrganizationOptions(result.data);
      } catch (err) {
        if (active) setOrganizationError(err instanceof Error ? err.message : 'Could not search organizations');
      } finally {
        if (active) setOrganizationLoading(false);
      }
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [organizationSearch]);

  const selectedPlan = plans.find((plan) => plan.key === planKey);
  const planPrices = (selectedPlan?.prices ?? []).filter((price) => price.isActive !== false && price.currency === 'INR' && price.billingInterval === 'MONTHLY');
  const selectedPrice = planPrices.find((price) => price.id === priceId) ?? null;
  const selectorOptions = useMemo(() => selectedOrganization && !organizationOptions.some((org) => org.id === selectedOrganization.id)
    ? [selectedOrganization, ...organizationOptions] : organizationOptions, [organizationOptions, selectedOrganization]);
  const entitlementEntries = useMemo(() => Object.entries(selectedPlan?.entitlements ?? {}), [selectedPlan]);

  const selectPlan = (key: string) => {
    const plan = plans.find((item) => item.key === key);
    setPlanKey(key);
    setPriceId((plan?.prices ?? []).find((price) => price.isActive !== false && price.currency === 'INR' && price.billingInterval === 'MONTHLY')?.id ?? '');
  };

  const requestAssignment = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setMessage(null);
    if (assignmentStatus === 'ACTIVE' && !selectedPrice) {
      setError('An active subscription requires a configured price for this plan.');
      return;
    }
    setReviewOpen(true);
  };

  const assign = async () => {
    if (!orgId || !planKey || saving) return;
    setSaving(true);
    setError(null);
    try {
      await P.assignSubscription(orgId, {
        planKey,
        priceId: selectedPrice?.id,
        status: assignmentStatus,
        trialEndsAt: assignmentStatus === 'TRIAL' && trialEndsAt ? new Date(`${trialEndsAt}T23:59:59`).toISOString() : undefined,
      });
      setReviewOpen(false);
      setMessage('Subscription assignment saved. The organization list has been refreshed with its plan, status, seats, renewal date, and monthly total.');
      setOrgId('');
      setSelectedOrganization(null);
      setOrganizationSearch('');
      setPlanKey('');
      setPriceId('');
      setTrialEndsAt('');
      setAssignmentStatus('TRIAL');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to assign subscription');
      setReviewOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (organizationId: string, next: string) => {
    setError(null);
    try {
      await P.updateSubscriptionStatus(organizationId, next);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status');
    }
  };

  const applyFilters = (event: React.FormEvent) => {
    event.preventDefault();
    setPage(1);
    setFilters({ search: searchInput.trim(), status: statusInput });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Subscriptions</h1>
        <p className="mt-1 text-sm text-slate-500">Assign a catalog plan to an organization and review its saved term, price, and status.</p>
      </div>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      {message && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{message}</div>}

      <form onSubmit={requestAssignment} className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-card lg:grid-cols-2">
        <div className="grid gap-1.5 text-sm font-medium text-slate-700">
          <label htmlFor="organization-search">Search organizations</label>
          <input id="organization-search" value={organizationSearch} onChange={(event) => setOrganizationSearch(event.target.value)} placeholder="Name or slug" className="rounded-lg border border-slate-200 px-3 py-2.5" />
          <select aria-label="Organization" value={orgId} onChange={(event) => { const selected = selectorOptions.find((org) => org.id === event.target.value) ?? null; setOrgId(event.target.value); setSelectedOrganization(selected); }} className="rounded-lg border border-slate-200 px-3 py-2.5" required>
            <option value="">Select organization</option>
            {selectorOptions.map((org) => <option key={org.id} value={org.id}>{org.name} · {org.status}</option>)}
          </select>
          {organizationLoading && <span role="status" className="text-xs text-slate-500">Searching organizations…</span>}
          {organizationError && <span role="alert" className="text-xs text-red-600">{organizationError}</span>}
          {!organizationLoading && !organizationError && organizationSearch.trim() && organizationOptions.length === 0 && <span className="text-xs text-slate-500">No matching organizations.</span>}
        </div>
        <label className="grid gap-1.5 text-sm font-medium text-slate-700">Plan
          <select value={planKey} onChange={(event) => selectPlan(event.target.value)} className="rounded-lg border border-slate-200 px-3 py-2.5" required>
            <option value="">Select plan</option>
            {plans.filter((plan) => plan.isActive && plan.product?.slug === 'hrm' && plan.product.isActive).map((plan) => <option key={plan.id} value={plan.key}>{plan.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm font-medium text-slate-700">Billing cycle and price
          <select value={priceId} onChange={(event) => setPriceId(event.target.value)} className="rounded-lg border border-slate-200 px-3 py-2.5" disabled={!planPrices.length}>
            {!planPrices.length && <option value="">No active price configured</option>}
            {planPrices.map((price) => <option key={price.id} value={price.id}>{price.billingInterval.replace('_', ' ')} · {money(price.amountMinor, price.currency)}</option>)}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm font-medium text-slate-700">Assignment status
          <select value={assignmentStatus} onChange={(event) => setAssignmentStatus(event.target.value as 'TRIAL' | 'ACTIVE')} className="rounded-lg border border-slate-200 px-3 py-2.5">
            <option value="TRIAL">Trial</option><option value="ACTIVE" disabled={!selectedPrice}>Active (requires an active catalog price)</option>
          </select>
        </label>
        {assignmentStatus === 'TRIAL' && <label className="grid gap-1.5 text-sm font-medium text-slate-700">Trial end date (optional)
          <input type="date" value={trialEndsAt} onChange={(event) => setTrialEndsAt(event.target.value)} min={localDateInputValue()} className="rounded-lg border border-slate-200 px-3 py-2.5" />
        </label>}
        {selectedPlan && <div className="rounded-lg bg-slate-50 p-4 text-sm text-slate-700 lg:col-span-2">
          <p className="font-semibold text-slate-900">{selectedPlan.name}</p>
          {selectedPlan.description && <p className="mt-1">{selectedPlan.description}</p>}
          <p className="mt-2">{selectedPrice ? `${selectedPrice.billingInterval.replace('_', ' ')} · ${money(selectedPrice.amountMinor, selectedPrice.currency)}` : 'No active price. Trial assignments only.'}</p>
          {entitlementEntries.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{entitlementEntries.map(([key, value]) => <span key={key} className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs">{key.replaceAll(/([A-Z])/g, ' $1')}: {Array.isArray(value) ? value.join(', ') : String(value)}</span>)}</div>}
        </div>}
        <div className="flex items-center justify-between gap-3 lg:col-span-2">
          <p className="text-xs text-slate-500">Changes are recorded in the platform audit log. This admin assignment does not represent a verified payment.</p>
          <div className="flex flex-wrap items-center gap-3">{!plans.some((plan) => plan.isActive && plan.product?.slug === 'hrm' && plan.product.isActive) && <span className="text-xs text-amber-700">No active HRM plans are configured. Configure a plan and monthly price first.</span>}<button disabled={!orgId || !planKey || organizationLoading || !selectedPlan?.isActive || !selectedPlan.product?.isActive} className="shrink-0 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50">Review assignment</button></div>
        </div>
      </form>

      <form onSubmit={applyFilters} className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <label className="grid gap-1 text-sm">Organization search<input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} className="rounded-lg border border-slate-200 px-3 py-2" placeholder="Name or slug" /></label>
        <label className="grid gap-1 text-sm">Subscription status<select value={statusInput} onChange={(event) => setStatusInput(event.target.value)} className="rounded-lg border border-slate-200 px-3 py-2"><option value="">All statuses</option><option value="UNASSIGNED">Unassigned</option>{filterStatusOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        <button className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-white">Apply filters</button>
      </form>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-card">
        {loading && <div role="status" className="border-b px-4 py-3 text-sm text-slate-500">Loading subscriptions…</div>}
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500"><tr><th className="px-4 py-3">Organization</th><th className="px-4 py-3">Plan</th><th className="px-4 py-3">Cycle</th><th className="px-4 py-3">Plan price</th><th className="px-4 py-3">Users / employees</th><th className="px-4 py-3">Billing total</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Expires</th><th className="px-4 py-3">Change status</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(({ organization, subscription }) => {
                const expiry = subscription?.status === 'TRIAL' ? subscription.trialEndsAt : subscription?.endsAt;
                return <tr key={organization.id} className="hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-slate-900">{organization.name}</td><td className="px-4 py-3">{subscription?.plan?.name ?? 'No subscription'}{subscription?.scheduledChange && <small className="block text-blue-700">Scheduled: {subscription.scheduledChange.targetPlanName} on {new Date(subscription.scheduledChange.effectiveAt).toLocaleDateString()}</small>}</td><td className="px-4 py-3">{subscription?.price?.billingInterval?.replace('_', ' ') ?? '—'}</td><td className="px-4 py-3">{subscription?.usage?.flatMonthlyFeeMinor == null ? '—' : money(subscription.usage.flatMonthlyFeeMinor, subscription.price?.currency ?? 'INR')}</td><td className="px-4 py-3">{subscription?.usage ? `${subscription.usage.registeredUsers} / ${subscription.usage.seatLimit ?? '∞'} users · ${subscription.usage.employeeCount} / ${subscription.usage.employeeLimit ?? '∞'} employees` : '—'}{subscription?.usage && <small className="block text-slate-500">{money(subscription.usage.perUserMonthlyFeeMinor, 'INR')} per registered user / month</small>}</td><td className="px-4 py-3">{subscription?.usage?.billingTotalMinor == null ? '—' : `${money(subscription.usage.billingTotalMinor, 'INR')} / ${subscription.usage.billingInterval?.toLowerCase() ?? 'cycle'}`}</td>
                  <td className="px-4 py-3"><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-medium">{currentStatus(subscription)}</span></td><td className="px-4 py-3">{expiry ? new Date(expiry).toLocaleDateString() : '—'}</td>
                  <td className="px-4 py-3">{subscription && <select aria-label={`Change ${organization.name} subscription status`} value={subscription.status} onChange={(event) => void changeStatus(organization.id, event.target.value)} className="rounded border border-slate-200 px-2 py-1 text-xs">{statusOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>}</td>
                </tr>;
              })}
              {!loading && !error && rows.length === 0 && <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-500">No organizations match these filters.</td></tr>}
              {!loading && error && rows.length === 0 && <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-500">Subscriptions could not be loaded.</td></tr>}
            </tbody>
          </table>
        </div>
        {meta && <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm text-slate-600">
          <span>{meta.total} organizations · Page {meta.page} of {meta.totalPages}</span>
          <div className="flex gap-2"><button type="button" disabled={loading || meta.page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))} className="rounded border px-3 py-1.5 disabled:opacity-50">Previous</button><button type="button" disabled={loading || meta.page >= meta.totalPages} onClick={() => setPage((current) => current + 1)} className="rounded border px-3 py-1.5 disabled:opacity-50">Next</button></div>
        </div>}
      </div>

      {reviewOpen && selectedOrganization && selectedPlan && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setReviewOpen(false); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="assignment-review-title" className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
          <h2 id="assignment-review-title" className="text-lg font-semibold text-slate-900">Confirm subscription assignment</h2>
          <dl className="mt-4 space-y-3 text-sm"><div className="flex justify-between gap-4"><dt className="text-slate-500">Organization</dt><dd className="font-medium text-slate-900">{selectedOrganization.name}</dd></div><div className="flex justify-between gap-4"><dt className="text-slate-500">Plan</dt><dd className="font-medium text-slate-900">{selectedPlan.name}</dd></div><div className="flex justify-between gap-4"><dt className="text-slate-500">Price and cycle</dt><dd className="font-medium text-slate-900">{selectedPrice ? `${selectedPrice.billingInterval.replace('_', ' ')} · ${money(selectedPrice.amountMinor, selectedPrice.currency)}` : 'No price (trial only)'}</dd></div><div className="flex justify-between gap-4"><dt className="text-slate-500">Status</dt><dd className="font-medium text-slate-900">{assignmentStatus}{assignmentStatus === 'TRIAL' && trialEndsAt ? ` until ${new Date(`${trialEndsAt}T00:00:00`).toLocaleDateString()}` : ''}</dd></div></dl>
          <p className="mt-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">This administrative assignment changes entitlements. It does not confirm or create a payment transaction.</p>
          <div className="mt-6 flex justify-end gap-3"><button type="button" disabled={saving} onClick={() => setReviewOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm">Cancel</button><button type="button" disabled={saving} onClick={() => void assign()} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{saving ? 'Saving…' : 'Confirm assignment'}</button></div>
        </section>
      </div>}
    </div>
  );
}
