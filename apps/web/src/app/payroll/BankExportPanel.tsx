'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/http';

type BankConfiguration = {
  status: string;
  config: { providerId: string; formatId: string; currency: string; fieldMappings: Record<string, string>; credentialConfigured: boolean } | null;
  supportedAdapters: Array<{ providerId: string; formatId: string }>;
};

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null) as { message?: unknown } | null;
  if (!response.ok) throw new Error(typeof body?.message === 'string' ? body.message : 'Bank configuration request failed.');
  return body as T;
}

export function BankExportPanel({ periodId, canManage }: { periodId: string; canManage: boolean }) {
  const [configuration, setConfiguration] = useState<BankConfiguration | null>(null);
  const [providerId, setProviderId] = useState('');
  const [formatId, setFormatId] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [credentialReference, setCredentialReference] = useState('');
  const [fieldMappings, setFieldMappings] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => {
    try {
      const result = await apiFetch('/payroll/bank-configuration').then(readJson<BankConfiguration>);
      setConfiguration(result);
      if (result.config) {
        setProviderId(result.config.providerId);
        setFormatId(result.config.formatId);
        setCurrency(result.config.currency);
        setFieldMappings(result.config.fieldMappings ?? {});
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Bank configuration could not be loaded.');
    }
  };

  useEffect(() => { void load(); }, []);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await apiFetch('/payroll/bank-configuration', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId, formatId, currency, accountNumberField: fieldMappings.accountNumber, bankCodeField: fieldMappings.bankCode, beneficiaryField: fieldMappings.beneficiary, amountField: fieldMappings.amount, currencyField: fieldMappings.currency, ...(credentialReference ? { credentialReference } : {}) }),
      }).then(readJson<BankConfiguration>);
      setConfiguration(result);
      setNotice(result.status === 'CONFIGURED' ? 'Bank configuration validated.' : 'Configuration saved; export remains disabled until this bank format has a reviewed adapter.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Bank configuration could not be saved.');
    } finally { setBusy(false); }
  };

  const runExport = async (submitToProvider: boolean) => {
    if (!periodId) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await apiFetch(`/payroll/periods/${periodId}/bank-export`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey: crypto.randomUUID(), submitToProvider }),
      });
      if (!response.ok) await readJson(response);
      if (submitToProvider) {
        const result = await response.json() as { status: string; providerReference: string };
        setNotice(`Provider accepted handoff with status ${result.status}. Reference: ${result.providerReference}`);
      } else {
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `payroll-${periodId}.${configuration?.config?.formatId.split('.').at(-1) ?? 'export'}`;
        anchor.click(); URL.revokeObjectURL(url);
        setNotice('Export generated. This does not indicate that any payment was sent or completed.');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Bank export could not be generated.');
    } finally { setBusy(false); }
  };

  const supported = configuration?.supportedAdapters ?? [];
  return <section className="space-y-3 rounded-xl border border-border bg-card p-5">
    <div><h2 className="font-semibold">Bank export configuration</h2><p className="mt-1 text-sm text-muted-foreground">Only registered adapters for approved provider formats can export or submit payments. Generating a file never marks an employee as paid.</p></div>
    {configuration ? <p role="status" className="rounded-lg bg-muted/50 p-3 text-sm">Configuration status: <strong>{configuration.status.replaceAll('_', ' ')}</strong> | Registered formats: {supported.length ? supported.map((item) => `${item.providerId}/${item.formatId}`).join(', ') : 'none'}</p> : <p aria-busy="true" className="text-sm text-muted-foreground">Loading bank configuration...</p>}
    {canManage && <form onSubmit={(event) => void save(event)} className="grid gap-2 sm:grid-cols-2">
      <label className="grid gap-1 text-xs">Provider identifier<input required maxLength={80} pattern="[A-Za-z0-9._-]+" value={providerId} onChange={(event) => setProviderId(event.target.value)} className="rounded-md border px-3 py-2" /></label>
      <label className="grid gap-1 text-xs">Official format identifier<input required maxLength={100} pattern="[A-Za-z0-9._-]+" value={formatId} onChange={(event) => setFormatId(event.target.value)} className="rounded-md border px-3 py-2" /></label>
      <label className="grid gap-1 text-xs">Currency<input required maxLength={3} pattern="[A-Z]{3}" value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} className="rounded-md border px-3 py-2" /></label>
      <label className="grid gap-1 text-xs">Secret reference name<input maxLength={100} pattern="[A-Z][A-Z0-9_]*" value={credentialReference} onChange={(event) => setCredentialReference(event.target.value.toUpperCase())} placeholder="Secret manager key name" className="rounded-md border px-3 py-2" /><small className="text-muted-foreground">Enter a reference name only. Never enter a credential value.</small></label>
      <fieldset className="grid gap-2 sm:col-span-2 sm:grid-cols-2"><legend className="text-xs font-semibold">Provider field mappings</legend>{(['accountNumber', 'bankCode', 'beneficiary', 'amount', 'currency'] as const).map((key) => <label key={key} className="grid gap-1 text-xs">{key}<input maxLength={500} value={fieldMappings[key] ?? ''} onChange={(event) => setFieldMappings((current) => ({ ...current, [key]: event.target.value }))} className="rounded-md border px-3 py-2" /></label>)}</fieldset>
      <button disabled={busy} className="justify-self-start rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground">Save configuration</button>
    </form>}
    {canManage && <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || configuration?.status !== 'CONFIGURED'} onClick={() => void runExport(false)} className="rounded-md border border-border px-3 py-2 text-sm disabled:opacity-50">Generate export file</button><button type="button" disabled={busy || configuration?.status !== 'CONFIGURED'} onClick={() => void runExport(true)} className="rounded-md border border-border px-3 py-2 text-sm disabled:opacity-50">Submit payment batch to provider</button></div>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}{notice && <p role="status" className="text-sm text-emerald-700">{notice}</p>}
  </section>;
}
