'use client';

import { formatCurrency } from '@/lib/currency';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BrandLogo } from '@/components/branding/BrandLogo';
import { useParams } from 'next/navigation';
const API = (process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
type OrderStatus = { id: string; status: string; amountMinor: number; currency: string; plan: { planName?: string; billingInterval?: string }; payments: Array<{ status: string; verifiedAt: string | null }>; provisioning: { request: string | null; organization: { name: string; slug: string; status: string; tenantSubscription?: { status: string; plan: { name: string } } } | null; jobs: Array<{ status: string; attempts: number; lastError: string | null }> } };

export default function OrderStatusPage() {
  const params = useParams<{ orderId: string }>();
  const orderId = params?.orderId ?? '';
  const [order, setOrder] = useState<OrderStatus | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    const token = sessionStorage.getItem(`hrm-order-access-${orderId}`);
    if (!token) { setError('This browser does not have the private order link. Return to the checkout browser or contact support.'); setLoading(false); return; }
    const load = async () => {
      try { const response = await fetch(`${API}/api/v1/orders/${encodeURIComponent(orderId)}`, { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' }); const data = await response.json(); if (!response.ok) throw new Error(data.message ?? 'Could not load order status.'); if (active) setOrder(data as OrderStatus); }
      catch (e) { if (active) setError(e instanceof Error ? e.message : 'Could not load order status.'); }
      finally { if (active) setLoading(false); }
    };
    void load(); const timer = window.setInterval(() => void load(), 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [orderId]);
  const money = (amount: number, currency: string) => formatCurrency(amount / 100, currency);
  return <main className="min-h-screen bg-slate-50 px-5 py-12 text-slate-900"><section className="mx-auto max-w-2xl rounded-2xl border bg-white p-7 shadow-sm"><div className="-mx-7 -mt-7 mb-5 rounded-t-2xl bg-sidebar px-7 py-4"><Link href="/" aria-label="People Pilot home"><BrandLogo className="h-11 w-44" /></Link></div><h1 className="mt-5 text-2xl font-bold">Order status</h1>{loading && <p className="mt-5">Checking current statusâ€¦</p>}{error && <p role="alert" className="mt-5 rounded bg-red-50 p-3 text-red-800">{error}</p>}{order && <><div className="mt-5 grid gap-3 rounded-lg bg-slate-50 p-4 sm:grid-cols-2"><p>Order: <span className="font-medium">{order.status.replaceAll('_', ' ')}</span></p><p>Plan: {order.plan.planName ?? 'HRM'}</p><p>Amount: {money(order.amountMinor, order.currency)}</p><p>Payment: {order.payments[order.payments.length - 1]?.status ?? 'Awaiting payment'}</p></div><h2 className="mt-6 font-semibold">Workspace</h2>{order.provisioning.organization ? <div className="mt-2 rounded-lg border p-4"><p className="font-medium">{order.provisioning.organization.name}</p><p className="text-sm text-slate-600">{order.provisioning.organization.slug}</p><p className="mt-2 text-sm">Subscription: {order.provisioning.organization.tenantSubscription?.status ?? 'Setting up'}</p><p className="text-sm">Organization status: {order.provisioning.organization.status.replaceAll('_', ' ')}. Account access: {order.provisioning.request === 'COMPLETED' ? 'The primary admin account has been created. Welcome credentials were issued by email.' : 'A Platform Admin will create the primary admin account after payment verification.'}</p></div> : <p className="mt-2 text-sm text-slate-600">{order.status === 'PENDING_PAYMENT' ? 'Waiting for a verified payment event.' : order.status === 'PAYMENT_FAILED' || order.status === 'CANCELLED' ? 'No workspace was created because payment did not complete.' : 'The verified payment is being processed.'}</p>}</>}</section></main>;
}
