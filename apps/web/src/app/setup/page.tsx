'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/http';
import { selectSetupStep } from '@/lib/setup-navigation';

type SetupItem = { step: number; title: string; required: boolean; complete: boolean; href: string; missing: string[] };
type SetupState = { currentStep: number; completionPercent: number; complete: boolean; dismissed: boolean; updatedAt: string | null; items: SetupItem[]; skippedSteps: number[]; reviewedSteps: number[] };
const stepDescriptions = [
  'Confirm the organization name, address, country, local timezone and currency.',
  'Add the active departments employees belong to.',
  'Assign active designations when the organization uses them.',
  'Add the employee profiles that use this organization.',
  'Set organization workdays or create an active shift with its working days.',
  'Add an effective leave policy for an active leave type.',
  'Create an active salary structure when payroll is included in the organization plan.',
  'Assign organization roles and permission grants to active members.',
];

async function read<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null) as { message?: unknown } | null;
  if (!response.ok) throw new Error(typeof body?.message === 'string' ? body.message : 'Unable to save setup progress.');
  return body as T;
}

export default function SetupWizardPage() {
  const [state, setState] = useState<SetupState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setState(await apiFetch('/settings/setup-wizard', { cache: 'no-store' }).then(read<SetupState>)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Setup is unavailable.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    void load();
    const refresh = () => { void load(); };
    window.addEventListener('organization-setup-readiness-invalidated', refresh);
    return () => window.removeEventListener('organization-setup-readiness-invalidated', refresh);
  }, [load]);

  const current = state?.items.find((item) => item.step === state.currentStep) ?? state?.items[0];
  const completeCount = useMemo(() => state?.items.filter((item) => item.complete).length ?? 0, [state]);
  const update = async (payload: { currentStep?: number; skipStep?: number; reviewStep?: number; dismiss?: boolean }) => {
    if (!state) return false;
    const previousStep = state.currentStep;
    if (payload.currentStep !== undefined) setState((currentState) => currentState ? selectSetupStep(currentState, payload.currentStep!) : currentState);
    setBusy(true); setError('');
    try { setState(await apiFetch('/settings/setup-wizard', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }).then(read<SetupState>)); return true; }
    catch (cause) { if (payload.currentStep !== undefined) setState((currentState) => currentState ? { ...currentState, currentStep: previousStep } : currentState); setError(cause instanceof Error ? cause.message : 'Unable to save setup progress.'); return false; }
    finally { setBusy(false); }
  };
  const skipAndExplore = async () => { if (await update({ currentStep: current?.step ?? 1, skipStep: current?.step, dismiss: true })) window.location.assign('/dashboard'); };

  if (loading) return <div className="mx-auto max-w-5xl p-6" aria-busy="true">Loading organization setup…</div>;
  if (!state || !current) return <section className="mx-auto max-w-3xl rounded-xl border border-border bg-card p-6"><h1 className="text-xl font-semibold">Setup wizard unavailable</h1><p role="alert" className="mt-2 text-sm text-danger">{error || 'Sign in as the organization administrator to manage setup.'}</p><Link href="/dashboard" className="mt-4 inline-block text-sm font-medium text-primary">Explore the dashboard</Link></section>;

  return <section className="mx-auto max-w-5xl space-y-6">
    <header className="rounded-2xl border border-border bg-card p-6 sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-primary">Organization setup</p><h1 className="mt-2 text-2xl font-bold">Get your company ready to go live</h1><p className="mt-2 max-w-2xl text-sm text-muted-foreground">Progress is saved to your organization and resumes here after refresh or sign-in. You can explore HRM while setup is in progress.</p></div><button disabled={busy} onClick={() => void update({ currentStep: current.step, dismiss: true })} className="rounded-lg border border-border px-4 py-2 text-sm font-semibold hover:bg-muted disabled:opacity-50">Save and explore modules</button></div>
      <div className="mt-6"><div className="flex justify-between text-xs"><span>{completeCount} of {state.items.length} setup items complete</span><span>{state.completionPercent}%</span></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${state.completionPercent}%` }}/></div></div>
    </header>

    {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{error}</p>}

    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_19rem]">
      <article className="rounded-2xl border border-border bg-card p-6 sm:p-8">
        <div className="flex items-center justify-between gap-3"><span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">Step {current.step} of {state.items.length}</span><span className={`text-xs font-semibold ${current.complete ? 'text-success' : 'text-warning'}`}>{current.complete ? 'Complete' : 'Needs attention'}</span></div>
        <h2 className="mt-5 text-xl font-bold">{current.title}</h2><p className="mt-2 text-sm text-muted-foreground">{stepDescriptions[current.step - 1]}</p>
        {!current.complete && current.missing.length > 0 && <div className="mt-5 rounded-lg border border-warning/30 bg-warning/5 p-4"><p className="text-sm font-semibold">Still needed</p><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{current.missing.map((item) => <li key={item}>{item}</li>)}</ul></div>}
        <div className="mt-6 flex flex-wrap gap-3"><Link href={current.href} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Open setup</Link></div>
        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5"><button disabled={busy || current.step <= 1} onClick={() => void update({ currentStep: current.step - 1 })} className="rounded-lg border border-border px-4 py-2 text-sm font-medium disabled:opacity-40">Previous</button><div className="flex flex-wrap gap-3"><button disabled={busy} onClick={() => void skipAndExplore()} className="rounded-lg border border-border px-4 py-2 text-sm font-medium disabled:opacity-50">Skip for now</button>{current.step < state.items.length ? <button disabled={busy} onClick={() => void update({ currentStep: current.step + 1 })} className="rounded-lg bg-foreground px-4 py-2 text-sm font-semibold text-background disabled:opacity-50">Save and continue</button> : <button disabled={busy || !state.complete} onClick={() => void update({ currentStep: state.items.length })} className="rounded-lg bg-foreground px-4 py-2 text-sm font-semibold text-background disabled:opacity-50">{state.complete ? 'Finish setup' : 'Resolve required items first'}</button>}</div></div>
        {state.updatedAt && <p className="mt-4 text-xs text-muted-foreground">Progress saved {new Date(state.updatedAt).toLocaleString()}.</p>}
      </article>
      <aside className="rounded-2xl border border-border bg-card p-4"><h2 className="px-2 text-sm font-semibold">Organization go-live checklist</h2><p className="px-2 pt-1 text-xs text-muted-foreground">Required actions are checked against organization data. Payroll is optional when it is not in your plan.</p><ol className="mt-3 space-y-1">{state.items.map((item) => <li key={item.step}><button onClick={() => void update({ currentStep: item.step })} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm ${item.step === current.step ? 'bg-primary/10 text-primary' : 'hover:bg-muted'}`}><span className={`flex h-6 w-6 items-center justify-center rounded-full border text-xs ${item.complete ? 'border-success bg-success text-white' : 'border-border'}`}>{item.complete ? '✓' : item.step}</span><span className="min-w-0 flex-1"><span className="block">{item.title}</span><small className="text-[10px] text-muted-foreground">{item.required ? 'Required' : 'Optional (not applicable)'}</small></span></button></li>)}</ol></aside>
    </div>
  </section>;
}
