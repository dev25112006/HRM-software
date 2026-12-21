'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { apiFetch } from '@/lib/http';
import { COMMON_CURRENCIES } from '@/lib/currency';
import { useTheme, type AppearanceColor, appearanceColors } from '@/app/theme-provider';

type LanguageSettings = { defaultLanguage: 'en' | 'hi'; availableLanguages: Array<'en' | 'hi'>; languageSwitcher: boolean; timezone: string; dateFormat: string; timeFormat: '12h' | '24h'; financialYearStart: string; startingMonth: string; currencySymbol: string; currencyPosition: 'before' | 'after'; decimalSeparator: '.' | ','; thousandSeparator: ',' | '.' | ' ' };
type ModulePreferences = Record<'employees' | 'clients' | 'projects' | 'contacts' | 'companies' | 'deals' | 'leads' | 'pipeline' | 'activities' | 'sales' | 'accounting' | 'reports', boolean>;
type OrganizationSettings = { languageSettings: LanguageSettings; currency: string; modulePreferences: ModulePreferences };
const defaultLanguage: LanguageSettings = { defaultLanguage: 'en', availableLanguages: ['en'], languageSwitcher: false, timezone: 'UTC', dateFormat: 'DD/MM/YYYY', timeFormat: '24h', financialYearStart: 'APRIL', startingMonth: 'JANUARY', currencySymbol: '$', currencyPosition: 'before', decimalSeparator: '.', thousandSeparator: ',' };
const defaultPreferences: ModulePreferences = { employees: true, clients: true, projects: true, contacts: true, companies: true, deals: true, leads: true, pipeline: true, activities: true, sales: true, accounting: true, reports: true };
const modules: Array<[keyof ModulePreferences, string, string | null]> = [
  ['employees', 'Employees', 'employees'], ['clients', 'Clients', null], ['projects', 'Projects', 'projects'],
  ['contacts', 'Contacts', null], ['companies', 'Companies', null], ['deals', 'Deals', null],
  ['leads', 'Leads', 'recruitment'], ['pipeline', 'Pipeline', 'recruitment'], ['activities', 'Activities', 'engagement'],
  ['sales', 'Sales', null], ['accounting', 'Accounting', 'payroll'], ['reports', 'Reports', 'reports'],
];
const fieldClass = 'h-10 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-orange-500 disabled:cursor-not-allowed disabled:opacity-60';

async function read<T>(response: Response): Promise<T> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body === 'object' && body && 'message' in body ? String((body as { message: unknown }).message) : 'Settings request failed.');
  return body as T;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-2 text-sm font-medium sm:grid-cols-[minmax(130px,0.8fr)_minmax(0,1fr)] sm:items-center"><span>{label}</span><span className="min-w-0">{children}</span></label>;
}

function useOrganizationSettings() {
  const [value, setValue] = useState<OrganizationSettings>({ languageSettings: defaultLanguage, currency: 'USD', modulePreferences: defaultPreferences });
  const [saved, setSaved] = useState(value);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    void apiFetch('/settings/organization').then(read<Partial<OrganizationSettings>>).then((data) => {
      if (!active) return;
      const next = { languageSettings: { ...defaultLanguage, ...data.languageSettings }, currency: data.currency ?? 'USD', modulePreferences: { ...defaultPreferences, ...data.modulePreferences } };
      setValue(next); setSaved(next);
    }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to load organization settings.'); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const save = async (event: FormEvent, payload: object) => {
    event.preventDefault(); setSaving(true); setError(''); setNotice('');
    try {
      const next = await apiFetch('/settings/organization', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }).then(read<Partial<OrganizationSettings>>);
      const updated = { languageSettings: { ...value.languageSettings, ...next.languageSettings }, currency: next.currency ?? value.currency, modulePreferences: { ...value.modulePreferences, ...next.modulePreferences } };
      setValue(updated); setSaved(updated); setNotice('Settings saved successfully.');
      if ('modulePreferences' in payload) window.dispatchEvent(new CustomEvent('organization-module-preferences-updated', { detail: updated.modulePreferences }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to save settings.'); }
    finally { setSaving(false); }
  };
  return { value, setValue, saved, setSaved, loading, saving, error, setError, notice, setNotice, save };
}

export function LocalizationSettingsPanel({ canManage, canManageCurrency }: { canManage: boolean; canManageCurrency: boolean }) {
  const state = useOrganizationSettings();
  const { value, setValue, saved, loading, saving, error, setError, notice, setNotice, save } = state;
  const language = value.languageSettings;
  const update = <K extends keyof LanguageSettings>(key: K, next: LanguageSettings[K]) => setValue((current) => ({ ...current, languageSettings: { ...current.languageSettings, [key]: next } }));
  const saveForm = (event: FormEvent) => void save(event, { languageSettings: value.languageSettings, ...(canManageCurrency ? { currency: value.currency } : {}) });
  const zones = typeof Intl.supportedValuesOf === 'function' ? ['UTC', ...Intl.supportedValuesOf('timeZone')] : ['UTC', 'Asia/Kolkata', 'Europe/London', 'America/New_York'];
  if (loading) return <LoadingPanel title="Localization"/>;
  return <SettingsCard title="Localization" error={error} notice={notice}>
    <form onSubmit={saveForm} className="space-y-5">
      <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
        <div className="space-y-4"><Field label="Language"><div className="space-y-2"><select className={fieldClass} value={language.defaultLanguage} onChange={(e) => update('defaultLanguage', e.target.value as 'en' | 'hi')}><option value="en">English</option><option value="hi" disabled={!language.availableLanguages.includes('hi')}>Hindi</option></select><label className="flex items-center gap-2 text-xs font-normal text-muted-foreground"><input type="checkbox" checked={language.languageSwitcher} disabled={!canManage} onChange={(e) => update('languageSwitcher', e.target.checked)} className="accent-orange-600"/>Language Switcher</label></div></Field>
          <Field label="Date Format"><select className={fieldClass} value={language.dateFormat} onChange={(e) => update('dateFormat', e.target.value)}><option>DD/MM/YYYY</option><option>MM/DD/YYYY</option><option>YYYY-MM-DD</option></select></Field>
          <Field label="Financial Year"><select className={fieldClass} value={language.financialYearStart} onChange={(e) => update('financialYearStart', e.target.value)}>{['JANUARY','APRIL','JULY','OCTOBER'].map((v) => <option key={v} value={v}>{titleCase(v)}</option>)}</select></Field></div>
        <div className="space-y-4"><Field label="Timezone"><select className={fieldClass} value={language.timezone} onChange={(e) => update('timezone', e.target.value)}>{!zones.includes(language.timezone) && <option>{language.timezone}</option>}{zones.map((zone) => <option key={zone}>{zone}</option>)}</select></Field>
          <Field label="Time Format"><select className={fieldClass} value={language.timeFormat} onChange={(e) => update('timeFormat', e.target.value as '12h' | '24h')}><option value="12h">12 hour</option><option value="24h">24 hour</option></select></Field>
          <Field label="Starting Month"><select className={fieldClass} value={language.startingMonth} onChange={(e) => update('startingMonth', e.target.value)}>{monthNames.map((v) => <option key={v} value={v.toUpperCase()}>{v}</option>)}</select></Field></div>
      </div>
      <SectionTitle>Currency Information</SectionTitle>
      <div className="grid gap-x-6 gap-y-4 md:grid-cols-2"><Field label="Currency"><select className={fieldClass} disabled={!canManageCurrency} value={value.currency} onChange={(e) => { setValue((c) => ({ ...c, currency: e.target.value, languageSettings: { ...c.languageSettings, currencySymbol: COMMON_CURRENCIES.find((x) => x.code === e.target.value)?.symbol ?? e.target.value } })); }} >{COMMON_CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}</select></Field>
        <Field label="Currency Symbol"><input className={fieldClass} maxLength={8} value={language.currencySymbol} onChange={(e) => update('currencySymbol', e.target.value)}/></Field>
        <Field label="Currency Position"><select className={fieldClass} value={language.currencyPosition} onChange={(e) => update('currencyPosition', e.target.value as 'before' | 'after')}><option value="before">Before amount</option><option value="after">After amount</option></select></Field>
        <Field label="Decimal Separator"><select className={fieldClass} value={language.decimalSeparator} onChange={(e) => update('decimalSeparator', e.target.value as '.' | ',')}><option value=".">Period (.)</option><option value=",">Comma (,)</option></select></Field>
        <Field label="Thousand Separator"><select className={fieldClass} value={language.thousandSeparator} onChange={(e) => update('thousandSeparator', e.target.value as ',' | '.' | ' ')}><option value=",">Comma (,)</option><option value=".">Period (.)</option><option value=" ">Space</option></select></Field></div>
      <SectionTitle>Country Settings</SectionTitle><Field label="Countries Restriction"><select className={fieldClass} disabled value="platform"><option value="platform">Platform managed</option></select></Field>
      <SectionTitle>File Settings</SectionTitle><div className="grid gap-x-6 gap-y-4 md:grid-cols-2"><Field label="Allowed Files"><select className={fieldClass} disabled value="platform"><option value="platform">Platform managed</option></select></Field><Field label="Max File Size"><input className={fieldClass} disabled value="Managed by server upload limits" aria-label="Maximum file size managed by server"/></Field></div>
      <p className="text-xs text-muted-foreground">Country restrictions and upload types/size are platform-managed. English and Hindi are the only languages with bundled interface resources.</p>
      <FormActions canManage={canManage} saving={saving} onCancel={() => { setValue(saved); setError(''); setNotice(''); }}/>
    </form>
  </SettingsCard>;
}

export function PreferencesSettingsPanel({ canManage }: { canManage: boolean }) {
  const { value, setValue, saved, loading, saving, error, setError, notice, setNotice, save } = useOrganizationSettings();
  if (loading) return <LoadingPanel title="Preferences"/>;
  const saveForm = (event: FormEvent) => void save(event, { modulePreferences: value.modulePreferences });
  const supportedRoutes = new Set(['employees', 'projects', 'leads', 'pipeline', 'activities', 'accounting', 'reports']);
  return <SettingsCard title="Preferences" error={error} notice={notice}><form onSubmit={saveForm} className="space-y-5"><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{modules.map(([key, label]) => {
    const supported = supportedRoutes.has(key);
    return <label key={key} className="flex min-h-12 items-center justify-between gap-4 rounded-md border border-border bg-background px-4 py-3 text-sm"><span>{label}{!supported && <span className="mt-0.5 block text-[11px] font-normal text-muted-foreground">Module not available in this product</span>}</span><input type="checkbox" aria-label={`${label} preference`} checked={value.modulePreferences[key]} disabled={!canManage || !supported} onChange={(e) => setValue((current) => ({ ...current, modulePreferences: { ...current.modulePreferences, [key]: e.target.checked } }))} className="h-4 w-4 accent-orange-600"/></label>;
  })}</div><FormActions canManage={canManage} saving={saving} onCancel={() => { setValue(saved); setError(''); setNotice(''); }}/></form></SettingsCard>;
}

export function AppearanceSettingsPanel() {
  const theme = useTheme();
  const [draft, setDraft] = useState({ mode: theme.mode, accent: theme.accentColor, sidebar: theme.sidebarSize, font: theme.fontFamily });
  const [saved, setSaved] = useState(draft);
  useEffect(() => { const current = { mode: theme.mode, accent: theme.accentColor, sidebar: theme.sidebarSize, font: theme.fontFamily }; setDraft(current); setSaved(current); }, [theme.mode, theme.accentColor, theme.sidebarSize, theme.fontFamily]);
  const apply = () => { theme.setMode(draft.mode); theme.setAccentColor(draft.accent); theme.setSidebarSize(draft.sidebar); theme.setFontFamily(draft.font); setSaved(draft); };
  return <SettingsCard title="Appearance"><div className="space-y-5"><Field label="Select Theme"><div className="grid gap-3 sm:grid-cols-3">{(['light','dark','system'] as const).map((mode) => <button key={mode} type="button" aria-pressed={draft.mode === mode} onClick={() => setDraft((current) => ({ ...current, mode }))} className={`rounded-lg border p-3 text-sm capitalize transition-colors ${draft.mode === mode ? 'border-orange-500 ring-1 ring-orange-500' : 'border-border hover:bg-muted'}`}><span className={`mb-2 flex h-20 gap-1 rounded border p-2 ${mode === 'dark' ? 'bg-slate-900' : 'bg-slate-100'}`}><span className="w-1/4 rounded bg-slate-300"/><span className={`flex-1 rounded ${mode === 'dark' ? 'bg-slate-700' : 'bg-white'}`}/></span>{mode === 'system' ? 'Automatic' : titleCase(mode)}</button>)}</div></Field>
      <Field label="Accent Color"><div className="flex flex-wrap gap-3">{(Object.keys(appearanceColors) as AppearanceColor[]).map((name) => <button key={name} type="button" aria-label={`${name} accent`} aria-pressed={draft.accent === name} onClick={() => setDraft((current) => ({ ...current, accent: name }))} className={`h-9 w-9 rounded-full border-4 border-card ring-1 ring-border ${draft.accent === name ? 'outline outline-2 outline-offset-1 outline-current' : ''}`} style={{ backgroundColor: appearanceColors[name] }}/>)}</div></Field>
      <Field label="Sidebar Size"><select className={fieldClass} value={draft.sidebar} onChange={(e) => setDraft((current) => ({ ...current, sidebar: e.target.value as typeof current.sidebar }))}><option value="compact">Compact</option><option value="standard">Standard</option><option value="wide">Wide</option></select></Field>
      <Field label="Font Family"><select className={fieldClass} value={draft.font} onChange={(e) => setDraft((current) => ({ ...current, font: e.target.value as typeof current.font }))}>{['Inter','Arial','Georgia','Roboto'].map((font) => <option key={font}>{font}</option>)}</select></Field>
      <div className="flex justify-end gap-3 border-t border-border pt-4"><button type="button" onClick={() => setDraft(saved)} className="rounded-md border border-border px-4 py-2 text-sm">Cancel</button><button type="button" onClick={apply} className="rounded-md bg-orange-600 px-5 py-2 text-sm font-semibold text-white">Save</button></div>
    </div></SettingsCard>;
}

export function AuthenticationSettingsPanel() {
  const rows = [
    ['Allow Registration', 'Self-registration is disabled; organization access is invitation-managed.', 'Platform managed'],
    ['Verification Required', 'Verification policy is managed by the authentication service.', 'Platform managed'],
    ['Verification Expired', 'No organization-level verification expiry setting is supported.', 'Unavailable'],
    ['Referral System', 'Referral-based registration is not supported.', 'Unavailable'],
    ['Login Type', 'Email and password login is the supported organization sign-in method.', 'Email'],
    ['Password', 'Passwords remain required by the authentication service.', 'Required'],
    ['OTP System', 'One-time-password login is not configured for this application.', 'Unavailable'],
    ['OTP Type', 'No SMS or email OTP provider is configured for login verification.', 'Unavailable'],
  ];
  return <SettingsCard title="Authentication Settings"><div className="divide-y divide-border">{rows.map(([title, detail, status]) => <div key={title} className="grid gap-2 py-4 sm:grid-cols-[minmax(180px,0.7fr)_minmax(0,1fr)_auto] sm:items-center"><h3 className="text-sm font-semibold">{title}</h3><p className="text-sm text-muted-foreground">{detail}</p><span className="w-fit rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">{status}</span></div>)}</div><p className="mt-3 text-xs text-muted-foreground">Authentication behavior is controlled by platform security configuration. Organization users cannot change registration, verification, password, or OTP enforcement here.</p></SettingsCard>;
}

function SettingsCard({ title, error, notice, children }: { title: string; error?: string; notice?: string; children: ReactNode }) {
  return <section className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6"><header className="border-b border-border pb-3"><h2 className="text-lg font-semibold">{title}</h2></header>{error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}{children}</section>;
}
function SectionTitle({ children }: { children: ReactNode }) { return <h3 className="border-t border-border pt-4 text-sm font-semibold">{children}</h3>; }
function FormActions({ canManage, saving, onCancel }: { canManage: boolean; saving: boolean; onCancel: () => void }) { return <div className="flex justify-end gap-3 border-t border-border pt-4"><button type="button" disabled={saving} onClick={onCancel} className="rounded-md border border-border px-4 py-2 text-sm">Cancel</button><button disabled={!canManage || saving} className="rounded-md bg-orange-600 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>{!canManage && <span className="self-center text-xs text-muted-foreground">Read-only</span>}</div>; }
function LoadingPanel({ title }: { title: string }) { return <section aria-busy="true" className="rounded-xl border border-border bg-card p-6"><h2 className="font-semibold">{title}</h2><div className="mt-5 h-64 animate-pulse rounded bg-muted"/></section>; }
const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
function titleCase(value: string) { return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase(); }
