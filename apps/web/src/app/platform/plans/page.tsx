'use client';

import { useCallback, useEffect, useState } from 'react';
import * as P from '@/lib/platform';
import { apiFetch } from '@/lib/http';
import { formatCurrency } from '@/lib/currency';

type EntitlementDraft = {
  employeeLimit: string;
  userLimit: string;
  perUserMonthlyFee: string;
  minimumBillableEmployees: string;
  includedEmployees: string;
  discountBasisPoints: string;
  creditMinor: string;
  taxRateBasisPoints: string;
  taxMode: 'INCLUSIVE' | 'EXCLUSIVE';
  storageLimit: string;
  documentLimit: string;
  attendanceLocationRequired: boolean | null;
  features: Record<string, boolean>;
  modules: string[];
};
type PlanEdit = { name: string; description: string; tierRank: string; entitlements: EntitlementDraft; isActive: boolean };

const FEATURE_ENTITLEMENTS = [
  ['attendanceImageCapture', 'Attendance image capture'], ['advancedLeaveManagement', 'Advanced leave management'],
  ['advancedDocuments', 'Advanced document management'], ['detailedPayslips', 'Detailed payslips'],
  ['aiChatbot', 'AI chatbot'], ['assetManagement', 'Asset management'], ['employeeHelpdesk', 'Employee helpdesk'],
  ['trainingDevelopment', 'Training and development'], ['advancedAnalytics', 'Advanced analytics'],
] as const;
const blankEntitlements: EntitlementDraft = { employeeLimit: '', userLimit: '', perUserMonthlyFee: '', minimumBillableEmployees: '', includedEmployees: '', discountBasisPoints: '', creditMinor: '', taxRateBasisPoints: '', taxMode: 'EXCLUSIVE', storageLimit: '', documentLimit: '', attendanceLocationRequired: null, features: {}, modules: [] };
const blank: PlanEdit = { name: '', description: '', tierRank: '0', entitlements: blankEntitlements, isActive: false };

function asPlanEdit(plan: P.PlatformPlan): PlanEdit {
  const values = plan.entitlements ?? {};
  return {
    name: plan.name,
    description: plan.description ?? '',
    tierRank: String((plan as P.PlatformPlan & { tierRank?: number }).tierRank ?? 0),
    isActive: plan.isActive,
    entitlements: {
      employeeLimit: values.maxEmployees == null ? String(values.employeeLimit ?? values.maxUsers ?? '') : String(values.maxEmployees),
      userLimit: values.maxUsers == null ? '' : String(values.maxUsers),
      perUserMonthlyFee: values.perUserMonthlyFeeMinor == null ? '' : String(values.perUserMonthlyFeeMinor),
      minimumBillableEmployees: values.minimumBillableEmployees == null ? '' : String(values.minimumBillableEmployees),
      includedEmployees: values.includedEmployees == null ? '' : String(values.includedEmployees),
      discountBasisPoints: values.discountBasisPoints == null ? '' : String(values.discountBasisPoints),
      creditMinor: values.creditMinor == null ? '' : String(values.creditMinor),
      taxRateBasisPoints: values.taxRateBasisPoints == null ? '' : String(values.taxRateBasisPoints),
      taxMode: values.taxMode === 'INCLUSIVE' ? 'INCLUSIVE' : 'EXCLUSIVE',
      storageLimit: values.maxStorageMb == null ? '' : String(values.maxStorageMb),
      documentLimit: values.maxDocumentsPerEmployee == null ? '' : String(values.maxDocumentsPerEmployee),
      attendanceLocationRequired: typeof values.attendanceLocationRequired === 'boolean' ? values.attendanceLocationRequired : null,
      features: Object.fromEntries(FEATURE_ENTITLEMENTS.map(([key]) => [key, values[key] === true])),
      modules: Array.isArray(values.modules) ? values.modules.filter((value): value is string => typeof value === 'string') : [],
    },
  };
}

function buildEntitlements(draft: EntitlementDraft) {
  const entitlements: Record<string, unknown> = { modules: [...new Set(draft.modules)] };
  if (draft.attendanceLocationRequired !== null) entitlements.attendanceLocationRequired = draft.attendanceLocationRequired;
  if (draft.employeeLimit !== '') { const limit = Number(draft.employeeLimit); if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('Employee limit must be a non-negative whole number.'); entitlements.maxEmployees = limit; }
  if (draft.userLimit !== '') { const limit = Number(draft.userLimit); if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('Registered-user limit must be a non-negative whole number.'); entitlements.maxUsers = limit; }
  if (draft.perUserMonthlyFee !== '') {
    const fee = Number(draft.perUserMonthlyFee);
    if (!Number.isSafeInteger(fee) || fee < 0) throw new Error('Per-user monthly price must be a non-negative whole number of paise.');
    entitlements.perUserMonthlyFeeMinor = fee;
  }
  const pricingFields = [
    ['minimumBillableEmployees', draft.minimumBillableEmployees, 0, 'Minimum billable employees'],
    ['includedEmployees', draft.includedEmployees, 0, 'Included employees'],
    ['discountBasisPoints', draft.discountBasisPoints, 10000, 'Discount (basis points)'],
    ['creditMinor', draft.creditMinor, Number.MAX_SAFE_INTEGER, 'Credit (currency minor units)'],
    ['taxRateBasisPoints', draft.taxRateBasisPoints, 1000000, 'Tax rate (basis points)'],
  ] as const;
  for (const [key, raw, maximum, label] of pricingFields) {
    if (!raw) continue;
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < 0 || value > maximum) throw new Error(`${label} must be a non-negative whole number${maximum === Number.MAX_SAFE_INTEGER ? '' : ` no greater than ${maximum}`}.`);
    entitlements[key] = value;
  }
  if (draft.taxRateBasisPoints !== '') entitlements.taxMode = draft.taxMode;
  if (draft.storageLimit !== '') {
    const storage = Number(draft.storageLimit);
    if (!Number.isSafeInteger(storage) || storage < 0) throw new Error('Storage limit must be a non-negative whole number in MB.');
    entitlements.maxStorageMb = storage;
  }
  if (draft.documentLimit !== '') { const limit = Number(draft.documentLimit); if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('Document limit must be a non-negative whole number per employee.'); entitlements.maxDocumentsPerEmployee = limit; }
  for (const [key] of FEATURE_ENTITLEMENTS) entitlements[key] = draft.features[key] === true;
  return entitlements;
}

function friendlyPlanError(error: unknown): string {
  const message = error instanceof Error ? error.message : 'Could not save plan.';
  if (message.includes('INVALID_PLAN_ENTITLEMENT:modules')) return 'Choose modules from the supported module list. Module access must be sent as an array of module keys.';
  if (message.includes('INVALID_PLAN_ENTITLEMENT:maxUsers') || message.includes('INVALID_PLAN_ENTITLEMENT:maxEmployees') || message.includes('INVALID_PLAN_ENTITLEMENT:employeeLimit')) return 'Registered-user limit must be a non-negative whole number.';
  if (message.includes('INVALID_PLAN_ENTITLEMENT:maxStorageMb')) return 'Storage limit must be a non-negative whole number in MB.';
  if (message.includes('PLAN_ENTITLEMENTS_MUST_BE_AN_OBJECT')) return 'Plan entitlements must be an object containing limits and a modules array.';
  if (message.includes('UNSUPPORTED_PLAN_ENTITLEMENT:')) return 'Remove unsupported entitlement fields. Supported fields include maxUsers, perUserMonthlyFeeMinor, maxStorageMb, and modules.';
  return message;
}

async function adminPost(path: string, payload: unknown) {
  const res = await apiFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const body = await res.json();
  if (!res.ok) {
    const message = body?.message ?? `HTTP ${res.status}`;
    throw new Error(Array.isArray(message) ? message.join(', ') : message);
  }
  return body;
}

export default function PlatformPlansPage() {
  const [plans, setPlans] = useState<P.PlatformPlan[]>([]);
  const [moduleOptions, setModuleOptions] = useState<P.PlanModuleOption[]>([]);
  const [edits, setEdits] = useState<Record<string, PlanEdit>>({});
  const [key, setKey] = useState('');
  const [description, setDescription] = useState('');
  const [priceDraft, setPriceDraft] = useState<Record<string, { amount: string; interval: 'MONTHLY' | 'YEARLY' }>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rows, modules] = await Promise.all([P.fetchPlans(), P.fetchPlanModules()]);
      setPlans(rows);
      setModuleOptions(modules);
      setEdits(Object.fromEntries(rows.map((plan) => [plan.id, asPlanEdit(plan)])));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load plans');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const normalizedKey = key.trim().toLowerCase();
      if (!['professional', 'enterprise'].includes(normalizedKey)) throw new Error('Only Professional and Enterprise plans can be configured.');
      await P.createPlan({ key: normalizedKey, name: normalizedKey === 'professional' ? 'Professional' : 'Enterprise', description: description || undefined, isActive: false, tierRank: normalizedKey === 'professional' ? 1 : 2, entitlements: {} });
      setMessage('Plan created inactive. Configure registered-user limit, per-user fee, modules, and monthly flat fee before activation.');
      setKey('');
      setDescription('');
      await load();
    } catch (err) {
      setError(friendlyPlanError(err));
    }
  };

  const save = async (plan: P.PlatformPlan) => {
    const edit = edits[plan.id] ?? blank;
    setError(null);
    setMessage(null);
    try {
      const entitlements = buildEntitlements(edit.entitlements);
      await P.updatePlan(plan.id, {
        name: edit.name,
        description: edit.description || null,
        tierRank: Number(edit.tierRank),
        entitlements,
        isActive: edit.isActive,
      });
      setMessage(`${edit.name} saved. Existing plan IDs and price versions are preserved.`);
      await load();
    } catch (err) {
      setError(friendlyPlanError(err));
    }
  };

  const addPrice = async (plan: P.PlatformPlan) => {
    const draft = priceDraft[plan.id] ?? { amount: '', interval: 'MONTHLY' as const };
    setError(null);
    setMessage(null);
    try {
      const amountMinor = Number(draft.amount);
      if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new Error('Enter a positive amount in paise (minor currency units).');
      await adminPost(`/api/v1/admin/plans/${plan.id}/prices`, { amountMinor, currency: 'INR', interval: draft.interval });
      setPriceDraft({ ...priceDraft, [plan.id]: { ...draft, amount: '' } });
      setMessage('A new immutable price version was saved. Existing subscriptions retain their recorded price for the current billing period.');
      await load();
    } catch (err) {
      setError(friendlyPlanError(err));
    }
  };

  const updateEdit = (planId: string, changes: Partial<PlanEdit>) => {
    const current = edits[planId] ?? blank;
    setEdits({ ...edits, [planId]: { ...current, ...changes } });
  };

  const updateEntitlements = (planId: string, changes: Partial<EntitlementDraft>) => {
    const current = edits[planId] ?? blank;
    updateEdit(planId, { entitlements: { ...current.entitlements, ...changes } });
  };

  if (loading) return <div className="text-sm text-slate-500">Loading plans…</div>;

  return (
    <div className="space-y-6">
      <header><h1 className="text-2xl font-semibold tracking-tight text-slate-900">Subscription plans</h1><p className="mt-1 text-sm text-slate-600">Set each plan’s employee and storage limits, supported modules, and versioned prices.</p></header>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      {message && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{message}</div>}
      <aside className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
        <strong>Onboarding &amp; Offboarding entitlement:</strong> this module is provided by the Employee management module and is available to organizations only while their Enterprise subscription is active. Review the Enterprise plan’s active status and included modules below; employee records remain protected by lifecycle permissions.
      </aside>

      <form onSubmit={create} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-card sm:grid-cols-4">
        <select aria-label="Plan" value={key} onChange={(event) => setKey(event.target.value)} className="rounded-lg border px-3 py-2 text-sm" required><option value="">Choose approved plan</option><option value="professional">Professional</option><option value="enterprise">Enterprise</option></select>
        <input placeholder="Description" value={description} onChange={(event) => setDescription(event.target.value)} className="rounded-lg border px-3 py-2 text-sm" />
        <button className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Create inactive plan</button>
      </form>

      <div className="space-y-4">
        {plans.map((plan) => {
          const edit = edits[plan.id] ?? blank;
          const draft = priceDraft[plan.id] ?? { amount: '', interval: 'MONTHLY' as const };
          const listedKeys = new Set(moduleOptions.map((option) => option.key));
          const selectedUnknown = edit.entitlements.modules.filter((module) => !listedKeys.has(module)).map((module) => ({ key: module, label: `Unsupported module: ${module}` }));
          const options = [...moduleOptions, ...selectedUnknown];
          return (
            <article key={plan.id} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-card">
              <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-xs font-medium uppercase tracking-wide text-slate-500">{plan.key} · rank {(plan as P.PlatformPlan & { tierRank?: number }).tierRank ?? 0}</p><h2 className="text-lg font-semibold">{plan.name}</h2></div><span className={`rounded-full px-2 py-1 text-xs ${plan.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{plan.isActive ? 'Active' : 'Inactive'}</span></div>

              <div className="grid gap-3 md:grid-cols-3">
                <label className="text-xs text-slate-600">Display name<input value={edit.name} onChange={(event) => updateEdit(plan.id, { name: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                <label className="text-xs text-slate-600">Description<input value={edit.description} onChange={(event) => updateEdit(plan.id, { description: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                <label className="text-xs text-slate-600">Tier rank<input type="number" min="0" max="10000" value={edit.tierRank} onChange={(event) => updateEdit(plan.id, { tierRank: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
              </div>

              <fieldset className="space-y-3 rounded-lg border border-slate-200 p-3">
                <legend className="px-1 text-sm font-medium">Plan entitlements</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-xs text-slate-600">Maximum employees<input type="number" min="1" step="1" value={edit.entitlements.employeeLimit} onChange={(event) => updateEntitlements(plan.id, { employeeLimit: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Maximum registered users<input type="number" min="1" step="1" value={edit.entitlements.userLimit} onChange={(event) => updateEntitlements(plan.id, { userLimit: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={edit.entitlements.attendanceLocationRequired === true} onChange={(event) => updateEntitlements(plan.id, { attendanceLocationRequired: event.target.checked })} />Require location for attendance</label>
                  <label className="text-xs text-slate-600">Per-user monthly fee (paise)<input type="number" min="0" step="1" value={edit.entitlements.perUserMonthlyFee} onChange={(event) => updateEntitlements(plan.id, { perUserMonthlyFee: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Minimum billable employees (blank uses existing default)<input type="number" min="0" step="1" value={edit.entitlements.minimumBillableEmployees} onChange={(event) => updateEntitlements(plan.id, { minimumBillableEmployees: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Employees included in plan<input type="number" min="0" step="1" value={edit.entitlements.includedEmployees} onChange={(event) => updateEntitlements(plan.id, { includedEmployees: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Discount (basis points)<input type="number" min="0" max="10000" step="1" value={edit.entitlements.discountBasisPoints} onChange={(event) => updateEntitlements(plan.id, { discountBasisPoints: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Credit (currency minor units)<input type="number" min="0" step="1" value={edit.entitlements.creditMinor} onChange={(event) => updateEntitlements(plan.id, { creditMinor: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Tax rate (basis points, blank means unconfigured)<input type="number" min="0" max="1000000" step="1" value={edit.entitlements.taxRateBasisPoints} onChange={(event) => updateEntitlements(plan.id, { taxRateBasisPoints: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Tax mode<select value={edit.entitlements.taxMode} onChange={(event) => updateEntitlements(plan.id, { taxMode: event.target.value as 'INCLUSIVE' | 'EXCLUSIVE' })} className="mt-1 w-full rounded border px-3 py-2 text-sm"><option value="EXCLUSIVE">Added to price</option><option value="INCLUSIVE">Included in price</option></select></label>
                  <label className="text-xs text-slate-600">Storage limit (MB, blank means unset)<input type="number" min="0" step="1" value={edit.entitlements.storageLimit} onChange={(event) => updateEntitlements(plan.id, { storageLimit: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Document limit per employee (blank means unset)<input type="number" min="0" step="1" value={edit.entitlements.documentLimit} onChange={(event) => updateEntitlements(plan.id, { documentLimit: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{FEATURE_ENTITLEMENTS.map(([featureKey, label]) => <label key={featureKey} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.entitlements.features[featureKey] === true} onChange={(event) => updateEntitlements(plan.id, { features: { ...edit.entitlements.features, [featureKey]: event.target.checked } })} />{label}</label>)}</div>
                <div><p className="mb-2 text-xs font-medium text-slate-600">Included modules</p><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{options.map((option) => <label key={option.key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.entitlements.modules.includes(option.key)} onChange={(event) => updateEntitlements(plan.id, { modules: event.target.checked ? [...edit.entitlements.modules, option.key] : edit.entitlements.modules.filter((keyValue) => keyValue !== option.key) })} />{option.label}</label>)}</div><p className="mt-2 text-xs text-slate-500">The API saves module access as an array of supported keys, for example <code>[&quot;employees&quot;, &quot;attendance&quot;, &quot;leave&quot;]</code>.</p></div>
              </fieldset>

              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.isActive} onChange={(event) => updateEdit(plan.id, { isActive: event.target.checked })} /> Active (requires an INR monthly flat fee and configured modules)</label>
              <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex flex-wrap gap-2">{(plan.prices ?? []).map((price) => <span key={price.id} className="rounded-md bg-slate-100 px-2 py-1 text-xs">{formatCurrency(price.amountMinor / 100, price.currency)} / {price.billingInterval.toLowerCase()} · v{price.version}</span>)}{!plan.prices?.length && <span className="text-xs text-slate-500">No prices configured</span>}</div><button type="button" onClick={() => void save(plan)} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Save plan</button></div>
              <div className="flex flex-wrap items-end gap-2 border-t pt-3"><label className="text-xs text-slate-600">Billing interval<select value={draft.interval} onChange={(event) => setPriceDraft({ ...priceDraft, [plan.id]: { ...draft, interval: event.target.value as 'MONTHLY' | 'YEARLY' } })} className="mt-1 block rounded border px-3 py-2 text-sm"><option value="MONTHLY">Monthly</option><option value="YEARLY">Yearly</option></select></label><label className="text-xs text-slate-600">Price (paise per billing cycle)<input type="number" min="1" value={draft.amount} onChange={(event) => setPriceDraft({ ...priceDraft, [plan.id]: { ...draft, amount: event.target.value } })} placeholder={draft.interval === 'MONTHLY' ? 'e.g. 269900' : 'e.g. 2966600'} className="mt-1 block rounded border px-3 py-2 text-sm" /></label><button type="button" onClick={() => void addPrice(plan)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium">Add {draft.interval.toLowerCase()} price version</button></div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
