'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { apiFetch } from '@/lib/http';
import { fetchMe } from '@/lib/auth';

export type Locale = 'en' | 'hi';
const words: Record<Locale, Record<string, string>> = {
  en: { dashboard: 'Dashboard', employees: 'Employees', attendance: 'Attendance', leave: 'Leave', payroll: 'Payroll', settings: 'Settings', search: 'Search people, documents, reports…', language: 'Language', english: 'English', hindi: 'हिन्दी', save: 'Save changes', cancel: 'Cancel', loading: 'Loading…', profile: 'Profile', logout: 'Log out', notifications: 'Notifications', today: 'Today', punchIn: 'Punch In', takeBreak: 'Take a Break', resumeWork: 'Resume Work', companyProfile: 'Company Profile', companyHub: 'Company Hub', holidays: 'Holiday Management', reports: 'Reports', recruitment: 'Recruitment', documents: 'Documents', onboarding: 'Onboarding & Offboarding', training: 'Training & Development', engagement: 'Engagement & Culture', shifts: 'Shift Management', company: 'Company', helpdesk: 'Employee Helpdesk', assets: 'Asset Management', vendors: 'Vendors', payslips: 'Payslips' },
  hi: { dashboard: 'डैशबोर्ड', employees: 'कर्मचारी', attendance: 'उपस्थिति', leave: 'छुट्टी', payroll: 'वेतन', settings: 'सेटिंग्स', search: 'लोग, दस्तावेज़ और रिपोर्ट खोजें…', language: 'भाषा', english: 'English', hindi: 'हिन्दी', save: 'बदलाव सहेजें', cancel: 'रद्द करें', loading: 'लोड हो रहा है…', profile: 'प्रोफ़ाइल', logout: 'लॉग आउट', notifications: 'सूचनाएं', today: 'आज', punchIn: 'पंच इन', takeBreak: 'ब्रेक लें', resumeWork: 'काम फिर शुरू करें', companyProfile: 'कंपनी प्रोफ़ाइल', holidays: 'छुट्टी प्रबंधन', reports: 'रिपोर्ट', recruitment: 'भर्ती', documents: 'दस्तावेज़', onboarding: 'ऑनबोर्डिंग और ऑफबोर्डिंग', training: 'प्रशिक्षण और विकास', engagement: 'कर्मचारी सहभागिता', shifts: 'शिफ्ट प्रबंधन', company: 'कंपनी', helpdesk: 'कर्मचारी सहायता', assets: 'संपत्ति प्रबंधन', vendors: 'विक्रेता', payslips: 'वेतन पर्चियां' },
};
type LocaleContextValue = { locale: Locale; formatLocale: string; timeZone: string; currency: string; availableLocales: Locale[]; languageSwitcherEnabled: boolean; setLocale: (locale: Locale) => Promise<void>; t: (key: string) => string };
const LocaleContext = createContext<LocaleContextValue | null>(null);
const validLocale = (value: unknown): value is Locale => value === 'en' || value === 'hi';

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setCurrent] = useState<Locale>('en');
  const [formatLocale, setFormatLocale] = useState('en-IN');
  const [timeZone, setTimeZone] = useState('Asia/Kolkata');
  const [currency, setCurrency] = useState('INR');
  const [availableLocales, setAvailableLocales] = useState<Locale[]>(['en', 'hi']);
  const [languageSwitcherEnabled, setLanguageSwitcherEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    void Promise.allSettled([fetchMe(), apiFetch('/settings/organization/languages').then(async (response) => {
      if (!response.ok) throw new Error('Organization language preferences are unavailable.');
      return response.json() as Promise<{ defaultLanguage?: unknown; availableLanguages?: unknown; languageSwitcher?: unknown; currency?: unknown; timeZone?: unknown; formatLocale?: unknown }>;
    })]).then(([userResult, languageResult]) => {
      if (!active) return;
      const organization = languageResult.status === 'fulfilled' ? languageResult.value : null;
      if (typeof organization?.currency === 'string' && /^[A-Z]{3}$/.test(organization.currency)) setCurrency(organization.currency);
      if (typeof organization?.timeZone === 'string' && organization.timeZone) setTimeZone(organization.timeZone);
      if (typeof organization?.formatLocale === 'string' && organization.formatLocale) setFormatLocale(organization.formatLocale);
      const languages: Locale[] = Array.isArray(organization?.availableLanguages) ? organization.availableLanguages.filter(validLocale) : ['en', 'hi'];
      const usable: Locale[] = languages.length ? languages : ['en'];
      setAvailableLocales((current) => current.length === usable.length && current.every((value, index) => value === usable[index]) ? current : usable);
      setLanguageSwitcherEnabled(organization?.languageSwitcher === true && usable.length > 1);
      const local = window.localStorage.getItem('peoplepilot-locale');
      const userLocale = userResult.status === 'fulfilled' ? userResult.value.locale : null;
      const organizationDefault: Locale | null = validLocale(organization?.defaultLanguage) ? organization.defaultLanguage : null;
      const next: Locale = validLocale(local) && usable.includes(local) ? local : validLocale(userLocale) && usable.includes(userLocale) ? userLocale : organizationDefault && usable.includes(organizationDefault) ? organizationDefault : usable[0]!;
      setCurrent(next);
      window.localStorage.setItem('peoplepilot-locale', next);
    });
    const syncUserLocale = (event: Event) => {
      const value = (event as CustomEvent<unknown>).detail;
      if (validLocale(value) && availableLocales.includes(value)) setCurrent(value);
    };
    window.addEventListener('auth-user-locale', syncUserLocale);
    return () => { active = false; window.removeEventListener('auth-user-locale', syncUserLocale); };
  }, [availableLocales]);
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = 'ltr';
    document.documentElement.dataset.locale = locale;
  }, [locale]);
  const setLocale = useCallback(async (next: Locale) => {
    if (!availableLocales.includes(next)) throw new Error('That language is not enabled for this organization.');
    const response = await apiFetch('/settings/personal', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locale: next }) });
    if (!response.ok) throw new Error('Could not save language preference.');
    setCurrent(next);
    window.localStorage.setItem('peoplepilot-locale', next);
    window.dispatchEvent(new CustomEvent('auth-user-locale', { detail: next }));
  }, [availableLocales]);
  const value = useMemo(() => ({ locale, formatLocale: locale === 'hi' ? 'hi-IN' : formatLocale, timeZone, currency, availableLocales, languageSwitcherEnabled, setLocale, t: (key: string) => words[locale][key] ?? words.en[key] ?? key }), [locale, formatLocale, timeZone, currency, availableLocales, languageSwitcherEnabled, setLocale]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() { const value = useContext(LocaleContext); if (!value) throw new Error('useLocale must be used inside LocaleProvider'); return value; }
