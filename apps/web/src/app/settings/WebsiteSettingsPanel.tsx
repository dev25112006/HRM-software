'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { apiFetch } from '@/lib/http';
import { getIanaTimeZones } from '@/lib/timezones';

type SeoSettings = { metaTitle: string; metaKeywords: string; metaDescription: string; canonicalUrl: string; ogTitle: string; ogDescription: string; ogImageUrl: string };
type RecordPrefixes = { employee: string; invoice: string; candidate: string; referral: string; client: string; ticket: string; job: string; asset: string };
type LanguageSettings = { defaultLanguage: 'en' | 'hi'; availableLanguages: Array<'en' | 'hi'>; languageSwitcher: boolean; timezone: string; dateFormat: string; timeFormat: '12h' | '24h'; financialYearStart: string; startingMonth: string };
type OrganizationSettings = { seoSettings: SeoSettings; recordPrefixes: RecordPrefixes; languageSettings: LanguageSettings };
type Panel = 'SEO Settings' | 'Prefixes' | 'Language';

const empty: OrganizationSettings = {
  seoSettings: { metaTitle: '', metaKeywords: '', metaDescription: '', canonicalUrl: '', ogTitle: '', ogDescription: '', ogImageUrl: '' },
  recordPrefixes: { employee: 'EMP-', invoice: 'INV-', candidate: 'CAND-', referral: 'REF-', client: 'CLI-', ticket: 'TIC-', job: 'JOB-', asset: 'AST-' },
  languageSettings: { defaultLanguage: 'en', availableLanguages: ['en'], languageSwitcher: false, timezone: 'UTC', dateFormat: 'DD/MM/YYYY', timeFormat: '24h', financialYearStart: 'APRIL', startingMonth: 'JANUARY' },
};

async function readJson<T>(response: Response): Promise<T> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body === 'object' && body && 'message' in body ? String((body as { message: unknown }).message) : 'Settings request failed.');
  return body as T;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid gap-1.5 text-sm font-medium text-foreground sm:grid-cols-[170px_minmax(0,1fr)] sm:items-center"><span>{label}</span>{children}</label>;
}

const inputClass = 'min-h-10 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-orange-500';
const textareaClass = `${inputClass} min-h-24 resize-y`;

export function WebsiteSettingsPanel({ panel, canManage }: { panel: Panel; canManage: boolean }) {
  const [settings, setSettings] = useState<OrganizationSettings>(empty);
  const [saved, setSaved] = useState<OrganizationSettings>(empty);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    void apiFetch('/settings/organization').then((response) => readJson<Partial<OrganizationSettings>>(response)).then((data) => {
      if (!active) return;
      const next = { seoSettings: { ...empty.seoSettings, ...data.seoSettings }, recordPrefixes: { ...empty.recordPrefixes, ...data.recordPrefixes }, languageSettings: { ...empty.languageSettings, ...data.languageSettings } };
      setSettings(next); setSaved(next);
    }).catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to load settings.'); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError(''); setNotice('');
    const field = panel === 'SEO Settings' ? 'seoSettings' : panel === 'Prefixes' ? 'recordPrefixes' : 'languageSettings';
    try {
      const response = await apiFetch('/settings/organization', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [field]: settings[field] }) });
      const data = await readJson<Partial<OrganizationSettings>>(response);
      const next = { seoSettings: { ...settings.seoSettings, ...data.seoSettings }, recordPrefixes: { ...settings.recordPrefixes, ...data.recordPrefixes }, languageSettings: { ...settings.languageSettings, ...data.languageSettings } };
      setSettings(next); setSaved(next); setNotice('Settings saved successfully.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to save settings.'); }
    finally { setSaving(false); }
  };

  const updateSeo = (key: keyof SeoSettings, value: string) => setSettings((current) => ({ ...current, seoSettings: { ...current.seoSettings, [key]: value } }));
  const updatePrefix = (key: keyof RecordPrefixes, value: string) => setSettings((current) => ({ ...current, recordPrefixes: { ...current.recordPrefixes, [key]: value } }));
  const updateLanguage = <K extends keyof LanguageSettings>(key: K, value: LanguageSettings[K]) => setSettings((current) => ({ ...current, languageSettings: { ...current.languageSettings, [key]: value } }));

  if (loading) return <section aria-busy="true" className="rounded-xl border border-border bg-card p-6"><div className="h-5 w-40 animate-pulse rounded bg-muted"/><div className="mt-5 h-56 animate-pulse rounded bg-muted"/></section>;

  return <section className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
    <div className="border-b border-border pb-3"><h2 className="text-lg font-semibold">{panel}</h2>{panel === 'Language' && <p className="mt-1 text-sm text-muted-foreground">Only English and Hindi have translation resources in this application.</p>}</div>
    {error && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">{error}</p>}
    {notice && <p role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">{notice}</p>}
    <form className="mt-5 space-y-5" onSubmit={(event) => void save(event)}>
      {panel === 'SEO Settings' && <div className="space-y-4">
        <Field label="Meta Title"><input className={inputClass} maxLength={120} value={settings.seoSettings.metaTitle} onChange={(event) => updateSeo('metaTitle', event.target.value)}/></Field>
        <Field label="Meta Keywords"><input className={inputClass} maxLength={500} value={settings.seoSettings.metaKeywords} onChange={(event) => updateSeo('metaKeywords', event.target.value)}/></Field>
        <Field label="Meta Description"><textarea className={textareaClass} maxLength={500} value={settings.seoSettings.metaDescription} onChange={(event) => updateSeo('metaDescription', event.target.value)}/></Field>
        <Field label="Canonical URL"><input className={inputClass} type="url" maxLength={500} placeholder="https://example.com/careers" value={settings.seoSettings.canonicalUrl} onChange={(event) => updateSeo('canonicalUrl', event.target.value)}/></Field>
        <Field label="OG Title"><input className={inputClass} maxLength={120} value={settings.seoSettings.ogTitle} onChange={(event) => updateSeo('ogTitle', event.target.value)}/></Field>
        <Field label="OG Description"><textarea className={textareaClass} maxLength={500} value={settings.seoSettings.ogDescription} onChange={(event) => updateSeo('ogDescription', event.target.value)}/></Field>
        <Field label="OG Image URL"><input className={inputClass} type="url" maxLength={500} placeholder="https://example.com/social-image.png" value={settings.seoSettings.ogImageUrl} onChange={(event) => updateSeo('ogImageUrl', event.target.value)}/></Field>
        <p className="text-xs text-muted-foreground">SEO metadata is used on the public careers job pages. Public metadata contains no organization settings or private fields.</p>
      </div>}
      {panel === 'Prefixes' && <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
        {([['employee', 'Employee'], ['client', 'Clients'], ['invoice', 'Invoice'], ['ticket', 'Tickets'], ['candidate', 'Candidate'], ['job', 'Job'], ['referral', 'Referral'], ['asset', 'Assets']] as const).map(([key, label]) => <Field key={key} label={label}><input className={inputClass} maxLength={16} pattern="[A-Za-z0-9-]{1,16}" value={settings.recordPrefixes[key]} onChange={(event) => updatePrefix(key, event.target.value)} /></Field>)}
        <p className="text-xs text-muted-foreground md:col-span-2">The employee prefix applies to newly generated employee IDs. Existing identifiers are preserved.</p>
      </div>}
      {panel === 'Language' && <div className="space-y-5">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Default language"><select className={inputClass} value={settings.languageSettings.defaultLanguage} onChange={(event) => updateLanguage('defaultLanguage', event.target.value as 'en' | 'hi')}><option value="en">English</option><option value="hi" disabled={!settings.languageSettings.availableLanguages.includes('hi')}>Hindi</option></select></Field>
          <Field label="Timezone"><select className={inputClass} value={settings.languageSettings.timezone} onChange={(event) => updateLanguage('timezone', event.target.value)}>{getIanaTimeZones(settings.languageSettings.timezone).map((timezone) => <option key={timezone}>{timezone}</option>)}</select></Field>
          <Field label="Date format"><select className={inputClass} value={settings.languageSettings.dateFormat} onChange={(event) => updateLanguage('dateFormat', event.target.value)}>{['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'].map((format) => <option key={format}>{format}</option>)}</select></Field>
          <Field label="Time format"><select className={inputClass} value={settings.languageSettings.timeFormat} onChange={(event) => updateLanguage('timeFormat', event.target.value as '12h' | '24h')}><option value="12h">12 hour</option><option value="24h">24 hour</option></select></Field>
          <Field label="Financial year starts"><select className={inputClass} value={settings.languageSettings.financialYearStart} onChange={(event) => updateLanguage('financialYearStart', event.target.value)}>{['JANUARY', 'APRIL', 'JULY', 'OCTOBER'].map((month) => <option key={month} value={month}>{month[0] + month.slice(1).toLowerCase()}</option>)}</select></Field>
          <Field label="Starting month"><select className={inputClass} value={settings.languageSettings.startingMonth} onChange={(event) => updateLanguage('startingMonth', event.target.value)}>{['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'].map((month) => <option key={month} value={month}>{month[0] + month.slice(1).toLowerCase()}</option>)}</select></Field>
        </div>
        <div className="overflow-x-auto rounded-lg border border-border"><table className="min-w-full text-left text-sm"><thead className="bg-muted text-xs"><tr><th className="p-3">Language</th><th className="p-3">Code</th><th className="p-3">Translation resources</th><th className="p-3">Available to users</th></tr></thead><tbody className="divide-y divide-border">{([{ code: 'en', name: 'English', complete: 'Complete interface resources' }, { code: 'hi', name: 'Hindi', complete: 'Partial interface resources' }] as const).map((language) => <tr key={language.code}><td className="p-3 font-medium">{language.name}</td><td className="p-3 text-muted-foreground">{language.code}</td><td className="p-3 text-muted-foreground">{language.complete}</td><td className="p-3"><input aria-label={`${language.name} available`} type="checkbox" checked={settings.languageSettings.availableLanguages.includes(language.code)} onChange={(event) => { const next = event.target.checked ? [...new Set([...settings.languageSettings.availableLanguages, language.code])] : settings.languageSettings.availableLanguages.filter((code) => code !== language.code); if (!next.length) return; updateLanguage('availableLanguages', next as Array<'en' | 'hi'>); if (!next.includes(settings.languageSettings.defaultLanguage)) updateLanguage('defaultLanguage', next[0]!); }} className="h-4 w-4 accent-orange-600" /></td></tr>)}</tbody></table></div>
        <label className="flex items-center gap-3 text-sm"><input type="checkbox" checked={settings.languageSettings.languageSwitcher} onChange={(event) => updateLanguage('languageSwitcher', event.target.checked)} className="h-4 w-4 accent-orange-600"/>Allow users to change their own language preference</label>
      </div>}
      <div className="flex justify-end gap-3 border-t border-border pt-4"><button type="button" disabled={saving} onClick={() => { setSettings(saved); setError(''); setNotice(''); }} className="rounded-lg border border-border px-4 py-2 text-sm font-medium">Cancel</button><button type="submit" disabled={saving || !canManage} className="rounded-lg bg-orange-600 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button></div>
      {!canManage && <p className="text-right text-xs text-muted-foreground">You have read-only access to these organization settings.</p>}
    </form>
  </section>;
}
