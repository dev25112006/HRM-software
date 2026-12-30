'use client';

import { formatCurrency } from '@/lib/currency';
import { calculateSubscriptionPrice, MIN_BILLABLE_EMPLOYEES, type SubscriptionBillingInterval } from '@hrm/shared';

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
  const [billingCountry, setBillingCountry] = useState('IN');
  const [billingCurrency, setBillingCurrency] = useState('INR');
  const [lockedBillingCurrency, setLockedBillingCurrency] = useState<string | null>(null);
  const [additionalEmployeeCapacity, setAdditionalEmployeeCapacity] = useState('0');
  const [assignmentStatus, setAssignmentStatus] = useState<'TRIAL' | 'ACTIVE'>('TRIAL');
  const [trialEndsAt, setTrialEndsAt] = useState(localDateInputValue());
  const [reviewOpen, setReviewOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailSubscription, setDetailSubscription] = useState<P.PlatformSubscription | null>(null);
  const [detailOrganization, setDetailOrganization] = useState<P.PlatformOrganization | null>(null);
  const [detailQuantity, setDetailQuantity] = useState('10');
  const [detailBusy, setDetailBusy] = useState(false);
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

  useEffect(() => {
    let active = true;
    if (!orgId) { setLockedBillingCurrency(null); return; }
    void P.fetchOrganizationSubscription(orgId).then((subscription) => {
      if (!active) return;
      if (subscription.billingCurrency) {
        setLockedBillingCurrency(subscription.billingCurrency);
        setBillingCurrency(subscription.billingCurrency);
        if (subscription.billingCountry) setBillingCountry(subscription.billingCountry);
      } else setLockedBillingCurrency(null);
    }).catch(() => { if (active) setLockedBillingCurrency(null); });
    return () => { active = false; };
  }, [orgId]);

  const selectedPlan = plans.find((plan) => plan.key === planKey);
  const employeeCount = selectedOrganization?._count?.employeeProfiles ?? 0;
  const planPrices = (selectedPlan?.prices ?? []).filter((price) => price.isActive !== false && price.pricingKind === 'BASE' && price.currency === billingCurrency && ['YEARLY', 'SIX_MONTHLY'].includes(price.billingInterval));
  const selectedPrice = planPrices.find((price) => price.id === priceId) ?? null;
  const addOnPrice = (selectedPlan?.prices ?? []).filter((price) => price.isActive !== false && price.pricingKind === 'ADD_ON' && price.currency === billingCurrency && price.billingInterval === selectedPrice?.billingInterval).sort((a, b) => b.version - a.version)[0] ?? null;
  const extraQuantity = Number(additionalEmployeeCapacity) || 0;
  const periodMonths = selectedPrice?.billingInterval === 'YEARLY' ? 12 : 6;
  const planEntitlements = selectedPlan?.entitlements ?? {};
  const taxByCurrency = planEntitlements.taxByCurrency && typeof planEntitlements.taxByCurrency === 'object' && !Array.isArray(planEntitlements.taxByCurrency)
    ? planEntitlements.taxByCurrency as Record<string, unknown> : {};
  const currencyTax = taxByCurrency[billingCurrency] && typeof taxByCurrency[billingCurrency] === 'object' && !Array.isArray(taxByCurrency[billingCurrency])
    ? taxByCurrency[billingCurrency] as Record<string, unknown> : {};
  const legacyTaxRate = billingCurrency === 'INR' ? planEntitlements.taxRateBasisPoints : undefined;
  const taxRateBasisPoints = currencyTax.taxRateBasisPoints ?? legacyTaxRate ?? null;
  const taxMode = currencyTax.taxMode === 'EXCLUSIVE' || currencyTax.taxMode === 'INCLUSIVE'
    ? currencyTax.taxMode
    : billingCurrency === 'INR' && planEntitlements.taxMode === 'EXCLUSIVE' ? 'EXCLUSIVE' : 'INCLUSIVE';
  const minimumBillableEmployees = typeof planEntitlements.minimumBillableEmployees === 'number' && Number.isSafeInteger(planEntitlements.minimumBillableEmployees)
    ? Math.max(MIN_BILLABLE_EMPLOYEES, planEntitlements.minimumBillableEmployees) : MIN_BILLABLE_EMPLOYEES;
  const includedEmployees = typeof planEntitlements.includedEmployees === 'number' && Number.isSafeInteger(planEntitlements.includedEmployees) && planEntitlements.includedEmployees >= 0
    ? planEntitlements.includedEmployees : 0;
  const discountBasisPoints = typeof planEntitlements.discountBasisPoints === 'number' && Number.isSafeInteger(planEntitlements.discountBasisPoints)
    ? planEntitlements.discountBasisPoints : null;
  const creditMinor = typeof planEntitlements.creditMinor === 'number' && Number.isSafeInteger(planEntitlements.creditMinor) && planEntitlements.creditMinor >= 0
    ? planEntitlements.creditMinor : 0;
  let assignmentPricing: ReturnType<typeof calculateSubscriptionPrice> | null = null;
  let assignmentPricingError: string | null = null;
  if (selectedPrice) {
    try {
      assignmentPricing = calculateSubscriptionPrice({
        planPriceMinor: (addOnPrice?.amountMinor ?? 0) * extraQuantity * periodMonths,
        perEmployeeMonthlyFeeMinor: selectedPrice.amountMinor,
        activeEmployees: employeeCount,
        interval: selectedPrice.billingInterval as SubscriptionBillingInterval,
        minimumBillableEmployees,
        includedEmployees,
        discountBasisPoints,
        creditMinor,
        taxRateBasisPoints: typeof taxRateBasisPoints === 'number' ? taxRateBasisPoints : null,
        taxMode,
      });
    } catch (cause) {
      assignmentPricingError = cause instanceof Error ? cause.message : 'Configured pricing is invalid.';
    }
  }
  const assignmentAmountMinor = assignmentPricing?.totalMinor ?? null;
  const selectorOptions = useMemo(() => selectedOrganization && !organizationOptions.some((org) => org.id === selectedOrganization.id)
    ? [selectedOrganization, ...organizationOptions] : organizationOptions, [organizationOptions, selectedOrganization]);
  const entitlementEntries = useMemo(() => Object.entries(selectedPlan?.entitlements ?? {}), [selectedPlan]);

  const selectPlan = (key: string) => {
    const plan = plans.find((item) => item.key === key);
    setPlanKey(key);
    setPriceId((plan?.prices ?? []).find((price) => price.isActive !== false && (price.pricingKind ?? 'BASE') === 'BASE' && price.currency === billingCurrency && ['YEARLY', 'SIX_MONTHLY'].includes(price.billingInterval))?.id ?? '');
  };
  const selectCountry = (country: string) => {
    const currency = country === 'IN' ? 'INR' : country === 'SA' ? 'SAR' : country === 'AE' ? 'AED' : 'USD';
    setBillingCountry(country);
    setBillingCurrency(currency);
    if (selectedPlan) setPriceId((selectedPlan.prices ?? []).find((price) => price.isActive !== false && (price.pricingKind ?? 'BASE') === 'BASE' && price.currency === currency && price.billingInterval === 'YEARLY')?.id ?? '');
  };

  const requestAssignment = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setMessage(null);
    if (assignmentStatus === 'ACTIVE' && !selectedPrice) {
      setError('An active subscription requires a configured price for this plan.');
      return;
    }
    if (assignmentPricingError) { setError(`Configured pricing cannot be calculated: ${assignmentPricingError}`); return; }
    if (extraQuantity > 0 && !addOnPrice) { setError('Configure an add-on rate for this plan, currency, and billing cycle first.'); return; }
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
        billingCountry,
        billingCurrency,
        employeeCount,
        additionalEmployeeCapacity: extraQuantity,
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

  const openDetails = async (organization: P.PlatformOrganization) => {
    setError(null);
    setMessage(null);
    setDetailOpen(true);
    setDetailOrganization(organization);
    setDetailSubscription(null);
    setDetailBusy(true);
    try {
      const subscription = await P.fetchOrganizationSubscription(organization.id);
      setDetailSubscription(subscription);
      setDetailQuantity(String(subscription.usage?.totalEmployeeCapacity ?? 10));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load subscription details');
    } finally {
      setDetailBusy(false);
    }
  };

  const scheduleDetailReduction = async () => {
    if (!detailOrganization || detailBusy) return;
    const quantity = Number(detailQuantity);
    if (!Number.isSafeInteger(quantity) || quantity < 10) {
      setError('Enter a whole employee capacity of at least 10.');
      return;
    }
    setDetailBusy(true);
    setError(null);
    setMessage(null);
    try {
      await P.scheduleEmployeeCapacityReduction(detailOrganization.id, quantity);
      const subscription = await P.fetchOrganizationSubscription(detailOrganization.id);
      setDetailSubscription(subscription);
      setMessage('Employee-capacity reduction scheduled successfully.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not schedule employee-capacity reduction');
    } finally {
      setDetailBusy(false);
    }
  };

  const cancelDetailReduction = async () => {
    if (!detailOrganization || detailBusy) return;
    setDetailBusy(true);
    setError(null);
    setMessage(null);
    try {
      await P.cancelEmployeeCapacityReduction(detailOrganization.id);
      const subscription = await P.fetchOrganizationSubscription(detailOrganization.id);
      setDetailSubscription(subscription);
      setMessage('Scheduled employee-capacity reduction cancelled.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel employee-capacity reduction');
    } finally {
      setDetailBusy(false);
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
        <label className="grid gap-1.5 text-sm font-medium text-slate-700">Billing country
          <select value={billingCountry} onChange={(event) => selectCountry(event.target.value)} disabled={Boolean(lockedBillingCurrency)} className="rounded-lg border border-slate-200 px-3 py-2.5 disabled:bg-slate-100"><option value="IN">India</option><option value="SA">Saudi Arabia</option><option value="AE">United Arab Emirates</option><option value="US">Other countries</option></select>
        </label>
        <div className="rounded-lg border border-slate-200 px-3 py-2.5 text-sm"><span className="text-slate-500">Locked billing currency</span><strong className="ml-2">{lockedBillingCurrency ?? billingCurrency}</strong>{lockedBillingCurrency && <span className="ml-2 text-xs text-slate-500">locked to this account</span>}</div>
        <label className="grid gap-1.5 text-sm font-medium text-slate-700">Billing cycle and per-employee monthly rate
          <select value={priceId} onChange={(event) => setPriceId(event.target.value)} className="rounded-lg border border-slate-200 px-3 py-2.5" disabled={!planPrices.length}>
            {!planPrices.length && <option value="">No active price configured</option>}
            {planPrices.map((price) => <option key={price.id} value={price.id}>{price.billingInterval.replace('_', ' ')} · {money(price.amountMinor, price.currency)}</option>)}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm font-medium text-slate-700">Additional employee capacity
          <input type="number" min="0" step="1" value={additionalEmployeeCapacity} onChange={(event) => setAdditionalEmployeeCapacity(event.target.value)} className="rounded-lg border border-slate-200 px-3 py-2.5" />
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
          <p className="mt-2">Workspace employees: {employeeCount} · minimum billable employees: 10 · selected billing cycle: {selectedPrice?.billingInterval.replace('_', ' ') ?? '—'}</p>
          <p className="mt-1">Base rate: {selectedPrice ? money(selectedPrice.amountMinor, billingCurrency) + ' per employee/month' : 'No active price'}</p>
          {extraQuantity > 0 && <p className="mt-1">Add-on: {addOnPrice ? String(extraQuantity) + ' employees × ' + money(addOnPrice.amountMinor, billingCurrency) + ' per employee/month' : 'No add-on price configured'}</p>}
          <p className="mt-1 font-semibold">Estimated cycle total: {assignmentAmountMinor == null ? '—' : money(assignmentAmountMinor, billingCurrency)}{selectedPrice && ' for ' + periodMonths + ' months'}</p>
          {assignmentPricing?.taxMinor != null && <p className="mt-1 text-xs text-slate-600">Tax: {money(assignmentPricing.taxMinor, billingCurrency)} ({assignmentPricing.taxMode === 'INCLUSIVE' ? 'included' : 'added'})</p>}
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
                  <td className="px-4 py-3 font-medium text-slate-900">{organization.name}</td><td className="px-4 py-3">{subscription?.plan?.name ?? 'No subscription'}{subscription?.scheduledChange && <small className="block text-blue-700">Scheduled: {subscription.scheduledChange.targetPlanName} on {new Date(subscription.scheduledChange.effectiveAt).toLocaleDateString()}</small>}</td><td className="px-4 py-3">{subscription?.price?.billingInterval?.replace('_', ' ') ?? '—'}</td><td className="px-4 py-3">{subscription?.price ? money(subscription.price.amountMinor, subscription.price.currency) : '—'}</td><td className="px-4 py-3">{subscription?.usage ? `${subscription.usage.registeredUsers} / ${subscription.usage.seatLimit ?? '∞'} users · ${subscription.usage.employeeCount} / ${subscription.usage.employeeLimit ?? '∞'} employees` : '—'}{subscription?.usage && <small className="block text-slate-500">{money(subscription.usage.perUserMonthlyFeeMinor, 'INR')} per registered user / month</small>}{subscription?.scheduledEmployeeCapacity != null && <small className="block text-amber-700">Scheduled employee capacity: {subscription.scheduledEmployeeCapacity} on {subscription.scheduledEmployeeCapacityAt ? new Date(subscription.scheduledEmployeeCapacityAt).toLocaleDateString() : 'renewal'}</small>}</td><td className="px-4 py-3">{subscription?.usage?.billingTotalMinor == null ? '—' : `${money(subscription.usage.billingTotalMinor, 'INR')} / ${subscription.usage.billingInterval?.toLowerCase() ?? 'cycle'}`}</td>
                  <td className="px-4 py-3"><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-medium">{currentStatus(subscription)}</span></td><td className="px-4 py-3">{expiry ? new Date(expiry).toLocaleDateString() : '—'}</td>
                  <td className="px-4 py-3"><div className="flex flex-col gap-2">{subscription && <button type="button" onClick={() => void openDetails(organization)} className="rounded border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700">View details</button>}<select aria-label={`Change ${organization.name} subscription status`} value={subscription?.status ?? ''} onChange={(event) => void changeStatus(organization.id, event.target.value)} className="rounded border border-slate-200 px-2 py-1 text-xs" disabled={!subscription}>{statusOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div></td>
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

      {detailOpen && detailOrganization && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !detailBusy) setDetailOpen(false); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="subscription-detail-title" className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
          <div className="flex items-start justify-between gap-4"><div><h2 id="subscription-detail-title" className="text-lg font-semibold text-slate-900">{detailOrganization.name} subscription</h2><p className="mt-1 text-xs text-slate-500">Organization ID: {detailOrganization.id}</p></div><button type="button" disabled={detailBusy} onClick={() => setDetailOpen(false)} className="rounded border border-slate-200 px-3 py-1.5 text-sm">Close</button></div>
          {detailBusy && <p role="status" className="mt-4 text-sm text-slate-500">Loading subscription details…</p>}
          {!detailBusy && detailSubscription && <div className="mt-5 space-y-5">
            <dl className="grid gap-3 rounded-xl border border-slate-200 p-4 text-sm sm:grid-cols-2">
              <div><dt className="text-slate-500">Subscription ID</dt><dd className="font-medium">{detailSubscription.id}</dd></div>
              <div><dt className="text-slate-500">Plan / status</dt><dd className="font-medium">{detailSubscription.plan?.name ?? 'No plan'} / {detailSubscription.status}</dd></div>
              <div><dt className="text-slate-500">Billing country / currency</dt><dd className="font-medium">{detailSubscription.billingCountry ?? '—'} / {detailSubscription.billingCurrency ?? '—'}</dd></div>
              <div><dt className="text-slate-500">Billing cycle / renewal</dt><dd className="font-medium">{detailSubscription.price?.billingInterval?.replace('_', ' ') ?? '—'} / {detailSubscription.endsAt ? new Date(detailSubscription.endsAt).toLocaleDateString() : '—'}</dd></div>
              <div><dt className="text-slate-500">Base / purchased employee capacity</dt><dd className="font-medium">{detailSubscription.usage?.baseEmployeeCapacity ?? 0} / {detailSubscription.usage?.purchasedAdditionalEmployeeCapacity ?? 0}</dd></div>
              <div><dt className="text-slate-500">Total / active employees</dt><dd className="font-medium">{detailSubscription.usage?.totalEmployeeCapacity ?? 0} / {detailSubscription.usage?.activeEmployees ?? 0}</dd></div>
              <div><dt className="text-slate-500">Registered accounts</dt><dd className="font-medium">{detailSubscription.usage?.registeredUsers ?? 0}</dd></div>
              <div><dt className="text-slate-500">Base / add-on prices</dt><dd className="font-medium">{detailSubscription.price ? money(detailSubscription.price.amountMinor, detailSubscription.price.currency) : '—'} / {detailSubscription.usage?.perUserMonthlyFeeMinor == null ? '—' : money(detailSubscription.usage.perUserMonthlyFeeMinor, detailSubscription.billingCurrency ?? 'INR')}</dd></div>
            </dl>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
              <p className="text-sm font-semibold text-amber-900">Scheduled employee reduction</p>
              {detailSubscription.scheduledEmployeeCapacity != null ? <p className="mt-1 text-sm text-amber-800">Capacity {detailSubscription.scheduledEmployeeCapacity} effective {detailSubscription.scheduledEmployeeCapacityAt ? new Date(detailSubscription.scheduledEmployeeCapacityAt).toLocaleDateString() : 'at renewal'}.</p> : <p className="mt-1 text-sm text-amber-800">No pending reduction.</p>}
              <div className="mt-3 flex flex-wrap items-end gap-3"><label className="grid gap-1 text-xs font-medium text-slate-700">Requested capacity<input type="number" min="10" step="1" value={detailQuantity} onChange={(event) => setDetailQuantity(event.target.value)} className="w-36 rounded border border-slate-200 px-3 py-2 text-sm" /></label><button type="button" disabled={detailBusy} onClick={() => void scheduleDetailReduction()} className="rounded bg-amber-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">{detailBusy ? 'Working…' : 'Schedule reduction'}</button>{detailSubscription.scheduledEmployeeCapacity != null && <button type="button" disabled={detailBusy} onClick={() => void cancelDetailReduction()} className="rounded border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-50">Cancel scheduled reduction</button>}</div>
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <section className="rounded-xl border border-slate-200 p-4"><h3 className="text-sm font-semibold">Payment history</h3><div className="mt-3 space-y-2">{detailSubscription.payments?.length ? detailSubscription.payments.map((payment) => <div key={payment.id} className="rounded bg-slate-50 p-2 text-xs"><strong>{payment.status}</strong> · {money(payment.amountMinor, payment.currency)} · {new Date(payment.createdAt).toLocaleString()}<p className="mt-1 text-slate-500">{payment.provider} · {payment.providerPaymentId}</p></div>) : <p className="text-xs text-slate-500">No payments recorded.</p>}</div></section>
              <section className="rounded-xl border border-slate-200 p-4"><h3 className="text-sm font-semibold">Discount / redemption history</h3><div className="mt-3 space-y-2">{detailSubscription.redemptions?.length ? detailSubscription.redemptions.map((redemption) => <div key={redemption.id} className="rounded bg-slate-50 p-2 text-xs"><strong>{redemption.discount.code}</strong> · {redemption.status}{redemption.discount.isFoundingOffer ? ' · Founding offer' : ''}<p className="mt-1 text-slate-500">{money(redemption.originalTotalMinor, redemption.order.currency)} original · {money(redemption.discountMinor, redemption.order.currency)} discount · {money(redemption.finalTotalMinor, redemption.order.currency)} final</p></div>) : <p className="text-xs text-slate-500">No discounts or redemptions recorded.</p>}</div></section>
            </div>
            <section className="rounded-xl border border-slate-200 p-4"><h3 className="text-sm font-semibold">Subscription events</h3><div className="mt-3 max-h-48 space-y-2 overflow-y-auto">{detailSubscription.events?.length ? detailSubscription.events.map((event) => <div key={event.id} className="rounded bg-slate-50 p-2 text-xs"><strong>{event.action}</strong><p className="mt-1 text-slate-500">{new Date(event.createdAt).toLocaleString()}{event.actor ? ` · ${event.actor.firstName} ${event.actor.lastName}` : ''}</p></div>) : <p className="text-xs text-slate-500">No subscription events recorded.</p>}</div></section>
          </div>}
        </section>
      </div>}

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
