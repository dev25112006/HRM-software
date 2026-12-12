'use client';

import { formatCurrency } from '@/lib/currency';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import * as P from '@/lib/platform';

function ProvisioningCard({ row, plans, onChanged }: { row: P.PaidProvisioning; plans: P.PlatformPlan[]; onChanged: () => Promise<void> }) {
  const [organizationName, setOrganizationName] = useState(row.organization.name);
  const [organizationEmail, setOrganizationEmail] = useState(row.organization.email ?? row.order.ownerEmail);
  const [adminFullName, setAdminFullName] = useState(row.order.ownerName);
  const [adminEmail, setAdminEmail] = useState(row.order.ownerEmail);
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [planId, setPlanId] = useState(row.organization.tenantSubscription?.plan.id ?? row.order.plan.id);
  const [organizationStatus, setOrganizationStatus] = useState<'ACTIVE' | 'SUSPENDED' | 'CLOSED'>('ACTIVE');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const latestEmail = row.order.emailAttempts?.[0];
  const pending = row.status === 'AWAITING_ACCOUNT_PROVISIONING';

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      const result = await P.createProvisionedAdmin(row.order.id, { organizationName, organizationEmail, adminFullName, adminEmail, temporaryPassword: temporaryPassword || undefined, planId, organizationStatus });
      setTemporaryPassword('');
      setMessage(result.emailDelivery.status === 'SENT' ? 'Account created and welcome email accepted by the configured provider.' : result.emailDelivery.status === 'DEVELOPMENT_CAPTURED' ? 'Account created. Message captured in the development mailbox; no external email was sent.' : 'Account created, but welcome email delivery failed. You can retry below.');
      await onChanged();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Account provisioning failed.'); }
    finally { setBusy(false); }
  };

  const resend = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await P.resendProvisionedAdminCredentials(row.order.id);
      setMessage(result.emailDelivery.status === 'SENT' ? 'A new temporary password was issued and the welcome email was accepted by the configured provider.' : result.emailDelivery.status === 'DEVELOPMENT_CAPTURED' ? 'A new temporary password was issued. Message captured in the development mailbox; no external email was sent.' : 'A new temporary password was issued, but email delivery failed. Retry to issue another one.');
      await onChanged();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Credential delivery failed.'); }
    finally { setBusy(false); }
  };

  return <article className="rounded-xl border border-border bg-card p-5 shadow-sm">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><h2 className="font-semibold">{row.organization.name}</h2><p className="mt-1 text-sm text-muted-foreground">Paid order {row.order.id} · {row.order.plan.name} · {formatCurrency(row.order.amountMinor / 100, row.order.currency)}</p><p className="mt-1 text-xs text-muted-foreground">Payment verified {row.order.payments[0]?.verifiedAt ? new Date(row.order.payments[0].verifiedAt).toLocaleString() : '—'}</p></div>
      <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium">{pending ? 'Account provisioning pending' : 'Admin account created'}</span>
    </div>
    {latestEmail && <p className="mt-3 text-sm text-muted-foreground">Latest welcome email: {latestEmail.status.toLowerCase().replaceAll('_', ' ')} · {new Date(latestEmail.createdAt).toLocaleString()}</p>}
    {row.primaryAdmin && <p className="mt-2 text-sm">Primary admin: <strong>{row.primaryAdmin.firstName} {row.primaryAdmin.lastName}</strong> · {row.primaryAdmin.email}</p>}
    {message && <p role="status" className="mt-4 rounded-lg border border-border bg-muted/50 p-3 text-sm">{message}</p>}
    {error && <p role="alert" className="mt-4 rounded-lg border border-border bg-muted p-3 text-sm">{error}</p>}
    {pending ? <form onSubmit={create} className="mt-5 grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-medium">Organization name<input required minLength={2} maxLength={120} value={organizationName} onChange={(event) => setOrganizationName(event.target.value)} className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2" /></label>
      <label className="text-sm font-medium">Organization email<input required type="email" value={organizationEmail} onChange={(event) => setOrganizationEmail(event.target.value)} className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2" /></label>
      <label className="text-sm font-medium">Organization Admin full name<input required minLength={2} value={adminFullName} onChange={(event) => setAdminFullName(event.target.value)} className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2" /></label>
      <label className="text-sm font-medium">Admin login email<input required type="email" value={adminEmail} onChange={(event) => setAdminEmail(event.target.value)} className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2" /></label>
      <label className="text-sm font-medium">Temporary password <span className="font-normal text-muted-foreground">(leave blank to generate)</span><input type="password" autoComplete="new-password" minLength={12} maxLength={128} value={temporaryPassword} onChange={(event) => setTemporaryPassword(event.target.value)} className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2" /></label>
      <label className="text-sm font-medium">Assigned subscription plan<select required value={planId} onChange={(event) => setPlanId(event.target.value)} className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2">{plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}{plan.isActive ? '' : ' (inactive)'}</option>)}</select></label>
      <label className="text-sm font-medium">Organization status<select value={organizationStatus} onChange={(event) => setOrganizationStatus(event.target.value as typeof organizationStatus)} className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2"><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option><option value="CLOSED">Closed</option></select></label>
      <p className="self-end text-xs text-muted-foreground">The initial password expires after 24 hours and must be changed on first sign-in. Only its hash is stored.</p>
      <button disabled={busy || !plans.length} className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? 'Creating account…' : 'Create organization account and send welcome email'}</button>
    </form> : <div className="mt-4"><button disabled={busy} onClick={resend} className="rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50">{busy ? 'Issuing new credentials…' : 'Reset temporary password and retry welcome email'}</button><p className="mt-2 text-xs text-muted-foreground">Retrying invalidates the previous password, issues a new one, and does not create another account.</p></div>}
  </article>;
}

export default function PlatformProvisioningPage() {
  const [rows, setRows] = useState<P.PaidProvisioning[]>([]);
  const [plans, setPlans] = useState<P.PlatformPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try { const [provisioning, availablePlans] = await Promise.all([P.fetchPaidProvisioning(), P.fetchPlans()]); setRows(provisioning); setPlans(availablePlans); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load paid provisioning requests.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return <section className="space-y-5">
    <header><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Platform administration</p><h1 className="mt-1 text-2xl font-semibold tracking-tight">Customer account provisioning</h1><p className="mt-2 max-w-3xl text-sm text-muted-foreground">Verified PayU purchases create a pending organization and subscription. Create the primary Organization Admin account here; no customer activation link is issued.</p></header>
    {error && <p role="alert" className="rounded-lg border border-border bg-muted p-3 text-sm">{error} <button onClick={() => { setLoading(true); void load(); }} className="ml-2 underline">Retry</button></p>}
    {loading ? <div className="h-48 animate-pulse rounded-xl bg-muted" /> : rows.length ? <div className="space-y-4">{rows.map((row) => <ProvisioningCard key={row.id} row={row} plans={plans} onChanged={load} />)}</div> : <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No verified paid orders are awaiting account provisioning.</div>}
  </section>;
}
