'use client';

import { currencyLabel, formatCurrency } from '@/lib/currency';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { BrandLogo } from '@/components/branding/BrandLogo';

type Plan = { id: string; key: string; name: string; description: string | null; entitlements: { maxEmployees?: number; employeeLimit?: number; maxStorageMb?: number; modules?: string[] } | null; prices: Array<{ id: string; billingInterval: string; amountMinor: number; currency: string }> };
type Product = { id: string; slug: string; name: string; description: string | null; plans: Plan[] };
const API = (process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');

export default function CheckoutPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [productSlug, setProductSlug] = useState('');
  const [planKey, setPlanKey] = useState('');
  const [interval, setInterval] = useState('MONTHLY');
  const [currency, setCurrency] = useState('INR');
  const [organizationName, setOrganizationName] = useState('');
  const [organizationSlug, setOrganizationSlug] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const idempotency = useRef<{ fingerprint: string; key: string } | null>(null);

  useEffect(() => { fetch(`${API}/api/v1/products`).then(async (r) => { if (!r.ok) throw new Error('The product catalogue is unavailable.'); return r.json() as Promise<Product[]>; }).then((items) => { setProducts(items); if (items[0]) { setProductSlug(items[0].slug); setPlanKey(items[0].plans[0]?.key ?? ''); } }).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load plans.')); }, []);
  const product = products.find((p) => p.slug === productSlug);
  const plan = product?.plans.find((p) => p.key === planKey);
  const price = plan?.prices.find((p) => p.billingInterval === interval && p.currency === currency);
  const formattedPrice = useMemo(() => price ? formatCurrency(price.amountMinor / 100, price.currency) : null, [price]);
  const yearlySavings = plan?.prices.find((p) => p.billingInterval === 'MONTHLY') && plan?.prices.find((p) => p.billingInterval === 'YEARLY') ? plan.prices.find((p) => p.billingInterval === 'MONTHLY')!.amountMinor * 12 - plan.prices.find((p) => p.billingInterval === 'YEARLY')!.amountMinor : 0;
  useEffect(() => {
    if (!plan?.prices.length) return;
    const selected = plan.prices.find((p) => p.billingInterval === interval && p.currency === currency);
    const firstPrice = plan.prices[0];
    if (!selected && firstPrice) { setInterval(firstPrice.billingInterval); setCurrency(firstPrice.currency); }
  }, [plan, interval, currency]);

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError(''); setBusy(true);
    try {
      if (!price) throw new Error('This plan has no active price for the selected billing interval and currency.');
      const payload = { productSlug, planKey, interval, currency, organizationName, organizationSlug, ownerName, ownerEmail };
      const fingerprint = JSON.stringify(payload);
      if (!idempotency.current || idempotency.current.fingerprint !== fingerprint) idempotency.current = { fingerprint, key: crypto.randomUUID() };
      const orderResponse = await fetch(`${API}/api/v1/checkout/orders`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': idempotency.current.key }, body: JSON.stringify(payload) });
      const order = await orderResponse.json();
      if (!orderResponse.ok) throw new Error(order.message ?? 'Order could not be created.');
      sessionStorage.setItem(`hrm-order-access-${order.orderId}`, order.accessToken);
      const sessionResponse = await fetch(`${API}/api/v1/checkout/orders/${order.orderId}/payment-session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessToken: order.accessToken }) });
      const session = await sessionResponse.json();
      if (!sessionResponse.ok) throw new Error(session.message ?? 'Checkout session could not be created.');
      idempotency.current = null;
      if (session.provider === 'payu') {
        const destination = new URL(session.checkoutUrl);
        if (destination.protocol !== 'https:' || !['test.payu.in', 'secure.payu.in'].includes(destination.hostname)) throw new Error('The configured PayU checkout endpoint is invalid.');
        const fields = session.fields as Record<string, string>;
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = destination.toString();
        Object.entries(fields).forEach(([name, value]) => {
          const input = document.createElement('input'); input.type = 'hidden'; input.name = name; input.value = String(value); form.appendChild(input);
        });
        document.body.appendChild(form);
        form.submit();
        return;
      }
      window.location.assign(session.checkoutUrl);
    } catch (e) { setError(e instanceof Error ? e.message : 'Checkout failed.'); setBusy(false); }
  }

  return <main className="min-h-screen bg-slate-50 px-5 py-12 text-slate-900"><div className="mx-auto max-w-3xl"><header className="mb-6 rounded-xl bg-sidebar px-5 py-4"><Link href="/" aria-label="People Pilot home"><BrandLogo className="h-11 w-44" /></Link></header>
    <Link href="/pricing" className="text-sm text-blue-700">← Pricing</Link><h1 className="mt-5 text-3xl font-bold">Start your workspace</h1><p className="mt-2 text-slate-600">Plans and prices are loaded from the HRM catalogue.</p>
    {error && <p role="alert" className="mt-5 rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
    {products.length === 0 && !error ? <p className="mt-8">Loading available plans…</p> : <form onSubmit={submit} className="mt-8 grid gap-5 rounded-2xl border bg-white p-6 shadow-sm md:grid-cols-2">
      <label className="grid gap-1 text-sm">Product<select className="rounded-md border p-2" value={productSlug} onChange={(e) => { setProductSlug(e.target.value); setPlanKey(products.find((p) => p.slug === e.target.value)?.plans[0]?.key ?? ''); }} required>{products.map((p) => <option key={p.id} value={p.slug}>{p.name}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Plan<select className="rounded-md border p-2" value={planKey} onChange={(e) => setPlanKey(e.target.value)} required>{product?.plans.map((p) => <option key={p.id} value={p.key}>{p.name}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Billing interval<select className="rounded-md border p-2" value={interval} onChange={(e) => setInterval(e.target.value)}><option value="MONTHLY">Monthly</option><option value="YEARLY">Yearly</option></select></label>
      <label className="grid gap-1 text-sm">Currency<select className="rounded-md border p-2" value={currency} onChange={(e) => setCurrency(e.target.value)}>{Array.from(new Set(plan?.prices.map((p) => p.currency) ?? ['INR'])).map((c) => <option key={c} value={c}>{currencyLabel(c)}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Organization<input className="rounded-md border p-2" value={organizationName} onChange={(e) => { setOrganizationName(e.target.value); setOrganizationSlug(e.target.value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')); }} required minLength={2} /></label>
      <label className="grid gap-1 text-sm">Workspace slug<input className="rounded-md border p-2" value={organizationSlug} onChange={(e) => setOrganizationSlug(e.target.value)} required minLength={2} /></label>
      <label className="grid gap-1 text-sm">Owner name<input className="rounded-md border p-2" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} required minLength={2} /></label>
      <label className="grid gap-1 text-sm">Owner email<input className="rounded-md border p-2" type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} required /></label>
      {plan?.entitlements && <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700 md:col-span-2"><p className="font-medium">Included with {plan.name}</p><p>{typeof (plan.entitlements.maxEmployees ?? plan.entitlements.employeeLimit) === 'number' ? `Up to ${plan.entitlements.maxEmployees ?? plan.entitlements.employeeLimit} employees · ` : ''}{typeof plan.entitlements.maxStorageMb === 'number' ? `${plan.entitlements.maxStorageMb} MB storage` : ''}</p>{plan.entitlements.modules?.length ? <p className="mt-1">Modules: {plan.entitlements.modules.join(', ')}</p> : null}</div>}
      <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-4 border-t pt-5"><div><p className="font-semibold">{formattedPrice ? `${formattedPrice} / ${interval === 'YEARLY' ? 'year' : 'month'}` : 'No active price for this selection'}</p>{interval === 'YEARLY' && yearlySavings > 0 && <p className="text-xs font-medium text-emerald-700">Save {formatCurrency(yearlySavings / 100, price?.currency ?? 'INR')} per year</p>}</div><button disabled={busy || !price} className="rounded-lg bg-blue-700 px-5 py-3 font-medium text-white disabled:opacity-50">{busy ? 'Preparing checkout…' : 'Continue to secure checkout'}</button></div>
    </form>}
    <p className="mt-5 text-xs text-slate-500">Payment return screens are informational. Only a verified server-side payment event can activate a workspace.</p>
  </div></main>;
}
