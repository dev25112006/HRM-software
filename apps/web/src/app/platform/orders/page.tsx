'use client';

import { formatCurrency } from '@/lib/currency';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/http';

type Payment = { provider: string; providerPaymentId: string; status: string; amountMinor: number; currency: string; verifiedAt: string | null; createdAt: string };
type Job = { id: string; status: string; attempts: number; lastError: string | null; updatedAt: string };
type EmailAttempt = { id: string; kind: string; status: string; attempts: number; lastError: string | null; createdAt: string };
type Order = { id: string; ownerEmail: string; organizationName: string; status: string; amountMinor: number; currency: string; planSnapshot: { planName?: string }; createdAt: string; payments: Payment[]; outboxEvents: Job[]; emailAttempts: EmailAttempt[]; webhookEvents: Array<{ providerEventId: string; eventType: string; receivedAt: string }> };
const money = (amount: number, currency: string) => formatCurrency(amount / 100, currency);

export default function PlatformOrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { const response = await apiFetch('/api/v1/admin/orders'); if (!response.ok) throw new Error('Could not load orders.'); setOrders(await response.json() as Order[]); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load orders.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function action(path: string, label: string) {
    setNotice(''); setError('');
    try { const response = await apiFetch(path, { method: 'POST' }); const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.message ?? `${label} failed.`); setNotice(`${label} accepted.`); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : `${label} failed.`); }
  }

  return <section><div className="flex flex-wrap items-end justify-between gap-4"><div><h2 className="text-2xl font-bold text-slate-900">Orders & payments</h2><p className="mt-1 text-sm text-slate-600">Verified payments, provisioning jobs and activation delivery.</p></div><button onClick={() => void load()} className="rounded-lg border bg-white px-4 py-2 text-sm">Refresh</button></div>
    {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {loading ? <p className="mt-8 text-slate-600">Loading orders…</p> : orders.length === 0 ? <p className="mt-8 rounded-lg border bg-white p-6 text-slate-600">No orders yet.</p> : <div className="mt-6 space-y-4">{orders.map((order) => <article key={order.id} className="rounded-xl border bg-white p-5 shadow-sm"><div className="flex flex-wrap justify-between gap-3"><div><h3 className="font-semibold">{order.organizationName}</h3><p className="mt-1 text-xs text-slate-500">{order.id} · {order.ownerEmail}</p></div><div className="text-right"><p className="font-semibold">{money(order.amountMinor, order.currency)}</p><p className="text-xs text-slate-600">{order.status} · {order.planSnapshot?.planName ?? 'Plan'}</p></div></div>
      <div className="mt-4 grid gap-4 border-t pt-4 md:grid-cols-3"><div><p className="text-xs font-semibold uppercase text-slate-500">Payments / events</p>{order.payments.map((p) => <p key={p.providerPaymentId} className="mt-1 text-sm">{p.provider}: {p.status}{p.verifiedAt ? ' · verified' : ''}</p>)}{order.webhookEvents.map((e) => <p key={e.providerEventId} className="mt-1 truncate text-xs text-slate-500">{e.eventType} · {e.providerEventId}</p>)}</div><div><p className="text-xs font-semibold uppercase text-slate-500">Provisioning</p>{order.outboxEvents.map((job) => <div key={job.id} className="mt-1 text-sm"><p>{job.status} · {job.attempts} attempts</p>{job.lastError && <p className="break-words text-xs text-red-700">{job.lastError}</p>}{job.status === 'DEAD_LETTER' && <button onClick={() => void action(`/api/v1/admin/provisioning/${job.id}/retry`, 'Provisioning retry')} className="mt-2 rounded border px-2 py-1 text-xs">Retry verified order</button>}</div>)}</div><div><p className="text-xs font-semibold uppercase text-slate-500">Email delivery</p>{order.emailAttempts.map((mail) => <p key={mail.id} className="mt-1 text-sm">{mail.kind}: {mail.status}</p>)}{order.payments.some((payment) => payment.status === 'SUCCEEDED' && payment.verifiedAt) && <button onClick={() => void action(`/api/v1/admin/orders/${order.id}/confirmation-email/retry`, 'Confirmation email retry')} className="mt-2 mr-2 rounded border px-2 py-1 text-xs">Resend confirmation</button>}</div></div>
    </article>)}</div>}
  </section>;
}
