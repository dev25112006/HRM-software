'use client';

import { useCallback, useEffect, useState } from 'react';
import * as P from '@/lib/platform';
import { apiFetch } from '@/lib/http';
import { formatCurrency } from '@/lib/currency';
import { localDateTimeInputValue } from '@/lib/date-input';

type PricingDraft = Record<'INR' | 'USD' | 'AED' | 'SAR', { yearly: string; sixMonthly: string }>;
type CommercialPricingDraft = { base: PricingDraft; addOn: PricingDraft };
type TaxDraft = Record<'INR' | 'USD' | 'AED' | 'SAR', { rate: string; mode: 'INCLUSIVE' | 'EXCLUSIVE' }>;
function pricingDraft(prices: P.PlatformPlan['prices']): CommercialPricingDraft {
  const find = (kind: 'base' | 'addOn', currency: 'INR' | 'USD' | 'AED' | 'SAR', cycle: 'YEARLY' | 'SIX_MONTHLY') => {
    const price = (prices ?? []).find((item) => item.isActive !== false && item.pricingKind === (kind === 'base' ? 'BASE' : 'ADD_ON') && item.currency === currency && item.billingInterval === cycle);
    return price ? String(price.amountMinor / 100) : '';
  };
  const read = (kind: 'base' | 'addOn') => Object.fromEntries((['INR', 'USD', 'AED', 'SAR'] as const).map((currency) => {
    const yearly = find(kind, currency, 'YEARLY');
    const sixMonthly = currency === 'INR' ? find(kind, currency, 'SIX_MONTHLY') : '';
    return [currency, { yearly, sixMonthly }];
  })) as PricingDraft;
  return { base: read('base'), addOn: read('addOn') };
}

type EntitlementDraft = {
  employeeLimit: string;
  userLimit: string;
  perUserMonthlyFee: string;
  minimumBillableEmployees: string;
  includedEmployees: string;
  discountBasisPoints: string;
  creditMinor: string;
  taxByCurrency: TaxDraft;
  displayOrder: string;
  commercialPricing: CommercialPricingDraft;
  salesEnabled: boolean;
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
const blankTax: TaxDraft = { INR: { rate: '1800', mode: 'INCLUSIVE' }, USD: { rate: '', mode: 'INCLUSIVE' }, AED: { rate: '', mode: 'INCLUSIVE' }, SAR: { rate: '', mode: 'INCLUSIVE' } };
const blankCommercialPricing: CommercialPricingDraft = { base: { INR: { yearly: '', sixMonthly: '' }, USD: { yearly: '', sixMonthly: '' }, AED: { yearly: '', sixMonthly: '' }, SAR: { yearly: '', sixMonthly: '' } }, addOn: { INR: { yearly: '', sixMonthly: '' }, USD: { yearly: '', sixMonthly: '' }, AED: { yearly: '', sixMonthly: '' }, SAR: { yearly: '', sixMonthly: '' } } };
const blankEntitlements: EntitlementDraft = { employeeLimit: '', userLimit: '', perUserMonthlyFee: '', minimumBillableEmployees: '10', includedEmployees: '', discountBasisPoints: '', creditMinor: '', taxByCurrency: blankTax, displayOrder: '0', commercialPricing: blankCommercialPricing, salesEnabled: false, storageLimit: '', documentLimit: '', attendanceLocationRequired: null, features: {}, modules: [] };
const blank: PlanEdit = { name: '', description: '', tierRank: '0', entitlements: blankEntitlements, isActive: false };

function asPlanEdit(plan: P.PlatformPlan): PlanEdit {
  const values = plan.entitlements ?? {};
  const savedTaxes = values.taxByCurrency && typeof values.taxByCurrency === 'object' && !Array.isArray(values.taxByCurrency)
    ? values.taxByCurrency as Record<string, unknown> : {};
  const taxByCurrency = Object.fromEntries((['INR', 'USD', 'AED', 'SAR'] as const).map((currency) => {
    const saved = savedTaxes[currency] && typeof savedTaxes[currency] === 'object' && !Array.isArray(savedTaxes[currency])
      ? savedTaxes[currency] as Record<string, unknown> : {};
    const legacyRate = currency === 'INR' ? values.taxRateBasisPoints : undefined;
    const legacyMode = currency === 'INR' ? values.taxMode : undefined;
    return [currency, {
      rate: saved.taxRateBasisPoints == null ? (legacyRate == null ? (currency === 'INR' ? '1800' : '') : String(legacyRate)) : String(saved.taxRateBasisPoints),
      mode: saved.taxMode === 'EXCLUSIVE' || saved.taxMode === 'INCLUSIVE'
        ? saved.taxMode : legacyMode === 'EXCLUSIVE' ? 'EXCLUSIVE' : 'INCLUSIVE',
    }];
  })) as TaxDraft;
  return {
    name: plan.name,
    description: plan.description ?? '',
    tierRank: String((plan as P.PlatformPlan & { tierRank?: number }).tierRank ?? 0),
    isActive: plan.isActive,
    entitlements: {
      employeeLimit: values.maxEmployees == null ? String(values.employeeLimit ?? values.maxUsers ?? '') : String(values.maxEmployees),
      userLimit: values.maxUsers == null ? '' : String(values.maxUsers),
      perUserMonthlyFee: values.perUserMonthlyFeeMinor == null ? '' : String(values.perUserMonthlyFeeMinor),
      minimumBillableEmployees: values.minimumBillableEmployees == null ? '10' : String(values.minimumBillableEmployees),
      includedEmployees: values.includedEmployees == null ? '' : String(values.includedEmployees),
      discountBasisPoints: values.discountBasisPoints == null ? '' : String(values.discountBasisPoints),
      creditMinor: values.creditMinor == null ? '' : String(values.creditMinor),
      taxByCurrency,
      displayOrder: values.displayOrder == null ? '0' : String(values.displayOrder),
      commercialPricing: pricingDraft(plan.prices),
      salesEnabled: values.salesEnabled === true,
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
  entitlements.salesEnabled = draft.salesEnabled;
  if (draft.attendanceLocationRequired !== null) entitlements.attendanceLocationRequired = draft.attendanceLocationRequired;
  if (draft.employeeLimit !== '') { const limit = Number(draft.employeeLimit); if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('Employee limit must be a non-negative whole number.'); entitlements.maxEmployees = limit; }
  if (draft.userLimit !== '') { const limit = Number(draft.userLimit); if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('Registered-user limit must be a non-negative whole number.'); entitlements.maxUsers = limit; }
  if (draft.perUserMonthlyFee !== '') {
    const fee = Number(draft.perUserMonthlyFee);
    if (!Number.isSafeInteger(fee) || fee < 0) throw new Error('Per-user monthly price must be a non-negative whole number of paise.');
    entitlements.perUserMonthlyFeeMinor = fee;
  }
  const pricingFields = [
    ['minimumBillableEmployees', draft.minimumBillableEmployees, Number.MAX_SAFE_INTEGER, 'Minimum billable employees'],
    ['includedEmployees', draft.includedEmployees, 0, 'Included employees'],
    ['discountBasisPoints', draft.discountBasisPoints, 10000, 'Discount (basis points)'],
    ['creditMinor', draft.creditMinor, Number.MAX_SAFE_INTEGER, 'Credit (currency minor units)'],
    ['displayOrder', draft.displayOrder, Number.MAX_SAFE_INTEGER, 'Display order'],
  ] as const;
  for (const [key, raw, maximum, label] of pricingFields) {
    const normalizedRaw = key === 'minimumBillableEmployees' && !raw.trim() ? '10' : raw;
    if (!normalizedRaw) continue;
    const value = Number(normalizedRaw);
    if (key === 'minimumBillableEmployees' && (!Number.isSafeInteger(value) || value < 10)) {
      throw new Error('Minimum billable employees must be a whole number of at least 10.');
    }
    if (!Number.isSafeInteger(value) || value < 0 || value > maximum) throw new Error(`${label} must be a non-negative whole number${maximum === Number.MAX_SAFE_INTEGER ? '' : ` no greater than ${maximum}`}.`);
    if (key === 'minimumBillableEmployees' && value < 10) throw new Error('Minimum billable employees must be at least 10.');
    entitlements[key] = value;
  }
  const taxByCurrency: Record<string, { taxRateBasisPoints: number; taxMode: 'INCLUSIVE' | 'EXCLUSIVE' }> = {};
  for (const currency of ['INR', 'USD', 'AED', 'SAR'] as const) {
    const tax = draft.taxByCurrency[currency];
    if (!tax.rate) continue;
    const rate = Number(tax.rate);
    if (!Number.isSafeInteger(rate) || rate < 0 || rate > 1_000_000) throw new Error(`${currency} tax rate must be a non-negative whole number no greater than 1000000 basis points.`);
    taxByCurrency[currency] = { taxRateBasisPoints: rate, taxMode: tax.mode };
    if (currency === 'INR') {
      entitlements.taxRateBasisPoints = rate;
      entitlements.taxMode = tax.mode;
    }
  }
  entitlements.taxByCurrency = taxByCurrency;
  if (draft.storageLimit !== '') {
    const storage = Number(draft.storageLimit);
    if (!Number.isSafeInteger(storage) || storage < 0) throw new Error('Storage limit must be a non-negative whole number in MB.');
    entitlements.maxStorageMb = storage;
  }
  if (draft.documentLimit !== '') { const limit = Number(draft.documentLimit); if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('Document limit must be a non-negative whole number per employee.'); entitlements.maxDocumentsPerEmployee = limit; }
  for (const [key] of FEATURE_ENTITLEMENTS) entitlements[key] = draft.features[key] === true;
  return entitlements;
}

function CommercialPricingEditor({ value, onChange }: { value: CommercialPricingDraft; onChange: (value: CommercialPricingDraft) => void }) {
  const section = (kind: 'base' | 'addOn', title: string, description: string) => <fieldset className="rounded-xl border border-slate-200 p-4">
    <legend className="px-1 text-sm font-semibold">{title}</legend><p className="mb-3 text-xs text-slate-500">{description}</p>
    <div className="overflow-x-auto"><table className="w-full min-w-[600px] text-sm"><thead><tr className="border-b text-left text-xs text-slate-500"><th className="py-2 pr-3">Currency</th><th className="py-2 pr-3">Yearly  |  per employee/month</th><th className="py-2">Six-monthly  |  per employee/month</th></tr></thead><tbody>
      {(['INR', 'USD', 'AED', 'SAR'] as const).map((currency) => <tr key={currency} className="border-b last:border-0"><th className="py-2 pr-3 text-left font-medium">{currency}</th><td className="py-2 pr-3"><label className="sr-only">{currency} yearly {kind} rate</label><input aria-label={currency + ' yearly ' + kind + ' rate'} type="number" min="0.01" step="0.01" value={value[kind][currency].yearly} onChange={(event) => onChange({ ...value, [kind]: { ...value[kind], [currency]: { ...value[kind][currency], yearly: event.target.value } } })} className="w-full rounded border px-3 py-2" /></td><td className="py-2"><label className="sr-only">{currency} six-monthly {kind} rate</label><input aria-label={currency + ' six-monthly ' + kind + ' rate'} type="number" min="0.01" step="0.01" disabled={currency !== 'INR'} value={value[kind][currency].sixMonthly} onChange={(event) => onChange({ ...value, [kind]: { ...value[kind], [currency]: { ...value[kind][currency], sixMonthly: event.target.value } } })} className="w-full rounded border px-3 py-2 disabled:bg-slate-100" placeholder={currency === 'INR' ? 'Rate' : 'Yearly only'} /></td></tr>)}
    </tbody></table></div>
  </fieldset>;
  return <section className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/40 p-4"><div><h3 className="font-semibold">Currency and billing-cycle pricing</h3><p className="mt-1 text-xs text-slate-600">Rates are per employee per month. The checkout amount multiplies by employee count and by 12 months (yearly) or 6 months (six-monthly). International currencies are yearly only.</p></div>{section('base', 'Base plan rate', 'Used for the selected Professional or Enterprise plan.')}{section('addOn', 'Additional employee rate', 'Add-on capacity remains attached to this base subscription and follows its renewal.')}</section>;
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

function majorUnitToMinor(raw: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw new Error('Enter a positive price with no more than two decimal places for every currency and billing cycle.');
  const [whole, fraction = ''] = raw.split('.');
  const amountMinor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new Error('Every catalog price must be a positive amount in its currency.');
  return amountMinor;
}

async function persistCommercialPrices(plan: P.PlatformPlan, draft: CommercialPricingDraft) {
  const currencies = ['INR', 'USD', 'AED', 'SAR'] as const;
  for (const kind of ['base', 'addOn'] as const) {
    for (const currency of currencies) {
      const cycles = currency === 'INR' ? ['YEARLY', 'SIX_MONTHLY'] as const : ['YEARLY'] as const;
      for (const cycle of cycles) {
        const raw = cycle === 'YEARLY' ? draft[kind][currency].yearly : draft[kind][currency].sixMonthly;
        if (!raw.trim()) continue;
        const amountMinor = majorUnitToMinor(raw);
        const pricingKind = kind === 'base' ? 'BASE' : 'ADD_ON';
        const current = (plan.prices ?? []).find((price) => price.isActive !== false && price.pricingKind === pricingKind && price.currency === currency && price.billingInterval === cycle);
        if (current?.amountMinor === amountMinor) continue;
        await adminPost('/api/v1/admin/plans/' + plan.id + '/prices', { amountMinor, currency, interval: cycle, pricingKind });
      }
    }
  }
}

type DiscountDraft = { id?: string; name: string; description: string; code: string; discountType: 'PERCENTAGE' | 'FIXED_AMOUNT'; value: string; currency: string; eligiblePlanKeys: string[]; eligibleCurrencies: string[]; eligibleBillingCycles: Array<'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY' | 'ONE_TIME'>; minimumEmployees: string; allowStacking: boolean; startsAt: string; expiresAt: string; maxUses: string; maxUsesPerCustomer: string; isActive: boolean; isFoundingOffer: boolean; foundingOfferApproved: boolean };
const newDiscount = (): DiscountDraft => ({ name: '', description: '', code: '', discountType: 'PERCENTAGE', value: '', currency: '', eligiblePlanKeys: ['professional'], eligibleCurrencies: ['INR'], eligibleBillingCycles: ['YEARLY'], minimumEmployees: '0', allowStacking: false, startsAt: localDateTimeInputValue(), expiresAt: localDateTimeInputValue(new Date(Date.now() + 30 * 86400000)), maxUses: '', maxUsesPerCustomer: '1', isActive: false, isFoundingOffer: false, foundingOfferApproved: false });
function DiscountManagement() {
  const [rows, setRows] = useState<Array<DiscountDraft & { _count?: { redemptions: number } }>>([]);
  const [draft, setDraft] = useState<DiscountDraft>(newDiscount());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = async () => {
    setLoading(true);
    try { const response = await apiFetch('/api/v1/admin/discounts'); const body = await response.json(); if (!response.ok) throw new Error(body?.message || 'Could not load discounts.'); setRows(body); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not load discounts.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError(null); setNotice(null);
    try {
      const payload = { ...draft, value: Number(draft.value), minimumEmployees: Number(draft.minimumEmployees), currency: draft.discountType === 'FIXED_AMOUNT' ? draft.currency : undefined, maxUses: draft.maxUses ? Number(draft.maxUses) : undefined, maxUsesPerCustomer: Number(draft.maxUsesPerCustomer), startsAt: new Date(draft.startsAt).toISOString(), expiresAt: new Date(draft.expiresAt).toISOString() };
      await adminPost(draft.id ? '/api/v1/admin/discounts/' + draft.id + '/update' : '/api/v1/admin/discounts', payload);
      setNotice('Discount saved. Founding offers stay inactive until approved.'); setDraft(newDiscount()); await load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save discount.'); }
    finally { setSaving(false); }
  };
  const edit = (row: DiscountDraft) => setDraft({ ...row, value: String(row.value), minimumEmployees: String(row.minimumEmployees ?? 0), eligibleCurrencies: row.eligibleCurrencies?.length ? row.eligibleCurrencies : ['INR'], eligibleBillingCycles: row.eligibleBillingCycles?.length ? row.eligibleBillingCycles : ['YEARLY'], allowStacking: false, maxUses: row.maxUses == null ? '' : String(row.maxUses), maxUsesPerCustomer: String(row.maxUsesPerCustomer), startsAt: localDateTimeInputValue(new Date(row.startsAt)), expiresAt: localDateTimeInputValue(new Date(row.expiresAt)) });
  return <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-card"><div><h2 className="text-lg font-semibold">Discounts and founding offers</h2><p className="mt-1 text-sm text-slate-600">Checkout validates dates, plan eligibility, currency, and use limits. Percentage values use basis points (1000 = 10%).</p></div>
    {error && <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}{notice && <div role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{notice}</div>}
    <form onSubmit={save} className="grid gap-3 rounded-lg border border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-4"><input required aria-label="Discount name" placeholder="Discount name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="rounded border px-3 py-2"/><input required aria-label="Discount code" placeholder="Unique code" value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value.toUpperCase() })} className="rounded border px-3 py-2"/><select value={draft.discountType} onChange={(e) => setDraft({ ...draft, discountType: e.target.value as DiscountDraft['discountType'], currency: e.target.value === 'FIXED_AMOUNT' ? 'INR' : '' })} className="rounded border px-3 py-2"><option value="PERCENTAGE">Percentage</option><option value="FIXED_AMOUNT">Fixed amount</option></select><input required type="number" min="1" value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} placeholder={draft.discountType === 'PERCENTAGE' ? 'Basis points' : 'Minor units'} className="rounded border px-3 py-2"/>
    {draft.discountType === 'FIXED_AMOUNT' && <select value={draft.currency} onChange={(e) => setDraft({ ...draft, currency: e.target.value })} className="rounded border px-3 py-2"><option>INR</option><option>USD</option><option>AED</option><option>SAR</option></select>}
    <input aria-label="Discount description" placeholder="Description" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} className="rounded border px-3 py-2"/><input type="number" min="0" placeholder="Minimum employees" value={draft.minimumEmployees} onChange={(e) => setDraft({ ...draft, minimumEmployees: e.target.value })} className="rounded border px-3 py-2"/>
    <label className="grid gap-1 text-xs">Starts at<input required type="datetime-local" value={draft.startsAt} onChange={(e) => setDraft({ ...draft, startsAt: e.target.value })} className="rounded border px-3 py-2 text-sm"/></label><label className="grid gap-1 text-xs">Expires at<input required type="datetime-local" value={draft.expiresAt} onChange={(e) => setDraft({ ...draft, expiresAt: e.target.value })} className="rounded border px-3 py-2 text-sm"/></label><input type="number" min="1" placeholder="Maximum uses (optional)" value={draft.maxUses} onChange={(e) => setDraft({ ...draft, maxUses: e.target.value })} className="rounded border px-3 py-2"/><input required type="number" min="1" placeholder="Uses per customer" value={draft.maxUsesPerCustomer} onChange={(e) => setDraft({ ...draft, maxUsesPerCustomer: e.target.value })} className="rounded border px-3 py-2"/>
    <fieldset className="flex flex-wrap gap-3 text-xs sm:col-span-2"><legend>Eligible currencies and cycles</legend>{(['INR', 'USD', 'AED', 'SAR'] as const).map((currency) => <label key={currency} className="flex items-center gap-1"><input type="checkbox" checked={draft.eligibleCurrencies.includes(currency)} onChange={(e) => setDraft({ ...draft, eligibleCurrencies: e.target.checked ? [...draft.eligibleCurrencies, currency] : draft.eligibleCurrencies.filter((item) => item !== currency) })}/>{currency}</label>)}{(['MONTHLY', 'SIX_MONTHLY', 'YEARLY'] as const).map((cycle) => <label key={cycle} className="flex items-center gap-1"><input type="checkbox" checked={draft.eligibleBillingCycles.includes(cycle)} onChange={(e) => setDraft({ ...draft, eligibleBillingCycles: e.target.checked ? [...draft.eligibleBillingCycles, cycle] : draft.eligibleBillingCycles.filter((item) => item !== cycle) })}/>{cycle.replace('_', ' ')}</label>)}</fieldset>    <p className="text-xs text-slate-500 sm:col-span-2">Discount stacking is not supported. Only one discount code may be applied to an order.</p>
    <fieldset className="flex gap-4 text-sm sm:col-span-2"><legend className="text-xs text-slate-500">Eligible plans</legend>{(['professional', 'enterprise'] as const).map((key) => <label key={key} className="flex items-center gap-2"><input type="checkbox" checked={draft.eligiblePlanKeys.includes(key)} onChange={(e) => setDraft({ ...draft, eligiblePlanKeys: e.target.checked ? [...draft.eligiblePlanKeys, key] : draft.eligiblePlanKeys.filter((item) => item !== key) })}/>{key}</label>)}</fieldset><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.isFoundingOffer} onChange={(e) => setDraft({ ...draft, isFoundingOffer: e.target.checked, isActive: e.target.checked ? false : draft.isActive })}/>Founding offer</label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.foundingOfferApproved} disabled={!draft.isFoundingOffer} onChange={(e) => setDraft({ ...draft, foundingOfferApproved: e.target.checked })}/>Approved</label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.isActive} disabled={draft.isFoundingOffer && !draft.foundingOfferApproved} onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })}/>Active</label><button disabled={saving} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{saving ? 'Saving...' : draft.id ? 'Update discount' : 'Create discount'}</button></form>
    <div className="divide-y rounded-lg border border-slate-200">{loading ? <p className="p-3 text-sm text-slate-500">Loading discounts...</p> : rows.length ? rows.map((row) => <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"><div><strong>{row.code}</strong>  |  {row.name}<p className="text-xs text-slate-500">{row.discountType === 'PERCENTAGE' ? Number(row.value) / 100 + '%' : String(Number(row.value) / 100) + ' ' + row.currency}  |  {row.eligiblePlanKeys.join(', ')}  |  uses {row._count?.redemptions ?? 0}{row.isFoundingOffer ? '  |  founding offer' : ''}</p></div><div className="flex items-center gap-2"><span className="rounded-full bg-slate-100 px-2 py-1 text-xs">{row.isActive ? 'Active' : 'Inactive'}</span><button type="button" onClick={() => edit(row)} className="rounded border px-3 py-1.5">Edit</button></div></div>) : <p className="p-3 text-sm text-slate-500">No discounts configured.</p>}</div>
  </section>;
}

export default function PlatformPlansPage() {
  const [plans, setPlans] = useState<P.PlatformPlan[]>([]);
  const [moduleOptions, setModuleOptions] = useState<P.PlanModuleOption[]>([]);
  const [edits, setEdits] = useState<Record<string, PlanEdit>>({});
  const [key, setKey] = useState('');
  const [description, setDescription] = useState('');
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
      setMessage('Plan created inactive. Configure limits, pricing, tax treatment, and modules before activation.');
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
      await persistCommercialPrices(plan, edit.entitlements.commercialPricing);
      setMessage(`${edit.name} and its currency price versions were saved. Existing subscription price versions are preserved.`);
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

  if (loading) return <div className="text-sm text-slate-500">Loading plans...</div>;

  return (
    <div className="space-y-6">
      <header><h1 className="text-2xl font-semibold tracking-tight text-slate-900">Subscription plans</h1><p className="mt-1 text-sm text-slate-600">Set plan entitlements, employee minimums, tax treatment, and immutable price versions. Prices are stored as currency minor units for their full billing interval.</p></header>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      {message && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{message}</div>}
      <aside className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
        <strong>Onboarding &amp; Offboarding entitlement:</strong> this module is provided by the Employee management module and is available to organizations only while their Enterprise subscription is active. Review the Enterprise plan&apos;s active status and included modules below; employee records remain protected by lifecycle permissions.
      </aside>

      <form onSubmit={create} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-card sm:grid-cols-4">
        <select aria-label="Plan" value={key} onChange={(event) => setKey(event.target.value)} className="rounded-lg border px-3 py-2 text-sm" required><option value="">Choose approved plan</option><option value="professional">Professional</option><option value="enterprise">Enterprise</option></select>
        <input placeholder="Description" value={description} onChange={(event) => setDescription(event.target.value)} className="rounded-lg border px-3 py-2 text-sm" />
        <button className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Create inactive plan</button>
      </form>

      <div className="space-y-4">
        {plans.map((plan) => {
          const edit = edits[plan.id] ?? blank;
          const listedKeys = new Set(moduleOptions.map((option) => option.key));
          const selectedUnknown = edit.entitlements.modules.filter((module) => !listedKeys.has(module)).map((module) => ({ key: module, label: `Unsupported module: ${module}` }));
          const options = [...moduleOptions, ...selectedUnknown];
          return (
            <article key={plan.id} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-card">
              <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-xs font-medium uppercase tracking-wide text-slate-500">Plan code: {plan.key}  |  rank {(plan as P.PlatformPlan & { tierRank?: number }).tierRank ?? 0}</p><h2 className="text-lg font-semibold">{plan.name}</h2><p className="mt-1 text-sm text-slate-600">{plan.description || 'No description configured.'}</p></div><div className="flex flex-wrap gap-2"><span className={`rounded-full px-2 py-1 text-xs ${plan.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{plan.isActive ? 'Active' : 'Inactive'}</span>{plan.key.toLowerCase() === 'enterprise' && <span className={`rounded-full px-2 py-1 text-xs ${edit.entitlements.salesEnabled ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>Catalog approval {edit.entitlements.salesEnabled ? 'approved' : 'off'}</span>}</div></div>

              <div className="grid gap-3 md:grid-cols-3">
                <label className="text-xs text-slate-600">Display name<input value={edit.name} onChange={(event) => updateEdit(plan.id, { name: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                <label className="text-xs text-slate-600">Description<input value={edit.description} onChange={(event) => updateEdit(plan.id, { description: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                <label className="text-xs text-slate-600">Display order<input type="number" min="0" step="1" value={edit.entitlements.displayOrder} onChange={(event) => updateEntitlements(plan.id, { displayOrder: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                 <label className="text-xs text-slate-600">Tier rank<input type="number" min="0" max="10000" value={edit.tierRank} onChange={(event) => updateEdit(plan.id, { tierRank: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
              </div>

              <fieldset className="space-y-3 rounded-lg border border-slate-200 p-3">
                <legend className="px-1 text-sm font-medium">Plan entitlements</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-xs text-slate-600">Maximum employees<input type="number" min="1" step="1" value={edit.entitlements.employeeLimit} onChange={(event) => updateEntitlements(plan.id, { employeeLimit: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Maximum registered users<input type="number" min="1" step="1" value={edit.entitlements.userLimit} onChange={(event) => updateEntitlements(plan.id, { userLimit: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={edit.entitlements.attendanceLocationRequired === true} onChange={(event) => updateEntitlements(plan.id, { attendanceLocationRequired: event.target.checked })} />Require location for attendance</label>
                  <label className="text-xs text-slate-600">Per-user monthly fee (paise)<input type="number" min="0" step="1" value={edit.entitlements.perUserMonthlyFee} onChange={(event) => updateEntitlements(plan.id, { perUserMonthlyFee: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Minimum employees (minimum 10)<input type="number" min="10" step="1" value={edit.entitlements.minimumBillableEmployees} onChange={(event) => updateEntitlements(plan.id, { minimumBillableEmployees: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Employees included in plan<input type="number" min="0" step="1" value={edit.entitlements.includedEmployees} onChange={(event) => updateEntitlements(plan.id, { includedEmployees: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Discount (basis points)<input type="number" min="0" max="10000" step="1" value={edit.entitlements.discountBasisPoints} onChange={(event) => updateEntitlements(plan.id, { discountBasisPoints: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Credit (currency minor units)<input type="number" min="0" step="1" value={edit.entitlements.creditMinor} onChange={(event) => updateEntitlements(plan.id, { creditMinor: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Storage limit (MB, blank means unset)<input type="number" min="0" step="1" value={edit.entitlements.storageLimit} onChange={(event) => updateEntitlements(plan.id, { storageLimit: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Document limit per employee (blank means unset)<input type="number" min="0" step="1" value={edit.entitlements.documentLimit} onChange={(event) => updateEntitlements(plan.id, { documentLimit: event.target.value })} className="mt-1 w-full rounded border px-3 py-2 text-sm" /></label>
                </div>
                <fieldset className="rounded-lg border border-slate-200 p-3"><legend className="px-1 text-xs font-medium text-slate-600">Tax by currency</legend><p className="mb-2 text-xs text-slate-500">Tax settings apply only to the selected billing currency. India defaults to 18% inclusive; other currencies have no tax rate until configured.</p><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{(['INR', 'USD', 'AED', 'SAR'] as const).map((currency) => <div key={currency} className="space-y-1 rounded border p-2"><strong className="text-xs">{currency}</strong><label className="sr-only">{currency} tax rate in basis points</label><input aria-label={`${currency} tax rate in basis points`} type="number" min="0" max="1000000" step="1" placeholder="Tax rate (basis points)" value={edit.entitlements.taxByCurrency[currency].rate} onChange={(event) => updateEntitlements(plan.id, { taxByCurrency: { ...edit.entitlements.taxByCurrency, [currency]: { ...edit.entitlements.taxByCurrency[currency], rate: event.target.value } } })} className="w-full rounded border px-2 py-1.5 text-xs" /><label className="sr-only">{currency} tax mode</label><select aria-label={`${currency} tax mode`} value={edit.entitlements.taxByCurrency[currency].mode} onChange={(event) => updateEntitlements(plan.id, { taxByCurrency: { ...edit.entitlements.taxByCurrency, [currency]: { ...edit.entitlements.taxByCurrency[currency], mode: event.target.value as 'INCLUSIVE' | 'EXCLUSIVE' } } })} className="w-full rounded border px-2 py-1.5 text-xs"><option value="INCLUSIVE">Included in price</option><option value="EXCLUSIVE">Added to price</option></select></div>)}</div></fieldset>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{FEATURE_ENTITLEMENTS.map(([featureKey, label]) => <label key={featureKey} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.entitlements.features[featureKey] === true} onChange={(event) => updateEntitlements(plan.id, { features: { ...edit.entitlements.features, [featureKey]: event.target.checked } })} />{label}</label>)}</div>
                <div><p className="mb-2 text-xs font-medium text-slate-600">Feature and module access</p><div className="grid gap-4 lg:grid-cols-2">{[
                  { title: 'Professional', description: 'Core employee records and daily HR operations.', keys: ['employees', 'attendance', 'shifts', 'leave', 'onboarding-offboarding', 'documents', 'announcements', 'employee-engagement', 'employee-helpdesk', 'reports'] },
                  { title: 'Enterprise additions', description: 'Advanced workforce, payroll, reporting, and integration features.', keys: ['payroll', 'recruitment', 'training-development', 'asset-management', 'vendors', 'projects', 'policy-compliance', 'advanced-analytics', 'ai-reporting', 'custom-roles', 'api', 'webhooks'] },
                ].map((group) => <fieldset key={group.title} className="rounded-lg border border-slate-200 p-3"><legend className="px-1 text-sm font-semibold">{group.title}</legend><p className="mb-2 text-xs text-slate-500">{group.description}</p><div className="grid gap-2 sm:grid-cols-2">{options.filter((option) => group.keys.includes(option.key)).map((option) => <label key={option.key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.entitlements.modules.includes(option.key)} onChange={(event) => updateEntitlements(plan.id, { modules: event.target.checked ? [...edit.entitlements.modules, option.key] : edit.entitlements.modules.filter((keyValue) => keyValue !== option.key) })} />{option.label}</label>)}</div></fieldset>)}</div><p className="mt-2 text-xs text-slate-500">Saved module keys are enforced by API subscription guards as well as reflected in navigation.</p></div>
              </fieldset>

              <CommercialPricingEditor value={edit.entitlements.commercialPricing} onChange={(commercialPricing) => updateEntitlements(plan.id, { commercialPricing })} />
              {plan.key.toLowerCase() === 'enterprise' && <label className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><input type="checkbox" checked={edit.entitlements.salesEnabled} onChange={(event) => updateEntitlements(plan.id, { salesEnabled: event.target.checked })} /> Sales and checkout enabled (requires owner clearance and the deployment safety gate)</label>}
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.isActive} onChange={(event) => updateEdit(plan.id, { isActive: event.target.checked })} /> Active in catalog (sales access is controlled separately)</label>
              <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex flex-wrap gap-2">{(plan.prices ?? []).filter((price) => price.pricingKind === 'BASE' || price.pricingKind === 'ADD_ON').map((price) => <span key={price.id} className="rounded-md bg-slate-100 px-2 py-1 text-xs">{formatCurrency(price.amountMinor / 100, price.currency)} / {price.billingInterval.toLowerCase()}  |  v{price.version}</span>)}{!(plan.prices ?? []).some((price) => price.pricingKind === 'BASE' || price.pricingKind === 'ADD_ON') && <span className="text-xs text-slate-500">No current per-employee prices configured</span>}</div><button type="button" onClick={() => void save(plan)} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Save plan</button></div>
            </article>
          );
        })}
      </div>
      <DiscountManagement />
    </div>
  );
}
