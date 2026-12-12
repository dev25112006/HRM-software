'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { apiFetch } from '@/lib/http';
import { fetchMe } from '@/lib/auth';

export type Locale = 'en' | 'hi';
const words: Record<Locale, Record<string, string>> = {
  en: { dashboard: 'Dashboard', employees: 'Employees', attendance: 'Attendance', leave: 'Leave', payroll: 'Payroll', settings: 'Settings', search: 'Search people, documents, reports…', language: 'Language', english: 'English', hindi: 'हिन्दी', save: 'Save changes', cancel: 'Cancel', loading: 'Loading…', profile: 'Profile', logout: 'Log out', notifications: 'Notifications', today: 'Today', punchIn: 'Punch In', takeBreak: 'Take a Break', resumeWork: 'Resume Work', companyProfile: 'Company Profile', holidays: 'Holiday Management', reports: 'Reports', recruitment: 'Recruitment', documents: 'Documents', onboarding: 'Onboarding & Offboarding', training: 'Training & Development', engagement: 'Engagement & Culture', shifts: 'Shift Management', company: 'Company', helpdesk: 'Employee Helpdesk', assets: 'Asset Management', vendors: 'Vendors', payslips: 'Payslips' },
  hi: { dashboard: 'डैशबोर्ड', employees: 'कर्मचारी', attendance: 'उपस्थिति', leave: 'छुट्टी', payroll: 'वेतन', settings: 'सेटिंग्स', search: 'लोग, दस्तावेज़ और रिपोर्ट खोजें…', language: 'भाषा', english: 'English', hindi: 'हिन्दी', save: 'बदलाव सहेजें', cancel: 'रद्द करें', loading: 'लोड हो रहा है…', profile: 'प्रोफ़ाइल', logout: 'लॉग आउट', notifications: 'सूचनाएं', today: 'आज', punchIn: 'पंच इन', takeBreak: 'ब्रेक लें', resumeWork: 'काम फिर शुरू करें', companyProfile: 'कंपनी प्रोफ़ाइल', holidays: 'छुट्टी प्रबंधन', reports: 'रिपोर्ट', recruitment: 'भर्ती', documents: 'दस्तावेज़', onboarding: 'ऑनबोर्डिंग और ऑफबोर्डिंग', training: 'प्रशिक्षण और विकास', engagement: 'कर्मचारी सहभागिता', shifts: 'शिफ्ट प्रबंधन', company: 'कंपनी', helpdesk: 'कर्मचारी सहायता', assets: 'संपत्ति प्रबंधन', vendors: 'विक्रेता', payslips: 'वेतन पर्चियां' },
};
type LocaleContextValue = { locale: Locale; setLocale: (locale: Locale) => Promise<void>; t: (key: string) => string };
const LocaleContext = createContext<LocaleContextValue | null>(null);
const validLocale = (value: unknown): value is Locale => value === 'en' || value === 'hi';

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setCurrent] = useState<Locale>('en');
  useEffect(() => {
    const local = window.localStorage.getItem('peoplepilot-locale');
    if (validLocale(local)) setCurrent(local);
    void fetchMe().then((user) => {
      if (validLocale(user.locale)) {
        setCurrent(user.locale);
        window.localStorage.setItem('peoplepilot-locale', user.locale);
      }
    }).catch(() => {});
    const syncUserLocale = (event: Event) => {
      const value = (event as CustomEvent<unknown>).detail;
      if (validLocale(value)) setCurrent(value);
    };
    window.addEventListener('auth-user-locale', syncUserLocale);
    return () => window.removeEventListener('auth-user-locale', syncUserLocale);
  }, []);
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = 'ltr';
    document.documentElement.dataset.locale = locale;
  }, [locale]);
  const setLocale = useCallback(async (next: Locale) => {
    const response = await apiFetch('/settings/personal', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locale: next }) });
    if (!response.ok) throw new Error('Could not save language preference.');
    setCurrent(next);
    window.localStorage.setItem('peoplepilot-locale', next);
    window.dispatchEvent(new CustomEvent('auth-user-locale', { detail: next }));
  }, []);
  const value = useMemo(() => ({ locale, setLocale, t: (key: string) => words[locale][key] ?? words.en[key] ?? key }), [locale, setLocale]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() { const value = useContext(LocaleContext); if (!value) throw new Error('useLocale must be used inside LocaleProvider'); return value; }
