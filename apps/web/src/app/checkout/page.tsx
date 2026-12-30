'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { BrandLogo } from '@/components/branding/BrandLogo';
import { formatCurrency } from '@/lib/currency';
import { calculateSubscriptionPrice } from '@hrm/shared';

type Catalog = { minimumEmployees: number; plans: Array<{ key: string; name: string; purchaseAvailable: boolean; pricing: Array<{ region: string; cycle: string; currency: string; monthlyMinor: number; months: number; minimumEmployees: number; tax: { taxableMinor: number | null; taxMinor: number | null; taxRateBasisPoints: number | null; taxMode: 'INCLUSIVE' | 'EXCLUSIVE' | null; breakdownAvailable: boolean } }> }> };
const API = (process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');

export default function CheckoutPage() {
  const params = useSearchParams();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [planKey, setPlanKey] = useState(params?.get('plan') === 'complete-ai' ? 'complete-ai' : 'essential');
  const [cycle, setCycle] = useState(params?.get('cycle') === 'SIX_MONTHLY' ? 'SIX_MONTHLY' : 'YEARLY');
  const [employeeCount, setEmployeeCount] = useState(10);
  const [organizationName, setOrganizationName] = useState('');
  const [organizationSlug, setOrganizationSlug] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [confirmedCountry, setConfirmedCountry] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const idempotency = useRef<{ fingerprint: string; key: string } | null>(null);

  useEffect(() => { fetch(`${API}/api/v1/pricing/approved`).then(async (r) => { if (!r.ok) throw new Error('Approved pricing is unavailable.'); return r.json() as Promise<Catalog>; }).then(setCatalog).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load approved prices.')); }, []);
  const selectedPlan = catalog?.plans.find((p) => p.key === planKey);
  const price = selectedPlan?.pricing.find((p) => p.region === 'IN' && p.cycle === cycle);
  const pricing = useMemo(() => {
    if (!price) return null;
    try { return calculateSubscriptionPrice({ planPriceMinor: 0, perEmployeeMonthlyFeeMinor: price.monthlyMinor, activeEmployees: employeeCount, interval: 'MONTHLY', periodMonths: price.months, minimumBillableEmployees: price.minimumEmployees, taxRateBasisPoints: price.tax.taxRateBasisPoints, taxMode: price.tax.taxMode ?? 'INCLUSIVE' }); }
    catch { return null; }
  }, [employeeCount, price]);
  const quantity = pricing?.billableEmployees ?? Math.max(catalog?.minimumEmployees ?? 10, employeeCount);
  const total = pricing?.totalMinor ?? 0;
  const tax = pricing?.taxableMinor != null && pricing.taxMinor != null ? { taxable: pricing.taxableMinor, gst: pricing.taxMinor } : null;

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError(''); setBusy(true);
    try {
      if (!confirmedCountry) throw new Error('Confirm that India is the organization’s billing country to continue.');
      if (!price || !selectedPlan?.purchaseAvailable) throw new Error('This plan is not available for purchase.');
      const payload = { plan: planKey, billingCountry: 'IN', billingCycle: cycle, employeeCount, organizationName, organizationSlug, ownerName, ownerEmail };
      const fingerprint = JSON.stringify(payload);
      if (!idempotency.current || idempotency.current.fingerprint !== fingerprint) idempotency.current = { fingerprint, key: crypto.randomUUID() };
      const orderResponse = await fetch(`${API}/api/v1/checkout/approved-orders`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': idempotency.current.key }, body: JSON.stringify(payload) });
      const order = await orderResponse.json();
      if (!orderResponse.ok) throw new Error(order.message ?? 'Order could not be created.');
      sessionStorage.setItem(`hrm-order-access-${order.orderId}`, order.accessToken);
      const sessionResponse = await fetch(`${API}/api/v1/checkout/orders/${order.orderId}/payment-session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessToken: order.accessToken }) });
      const session = await sessionResponse.json();
      if (!sessionResponse.ok) throw new Error(session.message ?? 'Payment session could not be created.');
      if (session.amountMinor !== order.amountMinor || session.currency !== order.currency) throw new Error('The payment amount does not match the confirmed order. No payment was started.');
      idempotency.current = null;
      if (session.provider !== 'payu') throw new Error('The configured provider cannot accept this subscription checkout.');
      const destination = new URL(session.checkoutUrl);
      if (destination.protocol !== 'https:' || !['test.payu.in', 'secure.payu.in'].includes(destination.hostname)) throw new Error('The configured PayU checkout endpoint is invalid.');
      const form = document.createElement('form'); form.method = 'POST'; form.action = destination.toString();
      Object.entries(session.fields as Record<string, string>).forEach(([name, value]) => { const input = document.createElement('input'); input.type = 'hidden'; input.name = name; input.value = value; form.appendChild(input); });
      document.body.appendChild(form); form.submit();
    } catch (e) { setError(e instanceof Error ? e.message : 'Checkout failed.'); setBusy(false); }
  }

  return <main className="min-h-screen bg-slate-50 px-5 py-12 text-slate-900"><div className="mx-auto max-w-3xl">
    <header className="mb-6 rounded-xl bg-sidebar px-5 py-4"><Link href="/" aria-label="People Pilot home"><BrandLogo className="h-11 w-44" /></Link></header>
    <Link href="/pricing" className="text-sm text-blue-700">← Pricing</Link><h1 className="mt-5 text-3xl font-bold">Review your subscription</h1><p className="mt-2 text-slate-600">The server recalculates the configured plan price and tax treatment, then verifies it with the payment provider.</p>
    {error && <p role="alert" className="mt-5 rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
    {!catalog ? <p className="mt-8">Loading approved prices…</p> : <form onSubmit={submit} className="mt-8 grid gap-5 rounded-2xl border bg-white p-6 shadow-sm md:grid-cols-2">
      <label className="grid gap-1 text-sm">Plan<select className="rounded-md border p-2" value={planKey} onChange={(e) => setPlanKey(e.target.value)}>{catalog.plans.map((p) => <option key={p.key} value={p.key} disabled={!p.purchaseAvailable}>{p.name}{p.purchaseAvailable ? '' : ' — unavailable'}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Billing cycle<select className="rounded-md border p-2" value={cycle} onChange={(e) => setCycle(e.target.value)}><option value="YEARLY">Annual</option><option value="SIX_MONTHLY">Six months</option></select></label>
      <label className="grid gap-1 text-sm">Organization billing country<select className="rounded-md border p-2" value="IN" onChange={() => setConfirmedCountry(false)}><option value="IN">India (INR)</option></select></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={confirmedCountry} onChange={(e) => setConfirmedCountry(e.target.checked)} required />I confirm India is the organization’s billing country.</label>
      <label className="grid gap-1 text-sm">Actual employees expected at signup<input type="number" min="0" max="100000" step="1" className="rounded-md border p-2" value={employeeCount} onChange={(e) => setEmployeeCount(Number(e.target.value))} required /></label>
      <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700"><p>Actual employee count: {employeeCount}</p><p>Billable quantity: {quantity} (minimum {catalog.minimumEmployees})</p></div>
      <label className="grid gap-1 text-sm">Organization<input className="rounded-md border p-2" value={organizationName} onChange={(e) => { setOrganizationName(e.target.value); setOrganizationSlug(e.target.value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')); }} required minLength={2} /></label>
      <label className="grid gap-1 text-sm">Workspace slug<input className="rounded-md border p-2" value={organizationSlug} onChange={(e) => setOrganizationSlug(e.target.value)} required minLength={2} /></label>
      <label className="grid gap-1 text-sm">Owner name<input className="rounded-md border p-2" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} required minLength={2} /></label>
      <label className="grid gap-1 text-sm">Owner email<input className="rounded-md border p-2" type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} required /></label>
      <section className="md:col-span-2 rounded-lg border bg-slate-50 p-4"><p className="text-lg font-semibold">{price && pricing ? formatCurrency(total / 100, price.currency) : 'This selection is unavailable'} total</p><p className="mt-1 text-sm text-slate-600">{price && pricing ? `${formatCurrency(price.monthlyMinor / 100, price.currency)} × ${price.months} months × ${quantity} employees` : 'Check the employee count and configured pricing before continuing.'}</p>{tax && <p className="mt-2 text-xs text-slate-600">{pricing?.taxMode === 'INCLUSIVE' ? 'Included tax' : 'Tax added'}: taxable value {formatCurrency(tax.taxable / 100, price!.currency)} + tax {formatCurrency(tax.gst / 100, price!.currency)}.</p>}{pricing && !tax && <p className="mt-2 text-xs text-slate-600">No tax rate is configured for this price.</p>}</section>
      <div className="md:col-span-2 flex items-center justify-between gap-4 border-t pt-5"><p className="text-xs text-slate-500">Plan 2 remains unavailable until clearance.</p><button disabled={busy || !price || !pricing || !selectedPlan?.purchaseAvailable} className="rounded-lg bg-blue-700 px-5 py-3 font-medium text-white disabled:opacity-50">{busy ? 'Preparing secure payment…' : 'Continue to secure payment'}</button></div>
    </form>}
  </div></main>;
}
