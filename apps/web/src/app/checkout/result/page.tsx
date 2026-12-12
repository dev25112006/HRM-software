'use client';

import { formatCurrency } from '@/lib/currency';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { BrandLogo } from '@/components/branding/BrandLogo';

type PaymentStatus = { paymentId: string; provider: string; amountMinor: number; currency: string; paymentStatus: string; orderStatus: string; organizationName: string; planName: string | null; verifiedAt: string | null; subscriptionPayment?: boolean; subscriptionAction?: string | null; additionalUserPurchase?: boolean; additionalUsers?: number | null; aiTokenPurchase?: boolean };
const API = (process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');

export default function CheckoutResultPage() {
  const [transactionId, setTransactionId] = useState('');
  const [status, setStatus] = useState<PaymentStatus | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async (id: string) => {
    setError('');
    try {
      const response = await fetch(`${API}/api/v1/checkout/payments/${encodeURIComponent(id)}/status`, { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.message ?? 'Payment status is unavailable.');
      setStatus(body as PaymentStatus);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Payment status is unavailable.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('transactionId') ?? '';
    setTransactionId(id);
    if (!id) { setError('No payment reference was provided.'); setLoading(false); return; }
    void refresh(id);
  }, [refresh]);

  useEffect(() => {
    if (!transactionId || !status || !['PENDING', 'CREATED'].includes(status.paymentStatus)) return;
    const timer = window.setInterval(() => void refresh(transactionId), 4000);
    return () => window.clearInterval(timer);
  }, [refresh, status, transactionId]);

  const succeeded = status?.paymentStatus === 'SUCCEEDED' && Boolean(status.verifiedAt);
  const failed = status?.paymentStatus === 'FAILED' || status?.paymentStatus === 'CANCELLED';

  return <main className="flex min-h-screen items-center justify-center bg-slate-50 p-5 text-slate-900"><section className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-7 shadow-xl shadow-slate-200/70"><div className="-mx-7 -mt-7 mb-6 rounded-t-2xl bg-sidebar px-7 py-4"><BrandLogo className="h-11 w-44" /></div>
    <span className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${succeeded ? 'bg-emerald-100 text-emerald-800' : failed ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}>{loading ? 'CHECKING' : succeeded ? 'VERIFIED' : failed ? 'NOT COMPLETED' : 'PENDING'}</span>
    <h1 className="mt-4 text-2xl font-bold">{loading ? 'Checking your payment' : succeeded ? 'Payment verified' : failed ? 'Payment not completed' : 'Payment verification pending'}</h1>
    <p className="mt-2 text-sm text-slate-600">{succeeded ? status?.aiTokenPurchase ? 'The provider verified your payment. Eli AI tokens have been credited to your organization.' : status?.additionalUserPurchase ? `The provider verified payment for ${status.additionalUsers ?? 'additional'} user capacity. Your workspace limit has been updated.` : status?.subscriptionPayment ? `The provider verified this ${status.subscriptionAction?.toLowerCase() ?? 'subscription'} payment. Your subscription has been updated.` : 'The provider verified this transaction. Your workspace provisioning will continue.' : failed ? status?.aiTokenPurchase ? 'Payment was not verified as successful. No AI tokens were credited.' : status?.additionalUserPurchase ? 'Payment was not verified as successful. Your workspace user capacity was not changed.' : 'Payment was not verified as successful. No subscription was activated or changed.' : 'We are waiting for provider verification. This page refreshes the status automatically.'}</p>
    {error && <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {status && <dl className="mt-6 space-y-3 border-y border-slate-100 py-4 text-sm"><div className="flex justify-between gap-4"><dt className="text-slate-500">Reference</dt><dd className="max-w-[65%] break-all text-right font-mono text-xs">{status.paymentId}</dd></div><div className="flex justify-between gap-4"><dt className="text-slate-500">Workspace</dt><dd className="text-right font-medium">{status.organizationName}</dd></div>{status.planName && <div className="flex justify-between gap-4"><dt className="text-slate-500">Plan</dt><dd className="text-right font-medium">{status.planName}</dd></div>}<div className="flex justify-between gap-4"><dt className="text-slate-500">Amount</dt><dd className="font-semibold">{formatCurrency(status.amountMinor / 100, status.currency)}</dd></div><div className="flex justify-between gap-4"><dt className="text-slate-500">Payment status</dt><dd className="font-medium">{status.paymentStatus}</dd></div><div className="flex justify-between gap-4"><dt className="text-slate-500">Subscription provisioning</dt><dd className="font-medium">{status.orderStatus}</dd></div></dl>}
    <div className="mt-6 flex flex-wrap justify-between gap-3"><Link href={status?.aiTokenPurchase ? '/dashboard' : status?.subscriptionPayment ? '/subscription' : '/pricing'} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium">{status?.aiTokenPurchase ? 'Return to Eli' : status?.subscriptionPayment ? 'Return to subscription' : 'Back to plans'}</Link><div className="flex gap-3">{transactionId && <button onClick={() => { setLoading(true); void refresh(transactionId); }} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium">Refresh status</button>}{failed && <Link href={status?.aiTokenPurchase ? '/dashboard' : status?.subscriptionPayment ? '/subscription' : '/checkout'} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white">{status?.aiTokenPurchase ? 'Return to Eli' : status?.subscriptionPayment ? 'Choose another plan' : 'Retry checkout'}</Link>}</div></div>
  </section></main>;
}
