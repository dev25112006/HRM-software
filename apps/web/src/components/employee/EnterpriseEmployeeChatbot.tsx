'use client';

import { formatCurrency } from '@/lib/currency';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { Check, ChevronLeft, Clipboard, CreditCard, Key, Loader2, Minus, Plus, RefreshCw, Send, Settings2, Trash2, X, Eye, EyeOff } from 'lucide-react';
import { apiFetch } from '@/lib/http';
import { useAuth } from '@/lib/use-auth';

type ChatMessage = { id: number; role: 'assistant' | 'user'; content: string; timestamp: string; source?: string };
type PendingAction = { type: string; summary: Record<string, string>; confirmationToken: string; question: string };
type AiProvider = 'gemini' | 'openai-compatible';
type AiUsage = { provider: string; model: string; inputTokens: number; outputTokens: number; totalTokens: number; estimatedCost: string | null; currency: string | null; requestCount: number; estimatedRequests: number };
type AiSettings = { configured: boolean; mode: 'BYOK' | 'PEOPLE_PILOT_TOKENS' | null; provider: AiProvider; endpoint: string | null; model: string | null; apiKeyConfigured: boolean; tokenBalance: number; usage: AiUsage[] };
type TokenPackage = { key: string; name: string; tokens: number; amountMinor: number; currency: string };
type TokenTransaction = { kind: string; amount: number; balanceAfter: number; provider: string | null; model: string | null; totalTokens: number; createdAt: string };

async function readError(response: Response, fallback: string) {
  try {
    const body = await response.json() as { code?: unknown; message?: unknown };
    const code = typeof body.code === 'string' ? body.code : '';
    const message = Array.isArray(body.message) ? body.message.join(', ') : typeof body.message === 'string' ? body.message : '';
    const messages: Record<string, string> = {
      AI_PROVIDER_INVALID_CREDENTIALS: 'Eli could not authenticate with that API key. Check the key and try again.',
      AI_PROVIDER_UNSUPPORTED_MODEL: 'That model is unavailable for this API key. Choose a model shown in the list.',
      AI_PROVIDER_RATE_LIMITED: 'The provider is rate limiting requests. Wait a moment and retry.',
      AI_PROVIDER_UNAVAILABLE: 'The AI provider is temporarily overloaded or unavailable. Try again shortly.',
      AI_PROVIDER_TIMEOUT: 'The AI provider timed out. Try again shortly.',
      AI_PROVIDER_INVALID_RESPONSE: 'The AI provider returned an unexpected response. Try again or contact an administrator.',
      AI_PROVIDER_MODEL_INVALID: 'Enter or select a valid provider model.',
      AI_CONFIGURATION_REQUIRED: 'An HR manager or organization administrator must finish Eli setup first.',
      AI_PROVIDER_API_KEY_REQUIRED: 'Enter an API key for the selected provider before saving.',
      AI_CREDENTIAL_ENCRYPTION_NOT_CONFIGURED: 'Secure AI key storage is not configured. Ask an administrator to configure the API server.',
      AI_PROVIDER_CONFIGURATION_INVALID: 'The provider settings were rejected. Check the API endpoint and model.',
      AI_TOKENS_INSUFFICIENT: 'The organization has insufficient Eli tokens. Ask an administrator to add tokens.',
      AI_TOKEN_PAYMENT_NOT_CONFIGURED: 'Token checkout is not available yet. Contact your People Pilot administrator.',
      AI_TOKEN_PACKAGES_NOT_CONFIGURED: 'Token packages have not been configured for this account yet.',
    };
    if (messages[code]) return messages[code]!;
    if (response.status === 403) return message || 'Your account is not authorized to manage Eli settings.';
    if (response.status === 429) return message || 'Eli is receiving too many requests. Wait briefly and retry.';
    if (response.status === 402) return message || messages.AI_TOKENS_INSUFFICIENT!;
    return message || fallback;
  } catch { return fallback; }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, init);
  if (!response.ok) throw new Error(await readError(response, 'Eli could not complete that request. Please try again.'));
  return response.json() as Promise<T>;
}

function EliMark({ size = 'md' }: { size?: 'xs' | 'sm' | 'md' | 'lg' }) {
  const dimensions = size === 'lg' ? 'h-16 w-16' : size === 'sm' ? 'h-9 w-9' : size === 'xs' ? 'h-6 w-6' : 'h-11 w-11';
  return <span aria-hidden="true" className={`${dimensions} relative block shrink-0 overflow-hidden`}><Image src="/chatbot/eli-support-assistant.png" alt="" width={300} height={300} className="h-full w-full object-contain" /></span>;
}

export function EnterpriseEmployeeChatbot() {
  const { user } = useAuth();
  const isAiAdmin = user?.role === 'org_admin' || user?.role === 'hr_manager';
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [view, setView] = useState<'chat' | 'setup' | 'byok' | 'tokens'>('chat');
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lastQuestion, setLastQuestion] = useState('');
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [provider, setProvider] = useState<AiProvider>('gemini');
  const [endpoint, setEndpoint] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [settingsMessage, setSettingsMessage] = useState('');
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [tokenPackages, setTokenPackages] = useState<TokenPackage[]>([]);
  const [tokenTransactions, setTokenTransactions] = useState<TokenTransaction[]>([]);
  const [tokenUsage, setTokenUsage] = useState<AiUsage[]>([]);
  const [tokenBalance, setTokenBalance] = useState(0);
  const [tokenUnavailable, setTokenUnavailable] = useState('');
  const [copiedMessage, setCopiedMessage] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const refreshSettings = async () => {
    if (!isAiAdmin) return;
    setSettingsLoading(true);
    try {
      const data = await requestJson<AiSettings>('/ai/settings');
      setSettings(data);
      setProvider(data.provider ?? 'gemini');
      setEndpoint(data.endpoint ?? '');
      if (data.model) setModel(data.model);
      if (!data.configured) setView('setup');
      else if (view === 'setup' || view === 'byok') setView('chat');
    } catch (cause) { setSettingsMessage(cause instanceof Error ? cause.message : 'Unable to load Eli settings.'); }
    finally { setSettingsLoading(false); }
  };

  const refreshTokens = async () => {
    try {
      const [overview, catalog] = await Promise.all([
        requestJson<{ balance: number; transactions: TokenTransaction[]; usage: AiUsage[] }>('/ai/tokens'),
        requestJson<{ available: boolean; reason: string | null; packages: TokenPackage[] }>('/ai/tokens/packages'),
      ]);
      setTokenBalance(overview.balance);
      setSettings((current) => current ? { ...current, tokenBalance: overview.balance } : current);
      setTokenTransactions(overview.transactions);
      setTokenUsage(overview.usage);
      setTokenPackages(catalog.packages);
      setTokenUnavailable(catalog.available ? '' : catalog.reason ?? 'AI_TOKEN_PAYMENT_NOT_CONFIGURED');
    } catch (cause) { setTokenUnavailable(cause instanceof Error ? cause.message : 'Unable to load token information.'); }
  };

  useEffect(() => {
    if (!open || !isAiAdmin) return;
    void refreshSettings();
    void refreshTokens();
    // Intentionally load only when the organization admin opens Eli.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isAiAdmin]);

  const submit = async (question: string, confirmed = false, confirmationToken?: string) => {
    if (!question || loading) return;
    setInput(''); setError(''); setLoading(true); setLastQuestion(question);
    if (!confirmed) setMessages((current) => [...current, { id: Date.now(), role: 'user', content: question, timestamp: new Date().toISOString() }]);
    try {
      const dashboard = typeof window !== 'undefined' ? window.location.pathname : undefined;
      const date = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const body = await requestJson<{ answer?: string; retrievedAt?: string; source?: string; action?: PendingAction }>('/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, confirmed, confirmationToken, dashboard, date }) });
      if (typeof body.answer !== 'string' || !body.answer.trim()) throw new Error('Eli returned an empty response. Please try again.');
      setMessages((current) => [...current, { id: Date.now() + 1, role: 'assistant', content: body.answer!, timestamp: body.retrievedAt ?? new Date().toISOString(), source: body.source }]);
      setPendingAction(body.action ? { ...body.action, question } : null);
      if (isAiAdmin && settings?.mode === 'PEOPLE_PILOT_TOKENS') void refreshTokens();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Eli is temporarily unavailable.'); }
    finally { setLoading(false); }
  };

  const send = async (event: React.FormEvent<HTMLFormElement>) => { event.preventDefault(); await submit(input.trim()); };
  const suggestions = user?.role === 'employee'
    ? ['My attendance today', 'My remaining leaves', 'Latest payslip', 'My training', 'My open tickets', 'My assigned assets']
    : ['Employee headcount', 'Attendance summary', 'Pending leave requests', 'Recruitment summary', 'Payroll status', 'HR policies'];

  const testConnection = async () => {
    setSettingsBusy(true); setSettingsMessage('Testing connection…');
    try {
      const result = await requestJson<{ success: boolean; connected: boolean; model: string; latencyMs: number }>('/ai/settings/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider, ...(provider === 'openai-compatible' ? { endpoint } : {}), ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}), model }) });
      setSettingsMessage(`Connected successfully to ${result.model} (${result.latencyMs} ms).`);
    } catch (cause) { setSettingsMessage(cause instanceof Error ? cause.message : 'Connection test failed.'); }
    finally { setSettingsBusy(false); }
  };

  const loadAvailableModels = async () => {
    setSettingsBusy(true); setSettingsMessage('Loading available models...');
    try {
      const list = await requestJson<{ models: string[] }>('/ai/settings/models', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider, ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) }) });
      setModels(list.models);
      setSettingsMessage(list.models.length ? `${list.models.length} available models loaded.` : 'No models are available for this API key.');
    } catch (cause) { setSettingsMessage(cause instanceof Error ? cause.message : 'Unable to load available models.'); }
    finally { setSettingsBusy(false); }
  };

  const saveConfiguration = async () => {
    setSettingsBusy(true); setSettingsMessage('Saving encrypted configuration…');
    try {
      await requestJson('/ai/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider, ...(provider === 'openai-compatible' ? { endpoint } : {}), ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}), model }) });
      setApiKey(''); setSettingsMessage('Configuration saved. Your API key is encrypted and will not be shown again.');
      await refreshSettings();
      setView('chat');
    } catch (cause) { setSettingsMessage(cause instanceof Error ? cause.message : 'Unable to save configuration.'); }
    finally { setSettingsBusy(false); }
  };

  const chooseTokenMode = async () => {
    setSettingsBusy(true); setSettingsMessage('Checking token service…');
    try {
      await requestJson('/ai/settings/mode', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'PEOPLE_PILOT_TOKENS' }) });
      await refreshSettings(); await refreshTokens(); setView('chat'); setSettingsMessage('Eli is ready to use People Pilot AI tokens.');
    } catch (cause) { setSettingsMessage(cause instanceof Error ? cause.message : 'People Pilot tokens are not available yet.'); }
    finally { setSettingsBusy(false); }
  };

  const removeConfiguration = async () => {
    setSettingsBusy(true);
    try { await requestJson('/ai/settings', { method: 'DELETE' }); setSettings(null); setView('setup'); setSettingsMessage('Saved AI configuration removed.'); }
    catch (cause) { setSettingsMessage(cause instanceof Error ? cause.message : 'Unable to remove configuration.'); }
    finally { setSettingsBusy(false); }
  };

  const buyTokens = async (item: TokenPackage) => {
    setSettingsBusy(true);
    try {
      await requestJson('/ai/settings/mode', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'PEOPLE_PILOT_TOKENS' }) });
      setSettings((current) => current ? { ...current, configured: true, mode: 'PEOPLE_PILOT_TOKENS' } : current);
      const result = await requestJson<{ checkoutUrl: string; fields: Record<string, string> }>('/ai/tokens/purchase', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ packageKey: item.key, idempotencyKey: crypto.randomUUID() }) });
      const form = document.createElement('form'); form.method = 'POST'; form.action = result.checkoutUrl;
      for (const [name, value] of Object.entries(result.fields)) { const field = document.createElement('input'); field.type = 'hidden'; field.name = name; field.value = value; form.appendChild(field); }
      document.body.appendChild(form); form.submit();
    } catch (cause) { setSettingsMessage(cause instanceof Error ? cause.message : 'Unable to start token checkout.'); setSettingsBusy(false); }
  };

  const copyMessage = async (message: ChatMessage) => {
    try { await navigator.clipboard.writeText(message.content); setCopiedMessage(message.id); window.setTimeout(() => setCopiedMessage(null), 1800); }
    catch { setError('Could not copy this response. Check browser clipboard permission.'); }
  };

  const welcomeMessage = "Hello! I'm Eli, the PeoplePilot AI Assistant, powered by MYR. How can I help you today?";
  const clearConversation = () => { setMessages([{ id: 0, role: 'assistant', content: welcomeMessage, timestamp: new Date().toISOString() }]); setPendingAction(null); setError(''); setLastQuestion(''); };
  const closeEli = () => { setClosing(true); window.setTimeout(() => { setOpen(false); setClosing(false); }, 160); };
  const money = (minor: number, currency: string) => formatCurrency(minor / 100, currency);

  return <div className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-3 z-50 sm:bottom-6 sm:right-6">
    {!open ? <button type="button" aria-label="Open Eli chat" onClick={() => { setOpen(true); setMinimized(false); if (!messages.length) setMessages([{ id: 0, role: 'assistant', content: welcomeMessage, timestamp: new Date().toISOString() }]); }} className="eli-launcher group relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-full bg-white shadow-[0_14px_34px_rgba(16,27,51,.34)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_18px_42px_rgba(16,27,51,.42)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-orange-300 sm:h-[72px] sm:w-[72px]"><Image src="/chatbot/eli-support-assistant.png" alt="" width={300} height={300} priority className="h-full w-full object-contain"/><span className="sr-only">Open Eli</span></button> :
      <section aria-label="Eli chat" className={`${closing ? 'eli-panel-out' : 'eli-panel'} flex max-w-[calc(100vw_-_1.5rem)] flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-[0_24px_80px_rgba(18,24,48,.28)] transition-[height,width] duration-200 ${minimized ? 'h-auto w-[min(280px,calc(100vw_-_1.5rem))] sm:w-[280px]' : 'h-[min(660px,calc(100dvh_-_2rem))] w-[min(460px,calc(100vw_-_1.5rem))] sm:w-[460px]'}`}>
        <header className="relative flex items-center gap-2 overflow-hidden bg-[#101b33] px-3 py-3 text-white">
          <div className="pointer-events-none absolute -right-8 -top-12 h-36 w-36 rounded-full bg-orange-300/20 blur-3xl"/>
          <EliMark size="sm"/><div className="relative min-w-0 flex-1"><h2 className="text-sm font-semibold tracking-tight">ELI</h2><p className="text-[10px] italic leading-tight text-white/75">Powered by MYR</p></div>
          {isAiAdmin && <button type="button" title="AI configuration and usage" aria-label="AI configuration and usage" onClick={() => { setView(settings?.configured ? 'byok' : 'setup'); setSettingsMessage(''); }} className="relative rounded-lg p-1.5 text-white/80 transition hover:bg-white/15 hover:text-white"><Settings2 className="h-4 w-4"/></button>}
          <button type="button" title="Clear conversation" aria-label="Clear conversation" onClick={clearConversation} className="relative rounded-lg p-1.5 text-white/80 transition hover:bg-white/15 hover:text-white"><Trash2 className="h-4 w-4"/></button>
          <button type="button" onClick={() => setMinimized((value) => !value)} aria-label={minimized ? 'Expand Eli' : 'Minimize Eli'} className="relative rounded-lg p-1.5 text-white/80 transition hover:bg-white/15 hover:text-white">{minimized ? <Plus className="h-4 w-4"/> : <Minus className="h-4 w-4"/>}</button>
          <button type="button" onClick={closeEli} aria-label="Close Eli" className="relative rounded-lg p-1.5 text-white/80 transition hover:bg-white/15 hover:text-white"><X className="h-4 w-4"/></button>
        </header>

        {!minimized && <>
          {isAiAdmin && view !== 'chat' ? <section className="eli-view flex min-h-0 flex-1 flex-col overflow-y-auto bg-muted/20 p-4">
            {view !== 'setup' && <button type="button" onClick={() => { setView(settings?.configured ? 'chat' : 'setup'); setSettingsMessage(''); }} className="mb-3 inline-flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"><ChevronLeft className="h-4 w-4"/>Back</button>}
            {view === 'setup' && <>
              <div className="text-center"><EliMark size="lg"/><h3 className="mt-3 text-lg font-semibold">How would you like to use Eli?</h3><p className="mt-1 text-xs leading-5 text-muted-foreground">PeoplePilot AI Assistant, powered by MYR. Choose how your organization wants to power Eli.</p></div>
              <button type="button" onClick={() => { setView('byok'); setSettingsMessage(''); }} className="mt-5 rounded-2xl border border-border bg-card p-4 text-left transition hover:border-orange-300 hover:shadow-md"><span className="flex items-center gap-2 text-sm font-semibold"><Key className="h-4 w-4 text-orange-600"/>Use Your Own API Key</span><span className="mt-2 block text-xs leading-5 text-muted-foreground">Connect your own AI provider API key. Your organization will use its configured provider for AI responses.</span><span className="mt-3 inline-flex rounded-lg bg-orange-700 px-3 py-2 text-xs font-semibold text-white">Connect API Key</span></button>
              <button type="button" onClick={() => { setView('tokens'); setSettingsMessage(''); void refreshTokens(); }} className="mt-3 rounded-2xl border border-border bg-card p-4 text-left transition hover:border-orange-300 hover:shadow-md"><span className="flex items-center gap-2 text-sm font-semibold"><CreditCard className="h-4 w-4 text-orange-600"/>Use People Pilot AI Tokens</span><span className="mt-2 block text-xs leading-5 text-muted-foreground">Purchase AI tokens from People Pilot and use Eli without managing your own provider credentials.</span><span className="mt-3 inline-flex rounded-lg bg-orange-700 px-3 py-2 text-xs font-semibold text-white">Buy AI Tokens</span></button>
            </>}

            {view === 'byok' && <>
              <div><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-orange-700">Organization setup</p><h3 className="mt-1 text-lg font-semibold">Connect an AI provider</h3><p className="mt-1 text-xs leading-5 text-muted-foreground">Credentials are encrypted by the API and never sent back to the browser after saving.</p></div>
              {settings?.apiKeyConfigured && <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">A provider key is saved. Enter a new key below only to replace it.</p>}
              <label className="mt-4 grid gap-1.5 text-xs font-medium">Provider<select value={provider} onChange={(event) => { setProvider(event.target.value as AiProvider); setModels([]); }} className="rounded-xl border border-border bg-background px-3 py-2.5 text-sm"><option value="gemini">Google Gemini</option><option value="openai-compatible">OpenAI-compatible provider</option></select></label>
              {provider === 'openai-compatible' && <label className="mt-3 grid gap-1.5 text-xs font-medium">API endpoint<input type="url" value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="https://provider.example/v1" className="rounded-xl border border-border bg-background px-3 py-2.5 text-sm"/></label>}
              <label className="mt-3 grid gap-1.5 text-xs font-medium">API key<div className="flex rounded-xl border border-border bg-background focus-within:ring-2 focus-within:ring-orange-500"><input type={showKey ? 'text' : 'password'} autoComplete="new-password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={settings?.apiKeyConfigured ? 'Enter a replacement key' : 'Paste your provider API key'} className="min-w-0 flex-1 rounded-xl bg-transparent px-3 py-2.5 text-sm outline-none"/><button type="button" aria-label={showKey ? 'Hide API key' : 'Show API key'} onClick={() => setShowKey((value) => !value)} className="px-3 text-muted-foreground">{showKey ? <EyeOff className="h-4 w-4"/> : <Eye className="h-4 w-4"/>}</button></div></label>
              <label className="mt-3 grid gap-1.5 text-xs font-medium">Model<select value={model} onChange={(event) => setModel(event.target.value)} className="rounded-xl border border-border bg-background px-3 py-2.5 text-sm">{provider === 'gemini' ? (models.length ? <><option value="">Select an available model</option>{models.map((name) => <option key={name} value={name}>{name}</option>)}</> : <option value="">Load available models first</option>) : <option value={model}>{model || 'Enter model name below'}</option>}</select></label>
              {provider === 'openai-compatible' && <input aria-label="OpenAI-compatible model" value={model} onChange={(event) => setModel(event.target.value)} placeholder="Model name" className="mt-2 rounded-xl border border-border bg-background px-3 py-2.5 text-sm"/>}
              {provider === 'gemini' && (apiKey || settings?.apiKeyConfigured) && <button type="button" disabled={settingsBusy} onClick={() => void loadAvailableModels()} className="mt-3 w-fit rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold hover:bg-muted disabled:opacity-50">Load available models</button>}
                            <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" disabled={settingsBusy || (!apiKey && !settings?.apiKeyConfigured) || !model || (provider === 'openai-compatible' && !endpoint)} onClick={() => void testConnection()} className="rounded-xl border border-border bg-card px-3 py-2.5 text-xs font-semibold hover:bg-muted disabled:opacity-50">{settingsBusy ? 'Working...' : 'Test connection'}</button>
                <button type="button" disabled={settingsBusy || (!apiKey && (!settings?.apiKeyConfigured || settings.provider !== provider)) || !model || (provider === 'openai-compatible' && !endpoint)} onClick={() => void saveConfiguration()} className="rounded-xl bg-orange-700 px-3 py-2.5 text-xs font-semibold text-white hover:bg-orange-800 disabled:opacity-50">Save configuration</button>
                {settings?.apiKeyConfigured && <button type="button" disabled={settingsBusy} onClick={() => void removeConfiguration()} className="rounded-xl border border-red-200 px-3 py-2.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">Clear key</button>}
              </div>
            </>}

            {view === 'byok' && <button type="button" onClick={() => { setView('tokens'); setSettingsMessage(''); void refreshTokens(); }} className="mt-4 w-fit text-xs font-semibold text-orange-700 underline dark:text-orange-300">Use or manage People Pilot AI Tokens</button>}

            {view === 'tokens' && <>
              <div className="flex items-start gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-200"><CreditCard className="h-5 w-5"/></span><div><h3 className="text-lg font-semibold">People Pilot AI Tokens</h3><p className="text-xs text-muted-foreground">Balance: <strong className="text-foreground">{tokenBalance.toLocaleString()}</strong> tokens</p></div></div>
              {tokenUnavailable && <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">{tokenUnavailable.includes('PACKAGES') ? 'Token packages have not been configured yet. Pricing will appear when People Pilot publishes packages.' : 'Token checkout is not configured for this workspace yet.'}</p>}
              {tokenBalance > 0 && <button type="button" disabled={settingsBusy} onClick={() => void chooseTokenMode()} className="mt-3 w-fit rounded-xl bg-orange-700 px-3 py-2.5 text-xs font-semibold text-white disabled:opacity-50">Use People Pilot AI Tokens</button>}
              {tokenPackages.length > 0 && <div className="mt-4 space-y-2">{tokenPackages.map((item) => <article key={item.key} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3"><div><p className="text-sm font-semibold">{item.name}</p><p className="text-xs text-muted-foreground">{item.tokens.toLocaleString()} tokens</p></div><button type="button" disabled={settingsBusy} onClick={() => void buyTokens(item)} className="rounded-lg bg-orange-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{money(item.amountMinor, item.currency)}</button></article>)}</div>}
              <div className="mt-5"><h4 className="text-xs font-semibold">Recent token activity</h4>{tokenTransactions.length ? <div className="mt-2 space-y-2">{tokenTransactions.slice(0, 8).map((row, index) => <div key={`${row.createdAt}-${index}`} className="flex justify-between gap-2 rounded-lg bg-background px-3 py-2 text-[11px]"><span>{row.kind === 'PURCHASE' ? 'Purchased' : row.kind === 'USAGE' ? 'Eli usage' : row.kind}</span><span className={row.amount > 0 ? 'text-emerald-700' : 'text-muted-foreground'}>{row.amount > 0 ? '+' : ''}{row.amount.toLocaleString()} · {new Date(row.createdAt).toLocaleDateString()}</span></div>)}</div> : <p className="mt-2 text-xs text-muted-foreground">No token transactions have been recorded.</p>}</div>
              <div className="mt-4 rounded-xl border border-border bg-card p-3"><h4 className="text-xs font-semibold">Usage and estimated cost</h4>{tokenUsage.length ? <div className="mt-2 space-y-2">{tokenUsage.map((row) => <div key={`${row.provider}-${row.model}-${row.currency ?? 'none'}`} className="text-[11px]"><p className="font-medium">{row.provider} · {row.model}</p><p className="mt-0.5 text-muted-foreground">{row.totalTokens.toLocaleString()} tokens in {row.requestCount.toLocaleString()} requests{row.estimatedRequests ? ` · ${row.estimatedRequests} token count(s) estimated` : ''}</p><p className="text-muted-foreground">{row.estimatedCost === null ? 'Provider pricing is not configured' : `Estimated cost ${row.currency ?? ''} ${row.estimatedCost}`}</p></div>)}</div> : <p className="mt-1 text-xs text-muted-foreground">No AI usage has been recorded for this organization.</p>}</div>
            </>}
            {settingsMessage && <p role="status" className="mt-3 rounded-lg bg-background p-2.5 text-xs text-muted-foreground">{settingsMessage}</p>}
          </section> : <>
            {settingsLoading && isAiAdmin && !settings ? <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Preparing Eli…</div> : <>
              {isAiAdmin && settings?.mode === 'PEOPLE_PILOT_TOKENS' && <div className="border-b border-border bg-card px-2 py-1 text-right text-[10px] text-orange-800 dark:text-orange-200">{settings.tokenBalance.toLocaleString()} tokens</div>}
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-muted/25 p-3.5" aria-live="polite">
                {messages.map((message) => <div key={message.id} className={`eli-message-in group relative min-w-0 max-w-[90%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-sm shadow-sm [overflow-wrap:anywhere] ${message.role === 'user' ? 'ml-auto rounded-br-md bg-orange-700 text-white' : 'mr-auto rounded-bl-md border border-border bg-card text-foreground'}`}><p>{message.content}</p><div className="mt-1.5 flex items-center gap-2 opacity-60"><time className="text-[10px]" dateTime={message.timestamp}>{new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>{message.source && <span className="text-[10px]">· Live {message.source} data</span>}{message.role === 'assistant' && message.id !== 0 && <button type="button" onClick={() => void copyMessage(message)} aria-label="Copy Eli response" className="ml-auto rounded p-1 hover:bg-muted" title="Copy response">{copiedMessage === message.id ? <Check className="h-3 w-3"/> : <Clipboard className="h-3 w-3"/>}</button>}</div></div>)}
                {pendingAction && <div className="rounded-xl border border-orange-200 bg-orange-50 p-3 text-xs text-orange-950 dark:border-orange-900 dark:bg-orange-950/30 dark:text-orange-100"><p className="font-semibold">Confirmation required</p><p className="mt-1">Submit this {pendingAction.type === 'ticket' ? 'helpdesk ticket' : pendingAction.type === 'leave' ? 'leave application' : 'asset return request'}?</p><p className="mt-1 truncate">{pendingAction.summary.description ?? pendingAction.summary.subject ?? `${pendingAction.summary.startDate} to ${pendingAction.summary.endDate}`}</p><div className="mt-2 flex gap-2"><button type="button" disabled={loading} onClick={() => void submit(pendingAction.question, true, pendingAction.confirmationToken)} className="rounded-lg bg-orange-700 px-3 py-1.5 font-semibold text-white">Confirm and submit</button><button type="button" disabled={loading} onClick={() => setPendingAction(null)} className="rounded-lg border border-orange-300 px-3 py-1.5">Cancel</button></div></div>}
                {loading && <div role="status" className="mr-auto rounded-xl border border-border bg-card px-3 py-2 text-xs text-muted-foreground">ELI is thinking</div>}
                {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200"><p role="alert">{error}</p>{lastQuestion && <button type="button" onClick={() => void submit(lastQuestion)} className="mt-2 inline-flex items-center gap-1.5 font-semibold underline"><RefreshCw className="h-3 w-3"/>Retry message</button>}</div>}
              </div>
              <div className="border-t border-border bg-card px-3 pt-2.5"><div className="flex gap-1.5 overflow-x-auto pb-2">{suggestions.map((suggestion) => <button key={suggestion} type="button" disabled={loading} onClick={() => void submit(suggestion)} className="shrink-0 rounded-full border border-border bg-background px-2.5 py-1.5 text-[10px] transition hover:border-orange-300 hover:bg-orange-50 dark:hover:bg-orange-950/30">{suggestion}</button>)}</div><form onSubmit={send} className="flex items-end gap-2 pb-2"><label className="sr-only" htmlFor="eli-message">Message ELI</label><textarea id="eli-message" rows={1} maxLength={1200} value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} placeholder="Message ELI..." className="max-h-24 min-h-11 flex-1 resize-y rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-orange-500"/><button type="submit" disabled={loading || !input.trim()} aria-label="Send message" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-orange-700 text-white transition hover:bg-orange-800 disabled:cursor-not-allowed disabled:opacity-50"><Send className="h-4 w-4"/></button></form><p className="pb-2 text-center text-[9px] text-muted-foreground">Eli can make mistakes. Verify important HR decisions.</p></div>
            </>}
          </>}
        </>}
      </section>}
    <style jsx global>{`
      .eli-panel { animation: eli-open 220ms cubic-bezier(.2,.8,.2,1) both; transform-origin: bottom right; }
      .eli-panel-out { animation: eli-close 160ms ease-in both; transform-origin: bottom right; }
      .eli-launcher { animation: eli-glow 3s ease-in-out infinite; }
      .eli-view { animation: eli-view-in 180ms ease-out both; }
      .eli-message-in { animation: eli-view-in 180ms ease-out both; }
      .eli-dot { width: 5px; height: 5px; display: block; border-radius: 50%; background: #f97316; animation: eli-dot 1s ease-in-out infinite; }
      .eli-delay-1 { animation-delay: .15s; } .eli-delay-2 { animation-delay: .3s; }
      @keyframes eli-open { from { opacity: 0; transform: translateY(10px) scale(.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
      @keyframes eli-close { from { opacity: 1; transform: translateY(0) scale(1); } to { opacity: 0; transform: translateY(8px) scale(.97); } }
      @keyframes eli-view-in { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }
      @keyframes eli-glow { 0%,100% { box-shadow: 0 14px 34px rgba(81,73,190,.30); } 50% { box-shadow: 0 16px 40px rgba(81,73,190,.48); } }
      @keyframes eli-dot { 0%,80%,100% { opacity: .35; transform: translateY(0); } 40% { opacity: 1; transform: translateY(-3px); } }
      @media (prefers-reduced-motion: reduce) { .eli-panel,.eli-panel-out,.eli-launcher,.eli-view,.eli-message-in,.eli-dot { animation: none !important; } }
    `}</style>
  </div>;
}
