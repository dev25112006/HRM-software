'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, AlertCircle, ArrowDownRight, ArrowUpRight, Calendar, Check, CheckCircle2, ChevronDown, Crown, CreditCard, Loader2, ShieldCheck, Users, X } from 'lucide-react';
import { fetchMe, type AuthUser } from '@/lib/auth';
import { apiFetch } from '@/lib/http';
import { formatCurrency } from '@/lib/currency';
import { exceededPlanUsage } from '@/lib/plan-usage';
import { calculateSubscriptionPrice, getBillableEmployeeQuantity, MIN_BILLABLE_EMPLOYEES } from '@hrm/shared';

type Price = { id: string; amountMinor: number; currency: string; billingInterval: 'MONTHLY' | 'SIX_MONTHLY' | 'YEARLY' | 'ONE_TIME' };
type Plan = { id: string; key: string; name: string; description?: string | null; tierRank: number; isActive: boolean; entitlements?: Record<string, unknown> | null; prices: Price[] };
type ScheduledChange = { eventId: string; targetPlanId: string; targetPlanKey: string; targetPlanName: string; targetPriceId: string; flatMonthlyFeeMinor: number; billingInterval: 'MONTHLY' | 'SIX_MONTHLY' | 'YEARLY'; seatLimit: number | null; employeeLimit: number | null; effectiveAt: string };
type Current = { subscription: null | { id: string; status: string; accessRestricted: boolean; renewalRequired: boolean; intentionallyPaused: boolean; suspensionReason?: string | null; startsAt?: string | null; expiresAt?: string | null; graceEndsAt?: string | null; billingCountry?: string | null; billingCurrency?: string | null; scheduledEmployeeCapacity?: number | null; scheduledEmployeeCapacityAt?: string | null; scheduledEmployeeCapacityCancelledAt?: string | null; plan: { id: string; key: string; name: string; tierRank: number }; scheduledChange?: ScheduledChange | null; price: Price | null; entitlements: Record<string, unknown> }; usage: null | { billableUsers: number; employeeCount: number; userLimit: number | null; employeeLimit: number | null; availableSeats: number | null; availableEmployees: number | null; perUserMonthlyFeeMinor: number | null; employeeAddOnPriceMinor?: number | null; flatMonthlyFeeMinor: number | null; monthlyTotalMinor: number | null; billingTotalMinor: number | null; billingInterval: 'MONTHLY' | 'SIX_MONTHLY' | 'YEARLY' | null; isWithinLimit: boolean | null; isWithinEmployeeLimit: boolean | null }; quantityReconciliation?: { estimatedEmployeesAtSignup: number | null; actualEmployees: number; minimumBillableEmployees: number; purchasedBillableEmployees: number | null; currentBillableEmployees: number; additionalEmployeesRequiringConfirmation: number; removalEffectiveAt: string | null; changeRequiresAdministratorConfirmation: boolean; chargeOnReconciliation: false }; daysRemaining: number | null };
type Payment = { id: string; provider: string; providerPaymentId: string; status: string; amountMinor: number; currency: string; verifiedAt?: string | null; createdAt: string; order: { planSnapshot: { planName?: string; action?: string; purpose?: string; quantity?: number } | null; status: string; invoice?: { invoiceNumber: string; issuedAt: string } | null } };
type Event = { id: string; action: string; createdAt: string; newValues?: Record<string, unknown> | null; actor?: { firstName: string; lastName: string } | null };
type PayuSession = { provider: string; fields: Record<string, string>; checkoutUrl: string };

async function load<T>(path: string): Promise<T> {
  const response = await apiFetch(path, { cache: 'no-store' });
  const body = await response.json();
  if (!response.ok) throw new Error(body?.message ?? `Request failed (${response.status})`);
  return body as T;
}
const money = (minor: number, currency = 'INR') => formatCurrency(minor / 100, currency);
const parseDate = (value?: string | null) => {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
};
const date = (value?: string | null) => parseDate(value)?.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) ?? null;
function renewalLabel(value: string | null | undefined, status: string) {
  const renewal = parseDate(value);
  if (!renewal) return 'Not scheduled';
  const today = new Date();
  const renewalDay = Date.UTC(renewal.getFullYear(), renewal.getMonth(), renewal.getDate());
  const todayDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.ceil((renewalDay - todayDay) / 86_400_000);
  if (days === 0) return 'Renews today';
  if (days > 0) return `${days} day${days === 1 ? '' : 's'} remaining`;
  const overdue = Math.abs(days);
  return `${status === 'EXPIRED' ? 'Expired' : 'Overdue'} by ${overdue} day${overdue === 1 ? '' : 's'}`;
}
const moduleLabels: Record<string, string> = {
  dashboard: 'Dashboard', employees: 'Employee Management', 'employee-management': 'Employee Management',
  leave: 'Leave Management', 'leave-basic': 'Leave Management', attendance: 'Attendance Management', recruitment: 'Recruitment',
  payroll: 'Basic Payroll', 'payroll-basic': 'Basic Payroll', reports: 'Reports & Analytics', 'advanced-analytics': 'Advanced Reports & Analytics',
  settings: 'Settings', vendors: 'Vendor Management', documents: 'Documents Management', 'ai-reporting': 'AI Reporting & Analytics Chatbot',
};

function statusTone(status: string, accessRestricted: boolean) {
  if (accessRestricted || ['EXPIRED', 'CANCELLED', 'SUSPENDED', 'PAST_DUE'].includes(status)) return 'red';
  if (status === 'ACTIVE') return 'green';
  return 'amber';
}

function redirectToPayuSession(session: PayuSession) {
  if (!session || session.provider !== 'payu' || !session.fields ||
    typeof session.checkoutUrl !== 'string' ||
    !['test.payu.in', 'secure.payu.in'].includes(new URL(session.checkoutUrl).hostname)) {
    throw new Error('The PayU checkout response was invalid.');
  }
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = session.checkoutUrl;
  Object.entries(session.fields).forEach(([name, value]) => {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.appendChild(input);
  });
  document.body.appendChild(form);
  form.submit();
}

export default function SubscriptionPage() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [current, setCurrent] = useState<Current | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [selectedPlanKey, setSelectedPlanKey] = useState('');
  const [billingInterval, setBillingInterval] = useState<'SIX_MONTHLY' | 'YEARLY'>('YEARLY');
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmSchedule, setConfirmSchedule] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [addOnOpen, setAddOnOpen] = useState(false);
  const [addOnKind, setAddOnKind] = useState<'USER' | 'EMPLOYEE'>('USER');
  const [addOnQuantity, setAddOnQuantity] = useState('1');
  const [capacityReductionOpen, setCapacityReductionOpen] = useState(false);
  const [capacityReductionQuantity, setCapacityReductionQuantity] = useState('10');
  const billingRef = useRef<HTMLElement>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const me = await fetchMe();
      if (!['org_admin', 'hr_manager'].includes(me.role ?? '') || !me.permissions.includes('subscriptions.view')) {
        setError('Your role cannot access subscription management.');
        return;
      }
      setUser(me);
      const [subscription, availablePlans, history, paymentHistory] = await Promise.all([
        load<Current>('/subscriptions/current'), load<Plan[]>('/subscriptions/plans'), load<Event[]>('/subscriptions/history'), load<Payment[]>('/subscriptions/payments'),
      ]);
      setCurrent(subscription); setPlans(availablePlans); setEvents(history); setPayments(paymentHistory);
      setSelectedPlanKey(subscription.subscription?.scheduledChange?.targetPlanKey ?? '');
      if (subscription.subscription?.price?.billingInterval === 'SIX_MONTHLY') setBillingInterval('SIX_MONTHLY');
      else setBillingInterval('YEARLY');
      setError('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Subscription details are unavailable.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const subscription = current?.subscription ?? null;
  const usage = current?.usage ?? null;
  const canPay = Boolean(['org_admin', 'hr_manager'].includes(user?.role ?? '') && user?.permissions.includes('subscriptions.billing.manage'));
  const selectedPlan = plans.find((plan) => plan.key === selectedPlanKey) ?? null;
  const isEnterprise = subscription?.plan.key === 'enterprise';
  const isProfessional = subscription?.plan.key === 'professional';
  const supportsUserAddOns = isEnterprise || isProfessional;
  const scheduled = supportsUserAddOns ? null : subscription?.scheduledChange ?? null;
  const visiblePlans = plans.filter((plan) => plan.isActive || plan.id === subscription?.plan.id);
  const lowerPlans = plans.filter((plan) => plan.isActive && subscription && plan.tierRank < subscription.plan.tierRank);
  const usagePercent = usage?.userLimit ? Math.min(100, Math.round(usage.billableUsers / usage.userLimit * 100)) : 0;
  const latestPayment = payments[0] ?? null;
  const status = subscription?.status ?? 'UNASSIGNED';
  const tone = latestPayment?.status === 'PENDING' || latestPayment?.status === 'FAILED' ? 'amber' : statusTone(status, Boolean(subscription?.accessRestricted));
  const statusLabel = !subscription ? 'No active subscription' : latestPayment?.status === 'PENDING' ? 'Payment pending' : latestPayment?.status === 'FAILED' ? 'Latest payment failed' : status.replaceAll('_', ' ');
  const canPurchaseAddOns = canPay && status === 'ACTIVE' && !subscription?.accessRestricted;
  const actionFor = (plan: Plan, cycle: Price['billingInterval']): 'SUBSCRIBE' | 'RENEW' | 'UPGRADE' | 'DOWNGRADE' | 'SWITCH_CYCLE' | null => {
    if (scheduled?.targetPlanKey === plan.key && (status === 'PAST_DUE' || status === 'EXPIRED' || subscription?.renewalRequired)) return 'RENEW';
    if (!subscription || status === 'EXPIRED' || status === 'CANCELLED' || status === 'TRIAL') return 'SUBSCRIBE';
    if (subscription.intentionallyPaused) return null;
    if (status === 'PAST_DUE' || subscription.renewalRequired) return plan.id === subscription.plan.id || plan.key === scheduled?.targetPlanKey ? 'RENEW' : null;
    if (plan.id === subscription.plan.id) return cycle !== subscription.price?.billingInterval ? 'SWITCH_CYCLE' : null;
    return plan.tierRank > subscription.plan.tierRank ? 'UPGRADE' : plan.tierRank < subscription.plan.tierRank ? 'DOWNGRADE' : null;
  };
  const renewalPlan = scheduled ? plans.find((plan) => plan.id === scheduled.targetPlanId) : plans.find((plan) => plan.id === subscription?.plan.id);
  const renewalAction = renewalPlan ? actionFor(renewalPlan, scheduled?.billingInterval ?? subscription?.price?.billingInterval ?? billingInterval) : null;
  const renewalPrice = renewalPlan?.prices.find((item) => item.billingInterval === (scheduled?.billingInterval ?? subscription?.price?.billingInterval));
  const parsedAddOnQuantity = Number(addOnQuantity);
  const addOnFee = addOnKind === 'EMPLOYEE' ? usage?.employeeAddOnPriceMinor : usage?.perUserMonthlyFeeMinor;
  const addOnBillingInterval = usage?.billingInterval;
  const addOnMonths = usage?.billingInterval === 'YEARLY' ? 12 : usage?.billingInterval === 'SIX_MONTHLY' ? 6 : 1;
  const addOnTotalMinor = addOnFee != null && Number.isSafeInteger(parsedAddOnQuantity) && parsedAddOnQuantity > 0
    ? addOnFee * parsedAddOnQuantity * addOnMonths
    : null;
  const addOnTotalIsSafe = addOnTotalMinor !== null && Number.isSafeInteger(addOnTotalMinor) && addOnTotalMinor <= 2_147_483_647;
  const addOnLimit = addOnKind === 'EMPLOYEE' ? usage?.employeeLimit : usage?.userLimit;
  const addOnPriceConfigured = addOnLimit !== null && addOnLimit !== undefined &&
    addOnFee !== null && addOnFee !== undefined && addOnFee > 0 && Boolean(addOnBillingInterval);

  const doCheckout = async (plan: Plan, price: Price, action: 'SUBSCRIBE' | 'RENEW' | 'UPGRADE' | 'SWITCH_CYCLE') => {
    setBusy(`${plan.id}:${price.id}`); setError(''); setNotice('');
    try {
      const response = await apiFetch('/subscriptions/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ planKey: plan.key, priceId: price.id, interval: price.billingInterval, action }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.message ?? 'Could not start PayU checkout.');
      redirectToPayuSession(body.paymentSession as PayuSession);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not start checkout.'); setBusy(null); }
  };
  const purchaseAdditionalCapacity = async () => {
    const quantity = Number(addOnQuantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      setError('Enter a whole number of additional users greater than zero.');
      return;
    }
    setBusy(`add-on-${addOnKind.toLowerCase()}`); setError(''); setNotice('');
    try {
      const resource = addOnKind === 'EMPLOYEE' ? 'employees' : 'users';
      const response = await apiFetch(`/subscriptions/add-on-${resource}/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ quantity }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.message ?? `Could not start the additional-${resource} checkout.`);
      setAddOnOpen(false);
      redirectToPayuSession(body.paymentSession as PayuSession);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not start the additional-${addOnKind.toLowerCase()} checkout.`);
      setBusy(null);
    }
  };
  const scheduleDowngrade = async () => {
    if (!selectedPlan) return;
    setConfirmSchedule(false); setBusy('schedule'); setError(''); setNotice('');
    try {
      const response = await apiFetch('/subscriptions/downgrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ planKey: selectedPlan.key }) });
      const body = await response.json(); if (!response.ok) throw new Error(body?.message ?? 'Could not schedule plan change.');
      setNotice(`${selectedPlan.name} is scheduled for your next manual renewal. Your current plan stays active until then; no payment was taken.`);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not schedule plan change.'); }
    finally { setBusy(null); }
  };
  const cancelDowngrade = async () => {
    setConfirmCancel(false); setBusy('cancel'); setError(''); setNotice('');
    try {
      const response = await apiFetch('/subscriptions/downgrade/cancel', { method: 'POST' });
      const body = await response.json(); if (!response.ok) throw new Error(body?.message ?? 'Could not cancel scheduled change.');
      setNotice('Scheduled plan change cancelled.'); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not cancel scheduled change.'); }
    finally { setBusy(null); }
  };
  const scheduleEmployeeCapacityReduction = async () => {
    const quantity = Number(capacityReductionQuantity);
    if (!Number.isSafeInteger(quantity) || quantity < 10) {
      setError('Enter a whole employee capacity of at least 10.');
      return;
    }
    setBusy('schedule-employee-capacity'); setError(''); setNotice('');
    try {
      const response = await apiFetch('/subscriptions/employee-capacity/schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quantity }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.message ?? 'Could not schedule employee capacity reduction.');
      setCapacityReductionOpen(false);
      setNotice(`Employee capacity is scheduled to reduce to ${quantity} at the next renewal.`);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not schedule employee capacity reduction.'); }
    finally { setBusy(null); }
  };
  const cancelEmployeeCapacityReduction = async () => {
    setBusy('cancel-employee-capacity'); setError(''); setNotice('');
    try {
      const response = await apiFetch('/subscriptions/employee-capacity/cancel', { method: 'POST' });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.message ?? 'Could not cancel employee capacity reduction.');
      setNotice('Scheduled employee capacity reduction cancelled.');
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not cancel employee capacity reduction.'); }
    finally { setBusy(null); }
  };

  if (loading && !current) return <main className="min-h-[70vh] bg-[#f7f6fb] p-5 md:p-8"><div className="mx-auto max-w-7xl animate-pulse space-y-5"><div className="h-8 w-72 rounded bg-amber-100"/><div className="h-44 rounded-2xl bg-white"/><div className="grid gap-5 md:grid-cols-2"><div className="h-72 rounded-2xl bg-white"/><div className="h-72 rounded-2xl bg-white"/></div></div></main>;
  if (!current) return <main className="min-h-[70vh] bg-[#f7f6fb] p-5 md:p-8"><div className="mx-auto max-w-4xl rounded-2xl border border-red-200 bg-white p-6"><h1 className="text-xl font-semibold text-slate-900">Subscription Management</h1><p role="alert" className="mt-2 text-sm text-red-700">{error || 'Subscription details are unavailable.'}</p><button onClick={() => void refresh()} className="mt-4 rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white">Try again</button></div></main>;

  return <main className="min-h-full bg-[#f7f6fb] px-4 py-6 text-[#20243a] sm:px-6 lg:px-8">
    <div className="mx-auto max-w-[1440px] space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3"><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 text-amber-700"><Crown size={23}/></div><div><p className="text-xs font-semibold uppercase tracking-[.16em] text-amber-700">Workspace billing</p><h1 className="mt-0.5 text-2xl font-bold tracking-tight text-[#20243a] sm:text-[28px]">Subscription Management</h1><p className="mt-1 text-sm text-slate-500">Manage your plan, seats and billing details</p></div></div>
        {user?.organization?.name && <span className="rounded-full border border-amber-100 bg-white px-3 py-1.5 text-xs font-medium text-slate-600">{user.organization.name}</span>}
      </header>

      {error && <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"><AlertCircle size={18} className="mt-0.5 shrink-0"/><span>{error}</span></div>}
      {notice && <div role="status" className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"><CheckCircle2 size={18} className="mt-0.5 shrink-0"/><span>{notice}</span></div>}
      {!subscription && <section role="status" className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"><AlertCircle size={19} className="mt-0.5 shrink-0 text-amber-700"/><div><strong>No plan is assigned to this workspace.</strong><p className="mt-1 leading-5">{canPay ? 'Contact your Super Admin to configure and assign a Professional or Enterprise plan before billing can be displayed.' : 'Please contact your organization billing administrator to have a plan assigned.'}</p></div></section>}

      <section aria-label="Active subscription overview" className="overflow-hidden rounded-2xl border border-[#e8e6f1] bg-white shadow-[0_4px_18px_rgba(37,30,79,.05)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#efedf5] px-5 py-4 sm:px-6"><div className="flex items-center gap-2"><Activity size={17} className="text-amber-700"/><h2 className="text-sm font-bold text-[#252943]">Subscription overview</h2></div><span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${status === 'ACTIVE' && !subscription?.accessRestricted ? 'bg-emerald-50 text-emerald-700' : tone === 'red' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'}`}><span className={`h-1.5 w-1.5 rounded-full ${status === 'ACTIVE' && !subscription?.accessRestricted ? 'bg-emerald-500' : tone === 'red' ? 'bg-red-500' : 'bg-amber-500'}`}/>{!subscription ? 'No active subscription' : status === 'ACTIVE' ? 'Active Subscription' : status.replaceAll('_', ' ')}</span></div>
        <div className="grid divide-y divide-[#efedf5] sm:grid-cols-2 sm:divide-x sm:divide-y-0 xl:grid-cols-4">
          <article className="flex min-h-[142px] gap-3 p-5 sm:p-6"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700"><Crown size={20}/></span><div className="min-w-0"><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Active plan</p><h3 className="mt-1 text-lg font-bold text-[#242840]">{subscription?.plan.name ?? 'No plan assigned'}</h3><p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">{plans.find((plan) => plan.id === subscription?.plan.id)?.description || 'Plan details are managed by your administrator.'}</p></div></article>
          <article className="flex min-h-[142px] gap-3 p-5 sm:p-6"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700"><Calendar size={20}/></span><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Next renewal</p><h3 className="mt-1 text-lg font-bold text-[#242840]">{date(subscription?.expiresAt) ?? 'Not scheduled'}</h3><p className="mt-1 text-xs text-slate-500">{renewalLabel(subscription?.expiresAt, status)}</p></div></article>
          <article className="min-h-[142px] p-5 sm:p-6"><div className="flex items-center gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700"><Users size={20}/></span><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Registered users</p><h3 className="mt-1 text-lg font-bold text-[#242840]">{usage ? subscription ? `${usage.billableUsers} / ${usage.userLimit ?? 'Not configured'}` : `${usage.billableUsers} registered` : 'Unavailable'}</h3></div></div><div className="mt-4"><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full transition-all ${usage && usage.userLimit !== null && usage.billableUsers > usage.userLimit ? 'bg-red-500' : usagePercent >= 85 ? 'bg-amber-400' : 'bg-amber-600'}`} style={{ width: `${usage?.userLimit ? usagePercent : 0}%` }}/></div><p className="mt-1.5 text-[11px] text-slate-500">{usage?.userLimit ? `${usagePercent}% of seats used` : 'Seat limit not configured'}</p></div></article>
          <article className="min-h-[142px] p-5 sm:p-6"><div className="flex items-center gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><CreditCard size={20}/></span><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Current billing total {usage?.billingInterval ? `· ${usage.billingInterval.toLowerCase()}` : ''}</p><h3 className="mt-1 text-xl font-bold text-[#242840]">{usage?.billingTotalMinor == null ? 'Unavailable' : money(usage.billingTotalMinor)}</h3></div></div><p className="mt-3 text-xs leading-5 text-slate-500">{!subscription ? 'Billing totals are available after a plan is assigned.' : !subscription.price ? 'Plan price unavailable' : `${money(subscription.price.amountMinor)} plan price / ${subscription.price.billingInterval.toLowerCase()}${usage?.perUserMonthlyFeeMinor === null || usage?.perUserMonthlyFeeMinor === undefined ? ' · per-employee fee unavailable' : ` + ${money(usage.perUserMonthlyFeeMinor)} × ${current?.quantityReconciliation?.currentBillableEmployees ?? getBillableEmployeeQuantity(usage.employeeCount)} billable employees / month${usage.billingInterval === 'YEARLY' ? ' × 12' : ''}`}`}</p></article>
        </div>
      </section>

      {subscription?.accessRestricted && <section role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"><strong>{subscription.intentionallyPaused ? 'Subscription paused' : status === 'EXPIRED' ? 'Subscription expired' : 'Renewal required'}</strong><p className="mt-1">Workspace access is restricted while billing is resolved. Your HRM data remains stored safely.{subscription.graceEndsAt ? ` Grace period ends ${date(subscription.graceEndsAt)}.` : ''}</p></section>}

      {supportsUserAddOns && <section aria-label="Subscription actions" className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#e7e3f2] bg-white p-5 shadow-[0_4px_18px_rgba(37,30,79,.04)] sm:p-6">
        <div><p className="text-xs font-semibold uppercase tracking-[.13em] text-amber-700">Workspace capacity</p><h2 className="mt-1 text-lg font-bold text-[#252943]">{isEnterprise ? 'Enterprise user capacity' : 'Professional plan actions'}</h2><p className="mt-1 text-sm text-slate-500">Add registered-user capacity using your current plan’s configured per-user price.</p></div>
        {canPay ? <div className="flex flex-wrap gap-2"><button type="button" disabled={!canPurchaseAddOns} onClick={() => { setAddOnKind('USER'); setError(''); setAddOnOpen(true); }} className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-700 px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"><Users size={17}/> Add Account Seats</button><button type="button" disabled={!canPurchaseAddOns || !(usage?.employeeAddOnPriceMinor && usage.employeeAddOnPriceMinor > 0)} onClick={() => { setAddOnKind('EMPLOYEE'); setError(''); setAddOnOpen(true); }} className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-700 px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"><Users size={17}/> Add Employee Capacity</button></div> : <p className="text-sm text-slate-500">Billing permission required</p>}
      </section>}

      {subscription && <section aria-label="Scheduled employee capacity" className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#e7e3f2] bg-white p-5 shadow-[0_4px_18px_rgba(37,30,79,.04)] sm:p-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.13em] text-amber-700">Renewal capacity</p>
          <h2 className="mt-1 text-lg font-bold text-[#252943]">Scheduled employee reduction</h2>
          <p className="mt-1 text-sm text-slate-500">Current: {usage?.employeeLimit ?? 'Not configured'} · Active employees: {usage?.employeeCount ?? 0} · Renewal: {date(subscription.expiresAt) ?? 'Not scheduled'}</p>
          {subscription.scheduledEmployeeCapacity != null && <p className="mt-2 text-sm font-semibold text-amber-800">Requested capacity: {subscription.scheduledEmployeeCapacity} · Effective: {date(subscription.scheduledEmployeeCapacityAt)}</p>}
        </div>
        {canPay && <div className="flex gap-2">
          <button type="button" disabled={status !== 'ACTIVE'} onClick={() => setCapacityReductionOpen(true)} className="rounded-xl border border-amber-200 px-4 py-2.5 text-sm font-semibold text-amber-800 disabled:opacity-50">Schedule reduction</button>
          {subscription.scheduledEmployeeCapacity != null && <button type="button" disabled={Boolean(busy)} onClick={() => void cancelEmployeeCapacityReduction()} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700">Cancel scheduled reduction</button>}
        </div>}
      </section>}

      <div className={`grid items-start gap-6 ${isEnterprise ? 'grid-cols-1' : 'xl:grid-cols-[minmax(0,1.65fr)_minmax(310px,.85fr)]'}`}>
        <section aria-labelledby="plans-title" className="space-y-4"><div><p className="text-xs font-semibold uppercase tracking-[.14em] text-amber-700">{isProfessional ? 'Upgrade your plan' : isEnterprise ? 'Your plan and other options' : 'Choose the right fit'}</p><h2 id="plans-title" className="mt-1 text-xl font-bold text-[#252943]">{isProfessional ? 'Available Plans' : 'Plan Comparison'}</h2><p className="mt-1 text-sm text-slate-500">Compare configured plan features, pricing, and registered user limits. Actions follow current subscription rules.</p></div>
          <div className="grid items-stretch gap-4 md:grid-cols-3">{visiblePlans.map((plan) => {
            const isCurrent = subscription?.plan.id === plan.id;
            const selectedCycle = isCurrent ? billingInterval : actionFor(plan, billingInterval) === 'SUBSCRIBE' ? billingInterval : subscription?.price?.billingInterval ?? billingInterval;
            const action = actionFor(plan, selectedCycle); const ent = plan.entitlements ?? {};
            const modules = Array.isArray(ent.modules) ? ent.modules.filter((module): module is string => typeof module === 'string') : [];
            const price = plan.prices.find((item) => item.billingInterval === selectedCycle);
            const perEmployee = price?.amountMinor ?? null;
            const activeEmployees = current?.quantityReconciliation?.actualEmployees ?? usage?.employeeCount ?? 0;
            const minEmployees = typeof ent.minimumBillableEmployees === 'number' && Number.isSafeInteger(ent.minimumBillableEmployees)
              ? Math.max(MIN_BILLABLE_EMPLOYEES, ent.minimumBillableEmployees) : MIN_BILLABLE_EMPLOYEES;
            const billableEmployees = getBillableEmployeeQuantity(activeEmployees, minEmployees);
            const taxes = ent.taxByCurrency && typeof ent.taxByCurrency === 'object' && !Array.isArray(ent.taxByCurrency)
              ? ent.taxByCurrency as Record<string, unknown> : {};
            const currencyTax = taxes[price?.currency ?? ''] && typeof taxes[price?.currency ?? ''] === 'object' && !Array.isArray(taxes[price?.currency ?? ''])
              ? taxes[price?.currency ?? ''] as Record<string, unknown> : {};
            const taxRateBasisPoints = currencyTax.taxRateBasisPoints ?? (price?.currency === 'INR' ? ent.taxRateBasisPoints : null);
            const taxMode = currencyTax.taxMode === 'EXCLUSIVE' || currencyTax.taxMode === 'INCLUSIVE'
              ? currencyTax.taxMode
              : price?.currency === 'INR' && ent.taxMode === 'EXCLUSIVE' ? 'EXCLUSIVE' : 'INCLUSIVE';
            let estimateMinor: number | null = null;
            if (price && perEmployee !== null && (selectedCycle === 'SIX_MONTHLY' || selectedCycle === 'YEARLY')) {
              try {
                estimateMinor = calculateSubscriptionPrice({ planPriceMinor: 0, perEmployeeMonthlyFeeMinor: perEmployee, activeEmployees, interval: selectedCycle, minimumBillableEmployees: minEmployees, includedEmployees: typeof ent.includedEmployees === 'number' ? ent.includedEmployees : 0, discountBasisPoints: typeof ent.discountBasisPoints === 'number' ? ent.discountBasisPoints : null, creditMinor: typeof ent.creditMinor === 'number' ? ent.creditMinor : 0, taxRateBasisPoints: typeof taxRateBasisPoints === 'number' ? taxRateBasisPoints : null, taxMode }).totalMinor;
              } catch { estimateMinor = null; }
            }
            const sixMonthlyPrice = plan.prices.find((item) => item.billingInterval === 'SIX_MONTHLY'); const yearlyPrice = plan.prices.find((item) => item.billingInterval === 'YEARLY');
            const estimateFor = (candidate: Price | undefined) => {
              if (!candidate || (candidate.billingInterval !== 'SIX_MONTHLY' && candidate.billingInterval !== 'YEARLY')) return null;
              const candidateTax = taxes[candidate.currency] && typeof taxes[candidate.currency] === 'object' && !Array.isArray(taxes[candidate.currency])
                ? taxes[candidate.currency] as Record<string, unknown> : {};
              const candidateRate = candidateTax.taxRateBasisPoints ?? (candidate.currency === 'INR' ? ent.taxRateBasisPoints : null);
              const candidateMode = candidateTax.taxMode === 'EXCLUSIVE' || candidateTax.taxMode === 'INCLUSIVE'
                ? candidateTax.taxMode : candidate.currency === 'INR' && ent.taxMode === 'EXCLUSIVE' ? 'EXCLUSIVE' : 'INCLUSIVE';
              try { return calculateSubscriptionPrice({ planPriceMinor: 0, perEmployeeMonthlyFeeMinor: candidate.amountMinor, activeEmployees, interval: candidate.billingInterval, minimumBillableEmployees: minEmployees, includedEmployees: typeof ent.includedEmployees === 'number' ? ent.includedEmployees : 0, discountBasisPoints: typeof ent.discountBasisPoints === 'number' ? ent.discountBasisPoints : null, creditMinor: typeof ent.creditMinor === 'number' ? ent.creditMinor : 0, taxRateBasisPoints: typeof candidateRate === 'number' ? candidateRate : null, taxMode: candidateMode }).totalMinor; }
              catch { return null; }
            };
            const sixMonthlyEstimateMinor = estimateFor(sixMonthlyPrice);
            const yearlyEstimateMinor = estimateFor(yearlyPrice);
            const isScheduled = scheduled?.targetPlanId === plan.id;
            const isRecommended = plan.key === 'enterprise';
            const canRenewEnterprise = isRecommended && isCurrent && canPay && Boolean(price && subscription?.expiresAt) &&
              price?.billingInterval === subscription?.price?.billingInterval &&
              !subscription?.intentionallyPaused && ['ACTIVE', 'PAST_DUE'].includes(status);
            const exceededUsage = usage ? exceededPlanUsage(usage, ent) : { users: null, employees: null };
            const exceedsCapacity = exceededUsage.users !== null || exceededUsage.employees !== null;
            const planModules = modules.map((module) => moduleLabels[module] ?? module.replaceAll('-', ' ').replace(/\b\w/g, (char) => char.toUpperCase()));
            return <article key={plan.id} className={`relative flex flex-col rounded-2xl border bg-white p-5 shadow-[0_4px_18px_rgba(37,30,79,.04)] ${isRecommended ? 'border-amber-500 ring-1 ring-amber-300' : 'border-[#e7e5ef]'}`}>
              {isRecommended && <span className="absolute -top-3 right-4 rounded-full bg-amber-700 px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-white shadow-sm">Recommended</span>}
              <div className="flex items-start justify-between gap-2"><div className="flex items-center gap-3"><span className={`flex h-10 w-10 items-center justify-center rounded-xl ${isRecommended ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-600'}`}>{isRecommended ? <Crown size={19}/> : <ShieldCheck size={19}/>}</span><div><h3 className="font-bold text-[#252943]">{plan.name}</h3><p className="text-xs text-slate-500">{ent.maxEmployees == null && ent.employeeLimit == null ? 'Employee limit not configured' : `Up to ${ent.maxEmployees ?? ent.employeeLimit} employees`}</p>{typeof ent.maxUsers === 'number' && <p className="text-[11px] text-slate-400">Up to {ent.maxUsers} registered users</p>}</div></div>{isCurrent && <span className="whitespace-nowrap rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-700">Current plan</span>}</div>
              <div className="mt-3 flex gap-2"><button type="button" disabled={!isCurrent && action !== 'SUBSCRIBE'} onClick={() => setBillingInterval('SIX_MONTHLY')} className={`rounded-md px-3 py-1.5 text-xs font-semibold ${selectedCycle === 'SIX_MONTHLY' ? 'bg-amber-700 text-white' : 'bg-slate-100 text-slate-600'} disabled:cursor-not-allowed disabled:opacity-70`}>Six-monthly</button><button type="button" disabled={!isCurrent && action !== 'SUBSCRIBE'} onClick={() => setBillingInterval('YEARLY')} className={`rounded-md px-3 py-1.5 text-xs font-semibold ${selectedCycle === 'YEARLY' ? 'bg-amber-700 text-white' : 'bg-slate-100 text-slate-600'} disabled:cursor-not-allowed disabled:opacity-70`}>Yearly</button></div>
              {selectedCycle === 'YEARLY' && sixMonthlyEstimateMinor !== null && yearlyEstimateMinor !== null && sixMonthlyEstimateMinor * 2 > yearlyEstimateMinor && <p className="mt-1 text-xs font-semibold text-emerald-700">Save {money(sixMonthlyEstimateMinor * 2 - yearlyEstimateMinor, price?.currency)} on yearly billing</p>}
              <div className="mt-5 flex items-end gap-1"><span className="text-[28px] font-extrabold tracking-tight text-[#252943]">{price ? money(price.amountMinor, price.currency) : 'Price unavailable'}</span>{price && <span className="pb-1 text-xs text-slate-500">per employee/month · billed {selectedCycle === 'SIX_MONTHLY' ? 'six-monthly' : 'yearly'}</span>}</div>
              <p className="mt-1 text-xs text-slate-500">{perEmployee === null ? 'Per-employee fee unavailable' : `${money(perEmployee)} per billable employee / month · minimum ${minEmployees}`}</p>
              <div className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-600"><p>Active employees: {activeEmployees} · billable employees: {billableEmployees}</p><p>Estimated {selectedCycle.toLowerCase()} total: {estimateMinor === null ? 'Unavailable' : money(estimateMinor, price?.currency)} using configured inclusions and pricing adjustments.</p></div>
              <div className="my-4 border-t border-[#eeecf4]"/><p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-400">Included features</p>
              <ul className="flex-1 space-y-2">{planModules.map((label, index) => <li key={`${label}-${index}`} className="flex items-start gap-2 text-xs leading-5 text-slate-600"><Check size={15} className="mt-0.5 shrink-0 text-emerald-600"/>{label}</li>)}</ul>
              <p className="mt-3 flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2 text-[11px] leading-4 text-slate-600"><span className="mt-0.5 shrink-0">📷</span>{plan.key === 'enterprise' ? 'Attendance: image capture with location tracking.' : 'Attendance: image capture with optional location.'}</p>
              {isScheduled && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">Scheduled for {date(scheduled?.effectiveAt)} renewal</p>}
              {exceededUsage.users !== null && <p role="alert" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[11px] leading-4 text-amber-800">Reduce registered users to {exceededUsage.users} or fewer before checkout.</p>}
              {exceededUsage.employees !== null && <p role="alert" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[11px] leading-4 text-amber-800">Reduce active employees to {exceededUsage.employees} or fewer before checkout.</p>}
              <div className="mt-4">
                {canRenewEnterprise && price ? <button disabled={Boolean(busy) || exceedsCapacity} onClick={() => void doCheckout(plan, price, 'RENEW')} className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-60"><CreditCard size={16}/>{busy === `${plan.id}:${price.id}` ? 'Starting renewal…' : latestPayment?.status === 'PENDING' ? 'Renew Plan · Payment pending' : 'Renew Plan'}</button>
                  : isCurrent && action === null ? <div className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-700">Current plan</div>
                    : action === 'DOWNGRADE' && canPay ? <button type="button" onClick={() => { setSelectedPlanKey(plan.key); document.getElementById('schedule-title')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }} className="flex w-full items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-800 hover:bg-amber-100"><ArrowDownRight size={16}/> Downgrade</button>
                      : action === 'UPGRADE' && canPay && price ? <button disabled={Boolean(busy) || exceedsCapacity} onClick={() => void doCheckout(plan, price, action)} className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-60"><ArrowUpRight size={16}/> Upgrade Plan</button>
                        : action === 'SWITCH_CYCLE' && canPay && price ? <button disabled={Boolean(busy) || exceedsCapacity} onClick={() => void doCheckout(plan, price, action)} className="flex w-full items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"><CreditCard size={16}/> Switch billing cycle</button>
                          : !canPay ? <p className="text-center text-xs text-slate-400">Billing permission required</p> : null}
              </div>
            </article>;
          })}{visiblePlans.length === 0 && <div className="rounded-2xl border border-dashed border-[#dcd8e9] bg-white p-8 text-center text-sm text-slate-500 md:col-span-3">{isProfessional ? 'No higher active plans are currently available.' : 'No configured subscription plans are available.'}</div>}</div>
        </section>

        <aside className="space-y-5">
          {!supportsUserAddOns && <section aria-labelledby="schedule-title" className="rounded-2xl border border-[#e7e3f2] bg-white p-5 shadow-[0_4px_18px_rgba(37,30,79,.05)] sm:p-6"><div className="flex items-start gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700"><Calendar size={19}/></span><div><h2 id="schedule-title" className="font-bold text-[#252943]">Schedule Plan Change</h2><p className="mt-1 text-xs leading-5 text-slate-500">Downgrades stay pending until the next manual renewal. Your current plan and access remain active until then.</p></div></div>
            {scheduled ? <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4"><p className="text-[10px] font-bold uppercase tracking-wide text-amber-700">Scheduled downgrade</p><p className="mt-1 text-base font-bold text-[#252943]">{subscription?.plan.name} <span className="font-normal text-slate-400">→</span> {scheduled.targetPlanName}</p><p className="mt-1 text-xs text-slate-600">Effective renewal date: <strong>{date(scheduled.effectiveAt)}</strong></p><p className="mt-1 text-xs text-slate-600">Target seat limit: {scheduled.seatLimit ?? 'Unlimited'}</p></div> : <div className="mt-5 rounded-xl bg-[#faf9fd] p-4 text-xs leading-5 text-slate-600">{subscription?.expiresAt ? <>Your selected lower plan will begin on the next renewal date, <strong>{date(subscription.expiresAt)}</strong>, after the renewal is completed.</> : 'A renewal date is not available for this subscription. Contact your billing administrator before scheduling a plan change.'}</div>}
            {subscription && canPay && (lowerPlans.length > 0 || scheduled) && <div className="mt-4 space-y-3">
              <label htmlFor="target-plan" className="block text-xs font-semibold text-slate-600">Target plan</label>
              <div className="relative"><select id="target-plan" value={selectedPlanKey} onChange={(event) => setSelectedPlanKey(event.target.value)} disabled={!subscription.expiresAt || Boolean(busy)} className="w-full appearance-none rounded-xl border border-[#dedbea] bg-white px-3 py-2.5 pr-9 text-sm text-[#252943] focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-100"><option value="">Select a lower plan</option>{lowerPlans.map((plan) => <option key={plan.id} value={plan.key}>{plan.name}</option>)}</select><ChevronDown size={16} className="pointer-events-none absolute right-3 top-3 text-slate-400"/></div>
              {selectedPlan && usage && selectedPlan.entitlements && (() => { const exceeded = exceededPlanUsage(usage, selectedPlan.entitlements); return exceeded.users !== null || exceeded.employees !== null ? <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800">{exceeded.users !== null && `Reduce registered users to ${exceeded.users} or fewer`}{exceeded.users !== null && exceeded.employees !== null ? ' and ' : ''}{exceeded.employees !== null && `reduce active employees to ${exceeded.employees} or fewer`} before renewing on {selectedPlan.name}. Users and data will never be removed automatically.</p> : null; })()}
              {selectedPlan && <div className="rounded-lg border border-[#eeecf4] p-3 text-xs"><div className="flex justify-between gap-3"><span className="text-slate-500">Current plan</span><strong>{subscription.plan.name}</strong></div><div className="mt-2 flex justify-between gap-3"><span className="text-slate-500">Target plan</span><strong>{selectedPlan.name}</strong></div><div className="mt-2 flex justify-between gap-3"><span className="text-slate-500">Effective date</span><strong>{date(subscription.expiresAt) ?? 'Not available'}</strong></div></div>}
              <button onClick={() => setConfirmSchedule(true)} disabled={!selectedPlan || !subscription.expiresAt || Boolean(busy)} className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-50">{busy === 'schedule' ? <Loader2 size={16} className="animate-spin"/> : <Calendar size={16}/>} {scheduled ? 'Replace Scheduled Downgrade' : 'Schedule Downgrade'}</button>
              {scheduled && <button onClick={() => setConfirmCancel(true)} disabled={Boolean(busy)} className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#dedbea] bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50"><X size={16}/> Cancel scheduled change</button>}
            </div>}
            {!canPay && <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Contact an organization billing administrator to schedule a plan change.</p>}
          </section>}

          <section aria-labelledby="status-title" className={`rounded-2xl border bg-white p-5 shadow-[0_4px_18px_rgba(37,30,79,.05)] ${tone === 'green' ? 'border-emerald-200' : tone === 'red' ? 'border-red-200' : 'border-amber-200'}`}><div className="flex items-start gap-3"><span className={`flex h-10 w-10 items-center justify-center rounded-xl ${tone === 'green' ? 'bg-emerald-50 text-emerald-700' : tone === 'red' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>{tone === 'green' ? <CheckCircle2 size={20}/> : <AlertCircle size={20}/>}</span><div className="min-w-0 flex-1"><h2 id="status-title" className="font-bold text-[#252943]">Subscription Status</h2><p className={`mt-1 text-sm font-semibold ${tone === 'green' ? 'text-emerald-700' : tone === 'red' ? 'text-red-700' : 'text-amber-700'}`}>{statusLabel}</p><p className="mt-1 text-xs leading-5 text-slate-500">{!subscription ? 'No plan is assigned yet. Contact your organization billing administrator to get started.' : subscription.accessRestricted ? 'Workspace access is restricted. Review billing history and renew to restore access.' : latestPayment?.status === 'PENDING' ? 'A payment is awaiting verification. Status updates after confirmation from the payment provider.' : latestPayment?.status === 'FAILED' ? 'The latest payment did not complete. Review billing history and retry renewal if required.' : status === 'ACTIVE' ? 'Your subscription is active and in good standing.' : status === 'CANCELLED' ? 'This subscription is cancelled. Choose a plan to subscribe again.' : status === 'EXPIRED' || status === 'PAST_DUE' ? 'Renewal is needed to continue workspace access.' : 'Subscription status is based on your organization billing record.'}</p></div></div><button onClick={() => billingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-[#dedbea] bg-white px-4 py-2.5 text-sm font-semibold text-amber-800 hover:bg-amber-50"><CreditCard size={16}/> View Billing History</button>{isEnterprise && renewalAction === 'RENEW' && renewalPlan && renewalPrice && canPay && <button disabled={Boolean(busy)} onClick={() => void doCheckout(renewalPlan, renewalPrice, 'RENEW')} className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-amber-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-800 disabled:opacity-60"><CreditCard size={16}/> Renew {renewalPlan.name}</button>}</section>
        </aside>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section aria-labelledby="seats-title" className="rounded-2xl border border-[#e7e5ef] bg-white p-5 shadow-[0_4px_18px_rgba(37,30,79,.04)] sm:p-6"><div className="flex items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[.13em] text-amber-700">Workspace capacity</p><h2 id="seats-title" className="mt-1 text-lg font-bold text-[#252943]">Seat Usage Details</h2></div><span className={`flex h-10 w-10 items-center justify-center rounded-xl ${usage?.isWithinLimit ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>{usage?.isWithinLimit ? <CheckCircle2 size={20}/> : <AlertCircle size={20}/>}</span></div>
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">{[['Employees', usage?.employeeCount ?? 'Unavailable'], ['Employee limit', subscription ? usage?.employeeLimit ?? 'Not configured' : 'Not assigned'], ['Registered users', usage?.billableUsers ?? 'Unavailable'], ['User seat limit', subscription ? usage?.userLimit ?? 'Not configured' : 'Not assigned'], ['Available user seats', subscription ? usage?.availableSeats ?? 'Not configured' : 'Not assigned'], ['Available employee slots', subscription ? usage?.availableEmployees ?? 'Not configured' : 'Not assigned']].map(([label, value]) => <div key={label} className="rounded-xl bg-[#faf9fd] p-3"><p className="text-[10px] font-medium leading-4 text-slate-500 sm:text-xs">{label}</p><p className="mt-1 text-lg font-bold text-[#252943]">{value}</p></div>)}</div>
          {usage?.isWithinLimit === true ? <p className="mt-4 flex items-center gap-2 text-xs font-medium text-emerald-700"><CheckCircle2 size={15}/> Your workspace is within its registered user limit.</p> : usage?.isWithinLimit === false ? <p role="alert" className="mt-4 flex items-start gap-2 text-xs leading-5 text-red-700"><AlertCircle size={15} className="mt-0.5 shrink-0"/>The workspace is over its current seat limit. Reduce registered users or contact your administrator.</p> : <p className="mt-4 text-xs leading-5 text-slate-500">{subscription ? 'Seat status is unavailable until the plan limit is configured.' : 'A seat limit will appear after a plan is assigned.'}</p>}
          {scheduled && usage && scheduled.seatLimit !== null && usage.billableUsers > scheduled.seatLimit && <p role="alert" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800">Scheduled plan needs {Math.max(0, usage.billableUsers - scheduled.seatLimit)} fewer registered user(s) by renewal. Reduce memberships before renewing. No automatic deletions occur.</p>}
          {current.quantityReconciliation && <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50 p-3 text-xs leading-5 text-blue-950"><p className="font-semibold">Employee billing quantity</p><p className="mt-1">Current billable employee quantity = max(10, active employees). This reconciliation does not change an existing contract or charge.</p><p className="mt-1">Signup estimate: {current.quantityReconciliation.estimatedEmployeesAtSignup ?? 'not recorded'} · actual active employees: {current.quantityReconciliation.actualEmployees} · current billable quantity: {current.quantityReconciliation.currentBillableEmployees} (minimum {current.quantityReconciliation.minimumBillableEmployees}).</p>{current.quantityReconciliation.changeRequiresAdministratorConfirmation ? <p className="mt-1">{current.quantityReconciliation.additionalEmployeesRequiringConfirmation} employee(s) are above the purchased quantity. No charge or quantity increase is applied automatically; an administrator must review and confirm any paid change.</p> : <p className="mt-1">Quantity reductions take effect at renewal on {date(current.quantityReconciliation.removalEffectiveAt) ?? 'the subscription renewal date'}; no mid-term refund is applied.</p>}</div>}
        </section>

        <section ref={billingRef} aria-labelledby="history-title" className="scroll-mt-6 rounded-2xl border border-[#e7e5ef] bg-white p-5 shadow-[0_4px_18px_rgba(37,30,79,.04)] sm:p-6"><div className="flex items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[.13em] text-amber-700">Payments & renewals</p><h2 id="history-title" className="mt-1 text-lg font-bold text-[#252943]">Billing History</h2></div><CreditCard size={20} className="text-amber-700"/></div>
          <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[520px] text-left text-xs"><thead className="text-[10px] uppercase tracking-wide text-slate-400"><tr><th className="pb-2 font-semibold">Date</th><th className="pb-2 font-semibold">Plan</th><th className="pb-2 font-semibold">Amount</th><th className="pb-2 font-semibold">Status</th><th className="pb-2 font-semibold">Invoice</th></tr></thead><tbody>{payments.slice(0, 5).map((payment) => <tr key={payment.id} className="border-t border-[#f0eef5]"><td className="py-2.5 pr-3 text-slate-600">{date(payment.createdAt)}</td><td className="py-2.5 pr-3 font-medium text-[#252943]">{payment.order.planSnapshot?.purpose === 'ADDITIONAL_USER_CAPACITY' ? `Additional user capacity (${payment.order.planSnapshot.quantity ?? 0})` : payment.order.planSnapshot?.planName ?? 'Subscription'}</td><td className="py-2.5 pr-3 text-slate-600">{money(payment.amountMinor, payment.currency)}</td><td className="py-2.5 pr-3"><span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${payment.status === 'SUCCEEDED' ? 'bg-emerald-50 text-emerald-700' : payment.status === 'PENDING' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600'}`}>{payment.status.replaceAll('_', ' ')}</span></td><td className="py-2.5 text-slate-600">{payment.order.invoice?.invoiceNumber ?? '—'}</td></tr>)}{payments.length === 0 && <tr><td className="py-6 text-center text-slate-500" colSpan={5}>No billing records yet.</td></tr>}</tbody></table></div>
          <details className="mt-4 border-t border-[#f0eef5] pt-3"><summary className="cursor-pointer text-xs font-semibold text-amber-800">Subscription event history ({events.length})</summary><div className="mt-3 max-h-40 space-y-2 overflow-y-auto">{events.map((event) => <article key={event.id} className="flex items-start justify-between gap-3 rounded-lg bg-[#faf9fd] px-3 py-2"><div><p className="text-xs font-medium text-slate-700">{event.action.replaceAll('.', ' ').replaceAll('_', ' ')}</p><p className="mt-0.5 text-[10px] text-slate-500">{event.actor ? `${event.actor.firstName} ${event.actor.lastName} · ` : ''}{new Date(event.createdAt).toLocaleString()}</p></div></article>)}{events.length === 0 && <p className="text-xs text-slate-500">No subscription events recorded.</p>}</div></details>
        </section>
      </div>

      {addOnOpen && <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto overscroll-contain bg-slate-950/40 px-4 py-4 sm:items-center" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setAddOnOpen(false); }}><section role="dialog" aria-modal="true" aria-labelledby="addon-capacity-title" className="my-auto max-h-[calc(100dvh_-_2rem)] w-full min-w-0 max-w-md overflow-y-auto overscroll-contain rounded-2xl bg-white p-6 shadow-2xl"><div className="flex items-start justify-between gap-4"><div><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700"><Users size={19}/></span><h2 id="addon-capacity-title" className="mt-4 text-lg font-bold text-[#252943]">Add {addOnKind === 'EMPLOYEE' ? 'Employee Capacity' : 'Account Seats'}</h2><p className="mt-1 text-sm leading-5 text-slate-500">Purchase additional capacity for {subscription?.plan.name}.</p></div><button type="button" onClick={() => setAddOnOpen(false)} aria-label="Close capacity purchase" className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"><X size={18}/></button></div>
        <div className="mt-5 grid grid-cols-2 gap-2" aria-label="Current capacity usage"><div className="rounded-lg bg-[#faf9fd] p-3"><p className="text-[11px] text-slate-500">Plan capacity</p><p className="mt-1 font-bold text-[#252943]">{addOnLimit ?? 'Not configured'}</p></div><div className="rounded-lg bg-[#faf9fd] p-3"><p className="text-[11px] text-slate-500">Current usage</p><p className="mt-1 font-bold text-[#252943]">{addOnKind === 'EMPLOYEE' ? `${usage?.employeeCount ?? 0} employees` : `${usage?.billableUsers ?? 0} accounts`}</p></div><div className="rounded-lg bg-[#faf9fd] p-3"><p className="text-[11px] text-slate-500">Available capacity</p><p className="mt-1 font-bold text-[#252943]">{addOnKind === 'EMPLOYEE' ? usage?.availableEmployees ?? 'Not configured' : usage?.availableSeats ?? 'Not configured'}</p></div><div className="rounded-lg bg-[#faf9fd] p-3"><p className="text-[11px] text-slate-500">Billing cycle</p><p className="mt-1 font-bold text-[#252943]">{addOnBillingInterval?.replace('_', ' ') ?? 'Unavailable'}</p></div></div>
        <label htmlFor="addon-capacity-quantity" className="mt-5 block text-sm font-semibold text-slate-700">Additional {addOnKind === 'EMPLOYEE' ? 'employees' : 'accounts'} to purchase</label><input id="addon-capacity-quantity" type="number" min="1" step="1" value={addOnQuantity} onChange={(event) => setAddOnQuantity(event.target.value)} className="mt-2 w-full rounded-xl border border-[#dedbea] bg-white px-3 py-2.5 text-sm text-[#252943] focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-100"/>
        {addOnPriceConfigured ? <div className="mt-4 rounded-xl bg-[#faf9fd] p-4 text-sm"><div className="flex justify-between gap-4"><span className="text-slate-500">Price per capacity unit / month</span><strong>{money(addOnFee ?? 0)} / month</strong></div><p className="mt-3 text-xs text-slate-500">The server calculates remaining-term proration and configured tax before checkout.</p></div> : <p role="status" className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">A positive add-on price and capacity limit are required for this subscription.</p>}
        <p className="mt-3 text-xs leading-5 text-slate-500">The charge uses the current plan’s per-user rate and billing interval. Your registered-user limit increases only after successful payment verification; cancelled or failed payments do not change capacity.</p>
        <div className="mt-6 flex justify-end gap-2"><button type="button" disabled={Boolean(busy)} onClick={() => setAddOnOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600">Cancel</button><button type="button" disabled={Boolean(busy) || !canPurchaseAddOns || !addOnPriceConfigured || !addOnTotalIsSafe} onClick={() => void purchaseAdditionalCapacity()} className="inline-flex items-center gap-2 rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{busy === `add-on-${addOnKind.toLowerCase()}` ? <Loader2 size={16} className="animate-spin"/> : <CreditCard size={16}/>} Continue to payment</button></div>
      </section></div>}
      {capacityReductionOpen && subscription && <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto overscroll-contain bg-slate-950/40 px-4 py-4 sm:items-center" role="presentation"><section role="dialog" aria-modal="true" aria-labelledby="capacity-reduction-title" className="my-auto w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"><h2 id="capacity-reduction-title" className="text-lg font-bold text-[#252943]">Schedule employee capacity reduction</h2><p className="mt-2 text-sm leading-6 text-slate-600">Current capacity: {usage?.employeeLimit ?? 'Not configured'} · Active employees: {usage?.employeeCount ?? 0} · Effective at: {date(subscription.expiresAt) ?? 'next renewal'}.</p><label className="mt-4 block text-sm font-semibold text-slate-700">Requested employee capacity<input type="number" min="10" step="1" value={capacityReductionQuantity} onChange={(event) => setCapacityReductionQuantity(event.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2.5"/></label><p className="mt-3 text-xs leading-5 text-slate-500">The change applies only during renewal. Employees are never automatically deactivated or deleted.</p><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setCapacityReductionOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600">Cancel</button><button type="button" disabled={Boolean(busy)} onClick={() => void scheduleEmployeeCapacityReduction()} className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Schedule reduction</button></div></section></div>}
      {confirmSchedule && selectedPlan && <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto overscroll-contain bg-slate-950/40 px-4 py-4 sm:items-center" role="presentation"><section role="dialog" aria-modal="true" aria-labelledby="confirm-plan-change" className={`my-auto max-h-[calc(100dvh_-_2rem)] w-full min-w-0 max-w-md overflow-y-auto overscroll-contain rounded-2xl bg-white p-6 shadow-2xl`}><div className="flex items-start justify-between"><div><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700"><Calendar size={19}/></span><h2 id="confirm-plan-change" className="mt-4 text-lg font-bold text-[#252943]">Confirm scheduled plan change</h2></div><button onClick={() => setConfirmSchedule(false)} aria-label="Close confirmation" className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"><X size={18}/></button></div><p className="mt-3 text-sm leading-6 text-slate-600">Your <strong>{subscription?.plan.name}</strong> plan remains active through its current period. <strong>{selectedPlan.name}</strong> will take effect on {date(subscription?.expiresAt) ?? 'the renewal date'} after you manually renew.</p><p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-800">Scheduling costs nothing and does not start a payment. The workspace must be within the target plan’s seat limit at renewal. No members or data will be removed automatically.</p><div className="mt-5 flex justify-end gap-2"><button onClick={() => setConfirmSchedule(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600">Keep current plan</button><button onClick={() => void scheduleDowngrade()} disabled={Boolean(busy)} className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{scheduled ? 'Replace schedule' : 'Schedule downgrade'}</button></div></section></div>}
      {confirmCancel && <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto overscroll-contain bg-slate-950/40 px-4 py-4 sm:items-center"><section role="dialog" aria-modal="true" aria-labelledby="confirm-cancel-change" className={`my-auto max-h-[calc(100dvh_-_2rem)] w-full min-w-0 max-w-md overflow-y-auto overscroll-contain rounded-2xl bg-white p-6 shadow-2xl`}><h2 id="confirm-cancel-change" className="text-lg font-bold text-[#252943]">Cancel scheduled plan change?</h2><p className="mt-2 text-sm leading-6 text-slate-600">Your workspace will continue on {subscription?.plan.name} at renewal unless you schedule another change.</p><div className="mt-5 flex justify-end gap-2"><button onClick={() => setConfirmCancel(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600">Keep schedule</button><button onClick={() => void cancelDowngrade()} disabled={Boolean(busy)} className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Cancel scheduled change</button></div></section></div>}
    </div>
  </main>;
}
