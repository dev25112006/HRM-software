'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch } from '@/lib/http';

type EmailTemplate = { templateKey: string; name: string; subject: string; body: string; enabled: boolean; customized: boolean; variables: string[] };
async function readResponse<T>(response: Response): Promise<T> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body === 'object' && body && 'message' in body ? String((body as { message: unknown }).message) : 'Email template request failed.');
  return body as T;
}

export function EmailTemplatesPanel() {
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [active, setActive] = useState<EmailTemplate | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState('');

  const load = async () => {
    setLoading(true); setError('');
    try { setTemplates(await apiFetch('/email-management/templates').then(readResponse<EmailTemplate[]>)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load email templates.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!active) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await apiFetch('/email-management/templates', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(active) }).then(readResponse);
      setNotice('Template saved. New messages will use this version; already queued messages remain unchanged.');
      await load(); setActive(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to save this template.'); }
    finally { setBusy(false); }
  };

  const previewTemplate = async () => {
    if (!active) return; setBusy(true); setError(''); setPreview('');
    try { const value = await apiFetch('/email-management/templates/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(active) }).then(readResponse<{ subject: string; text: string }>); setPreview(`${value.subject}\n\n${value.text}`); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to preview this template.'); }
    finally { setBusy(false); }
  };

  if (loading) return <section aria-busy="true" className="rounded-xl border border-border bg-card p-6"><div className="h-5 w-40 animate-pulse rounded bg-muted"/><div className="mt-5 h-44 animate-pulse rounded bg-muted"/></section>;
  return <section className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3"><div><h2 className="text-lg font-semibold">Email Templates</h2><p className="mt-1 text-sm text-muted-foreground">Edit templates used by supported organization email notifications.</p></div><button type="button" onClick={() => void load()} className="rounded-md border border-border px-3 py-2 text-sm font-medium">Refresh</button></div>
    {error && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {!active ? <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{templates.map((item) => <article key={item.templateKey} className="flex min-h-20 items-center justify-between gap-3 rounded-lg border border-border p-4 shadow-sm"><div className="min-w-0"><h3 className="font-semibold">{item.name}</h3><p className="mt-1 text-xs text-muted-foreground">{item.customized ? 'Organization version' : 'Default template'} · {item.enabled ? 'Enabled' : 'Disabled'}</p></div><button type="button" onClick={() => { setActive(item); setPreview(''); setError(''); setNotice(''); }} className="shrink-0 rounded-md border border-border px-3 py-1.5 text-xs font-semibold">Edit</button></article>)}</div> : <form onSubmit={(event) => void save(event)} className="mt-5 space-y-4">
      <div className="flex items-center justify-between gap-3"><div><h3 className="font-semibold">{active.name}</h3><p className="text-xs text-muted-foreground">Use only the listed variables. They are escaped before HTML rendering.</p></div><button type="button" onClick={() => { setActive(null); setPreview(''); }} className="rounded-md border border-border px-3 py-1.5 text-sm">Back to templates</button></div>
      <label className="block text-sm font-medium">Subject<input required maxLength={255} value={active.subject} onChange={(event) => setActive({ ...active, subject: event.target.value })} className="mt-1.5 h-10 w-full rounded-md border border-border bg-background px-3"/></label>
      <label className="block text-sm font-medium">Message<textarea required maxLength={12000} rows={10} value={active.body} onChange={(event) => setActive({ ...active, body: event.target.value })} className="mt-1.5 w-full rounded-md border border-border bg-background p-3 font-mono text-sm"/></label>
      <div className="rounded-lg bg-muted/60 p-3"><p className="text-xs font-semibold">Available variables</p><div className="mt-2 flex flex-wrap gap-2">{active.variables.map((variable) => <code key={variable} className="rounded bg-background px-2 py-1 text-xs">{'{{'}{variable}{'}}'}</code>)}</div></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active.enabled} onChange={(event) => setActive({ ...active, enabled: event.target.checked })} className="h-4 w-4 accent-orange-600"/>Enable this notification template</label>
      {preview && <div className="rounded-lg border border-border bg-background p-4"><h4 className="text-sm font-semibold">Preview</h4><pre className="mt-2 whitespace-pre-wrap break-words text-sm">{preview}</pre></div>}
      <div className="flex justify-end gap-3 border-t border-border pt-4"><button type="button" disabled={busy} onClick={() => void previewTemplate()} className="rounded-md border border-border px-4 py-2 text-sm font-medium disabled:opacity-50">Preview</button><button type="submit" disabled={busy} className="rounded-md bg-orange-600 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button></div>
    </form>}
  </section>;
}
