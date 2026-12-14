'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch } from '@/lib/http';

type AiSettings = { configured: boolean; mode: 'BYOK' | 'PEOPLE_PILOT_TOKENS' | null; provider: 'gemini' | 'openai-compatible'; endpoint: string | null; model: string | null; apiKeyConfigured: boolean; tokenBalance: number };
async function responseJson<T>(response: Response): Promise<T> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body === 'object' && body && 'message' in body ? String((body as { message: unknown }).message) : 'AI settings request failed.');
  return body as T;
}

export function AISettingsPanel() {
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [provider, setProvider] = useState<'gemini' | 'openai-compatible'>('gemini');
  const [endpoint, setEndpoint] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    void apiFetch('/ai/settings').then(responseJson<AiSettings>).then((value) => {
      if (!active) return;
      setSettings(value); setProvider(value.provider); setEndpoint(value.endpoint ?? ''); setModel(value.model ?? '');
    }).catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to load AI settings.'); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const call = async (path: string, method: string, body: Record<string, unknown>) => apiFetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(responseJson<AiSettings & { success?: boolean; model?: string; latencyMs?: number; models?: string[] }>);
  const payload = () => ({ provider, ...(provider === 'openai-compatible' ? { endpoint: endpoint.trim() } : {}), ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}), model: model.trim() });

  const run = async (action: 'test' | 'models' | 'save', event?: FormEvent) => {
    event?.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      if (action === 'test') {
        const result = await call('/ai/settings/test', 'POST', payload());
        setNotice(`Connected to ${result.model ?? model} (${result.latencyMs ?? 0} ms).`);
      } else if (action === 'models') {
        const result = await call('/ai/settings/models', 'POST', { provider, ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) });
        setModels(result.models ?? []); setNotice(`Loaded ${result.models?.length ?? 0} available models.`);
      } else {
        const result = await call('/ai/settings', 'PATCH', payload());
        setSettings(result); setApiKey(''); setNotice('AI configuration saved. The credential is encrypted and cannot be viewed again.');
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'AI settings request failed.'); }
    finally { setBusy(false); }
  };

  if (loading) return <section aria-busy="true" className="rounded-xl border border-border bg-card p-6"><div className="h-5 w-40 animate-pulse rounded bg-muted"/><div className="mt-5 h-40 animate-pulse rounded bg-muted"/></section>;
  return <section className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
    <div className="border-b border-border pb-3"><h2 className="text-lg font-semibold">AI Settings</h2><p className="mt-1 text-sm text-muted-foreground">Configure the organization’s supported AI provider. API credentials stay encrypted on the server.</p></div>
    {error && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <form onSubmit={(event) => void run('save', event)} className="mt-5 space-y-4">
      <label className="grid gap-1.5 text-sm font-medium sm:grid-cols-[170px_minmax(0,1fr)] sm:items-center"><span>Provider</span><select className="h-10 rounded-md border border-border bg-background px-3" value={provider} onChange={(event) => { setProvider(event.target.value as 'gemini' | 'openai-compatible'); setApiKey(''); }}><option value="gemini">Google Gemini</option><option value="openai-compatible">OpenAI-compatible API</option></select></label>
      {provider === 'openai-compatible' && <label className="grid gap-1.5 text-sm font-medium sm:grid-cols-[170px_minmax(0,1fr)] sm:items-center"><span>API Endpoint</span><input required type="url" maxLength={500} className="h-10 rounded-md border border-border bg-background px-3" placeholder="https://api.example.com/v1" value={endpoint} onChange={(event) => setEndpoint(event.target.value)}/></label>}
      <label className="grid gap-1.5 text-sm font-medium sm:grid-cols-[170px_minmax(0,1fr)] sm:items-center"><span>Model</span><div className="flex gap-2"><input required maxLength={160} className="h-10 min-w-0 flex-1 rounded-md border border-border bg-background px-3" value={model} onChange={(event) => setModel(event.target.value)}/>{provider === 'gemini' && <button type="button" disabled={busy} onClick={() => void run('models')} className="rounded-md border border-border px-3 text-xs font-semibold disabled:opacity-50">Load models</button>}</div></label>
      {models.length > 0 && <label className="grid gap-1.5 text-sm font-medium sm:grid-cols-[170px_minmax(0,1fr)] sm:items-center"><span>Available models</span><select className="h-10 rounded-md border border-border bg-background px-3" value={model} onChange={(event) => setModel(event.target.value)}>{models.map((item) => <option key={item}>{item}</option>)}</select></label>}
      <label className="grid gap-1.5 text-sm font-medium sm:grid-cols-[170px_minmax(0,1fr)] sm:items-center"><span>API Key</span><input type="password" autoComplete="new-password" minLength={16} maxLength={500} required={!settings?.apiKeyConfigured} placeholder={settings?.apiKeyConfigured ? 'Configured; leave blank to keep current key' : 'Enter provider API key'} className="h-10 rounded-md border border-border bg-background px-3" value={apiKey} onChange={(event) => setApiKey(event.target.value)}/></label>
      <p className="text-xs text-muted-foreground">Configuration status: {settings?.configured ? 'configured' : 'not configured'}{settings?.mode ? ` · ${settings.mode}` : ''}. Provider connection must pass verification before the settings are saved.</p>
      <div className="flex flex-wrap justify-end gap-3 border-t border-border pt-4"><button type="button" disabled={busy} onClick={() => void run('test')} className="rounded-lg border border-border px-4 py-2 text-sm font-medium disabled:opacity-50">Test connection</button><button type="submit" disabled={busy} className="rounded-lg bg-orange-600 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Working…' : 'Save'}</button></div>
    </form>
  </section>;
}
