'use client';

import { useEffect, useState } from 'react';
import { fetchMe, AuthUser } from '@/lib/auth';
import { apiFetch } from '@/lib/http';
import MyDocuments from './MyDocuments';
import EmployeeDocumentsList from './EmployeeDocumentsList';
import DocumentRequirements from './DocumentRequirements';
import DocumentReports from './DocumentReports';
import { readApi } from './document-api';

type Section = 'employees' | 'requirements' | 'reports';

export default function DocumentsWorkspace() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [section, setSection] = useState<Section>('employees');
  const [platformData, setPlatformData] = useState<PlatformDocumentsOverview | null>(null);
  const [platformError, setPlatformError] = useState('');

  useEffect(() => {
    let cancelled = false;
    void fetchMe().then((result) => { if (!cancelled) setUser(result); }).catch(() => { if (!cancelled) setUser(null); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedSection = params.get('documentSection') ?? params.get('section');
    if (requestedSection === 'requirements' || requestedSection === 'reports' || requestedSection === 'employees') setSection(requestedSection);
  }, []);

  const isPlatform = user?.role === 'platform_admin' && !user.organization;
  const isEmployee = user?.role === 'employee';
  const isTenantManager = user?.role === 'org_admin' || user?.role === 'hr_manager';
  const canView = user?.role === 'org_admin' || user?.permissions.includes('documents.view') === true;
  const canManageRequirements = user?.role === 'org_admin' || user?.permissions.includes('documents.requirements.manage') === true;

  useEffect(() => {
    if (!isPlatform) return;
    let cancelled = false;
    void apiFetch('/platform/documents/overview').then((response) => readApi<PlatformDocumentsOverview>(response))
      .then((result) => { if (!cancelled) setPlatformData(result); })
      .catch((cause) => { if (!cancelled) setPlatformError(cause instanceof Error ? cause.message : 'Platform document overview is unavailable.'); });
    return () => { cancelled = true; };
  }, [isPlatform]);

  if (loading) return <div aria-busy="true" className="h-80 animate-pulse rounded-2xl bg-muted" />;
  if (!user) return <section className="rounded-2xl border border-border bg-card p-6"><h1 className="text-2xl font-bold">Documents</h1><p role="alert" className="mt-3 text-sm text-red-700">Your session could not be verified. Sign in again to open Documents.</p></section>;

  if (isPlatform) return <PlatformDocuments data={platformData} error={platformError} />;
  if (isEmployee) return <MyDocuments />;
  if (!isTenantManager) return <section className="rounded-2xl border border-border bg-card p-6"><h1 className="text-2xl font-bold">Documents</h1><p role="alert" className="mt-3 text-sm text-red-700">Your account does not have an authorized document role.</p></section>;
  if (!canView) return <section className="space-y-3 rounded-2xl border border-border bg-card p-6"><h1 className="text-2xl font-bold">Documents</h1><p role="alert" className="text-sm text-red-700">Your organization role is missing the Documents view permission. Ask an organization administrator to grant documents.view and sign in again after the permissions migration is applied.</p></section>;

  const sections: Array<{ key: Section; label: string; visible: boolean }> = [
    { key: 'employees', label: 'Employee Documents', visible: true },
    { key: 'requirements', label: 'Requirements', visible: canManageRequirements },
    { key: 'reports', label: 'Completion & Reports', visible: canView },
  ];
  const active = sections.some((item) => item.key === section && item.visible) ? section : 'employees';
  return <div className="space-y-5">
    <header><h1 className="text-2xl font-bold tracking-tight">Documents</h1><p className="mt-1 text-sm text-muted-foreground">Employee files, verification, requirements, and completion for {user.organization?.name ?? 'your organization'}.</p></header>
    <nav aria-label="Documents sections" className="flex flex-wrap gap-2 border-b border-border pb-3">{sections.filter((item) => item.visible).map((item) => <button key={item.key} type="button" onClick={() => setSection(item.key)} aria-current={active === item.key ? 'page' : undefined} className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition ${active === item.key ? 'bg-amber-600 text-white shadow-sm' : 'border border-border bg-card text-muted-foreground hover:text-foreground'}`}>{item.label}</button>)}</nav>
    {active === 'employees' && <EmployeeDocumentsList />}
    {active === 'requirements' && canManageRequirements && <DocumentRequirements />}
    {active === 'reports' && <DocumentReports />}
  </div>;
}

type PlatformDocumentsOverview = { scope: 'platform_aggregate'; organizationsWithDocuments: number; currentDocuments: number; pendingReview: number; approved: number; rejectedOrResubmission: number; employeeRecordsExposed: false };

function PlatformDocuments({ data, error }: { data: PlatformDocumentsOverview | null; error: string }) {
  return <div className="space-y-6"><header><p className="text-xs font-semibold uppercase tracking-[.15em] text-amber-600">Platform oversight</p><h1 className="mt-1 text-2xl font-bold tracking-tight">Documents</h1><p className="mt-1 text-sm text-muted-foreground">Anonymized document-module totals only. Tenant employee records and document files are not available from this view.</p></header>
    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
    {data ? <><section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[['Organizations with documents', data.organizationsWithDocuments], ['Current document versions', data.currentDocuments], ['Pending review', data.pendingReview], ['Approved', data.approved]].map(([label, value]) => <article key={label} className="rounded-2xl border border-border bg-card p-5 shadow-sm"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-3xl font-bold">{value}</p></article>)}</section><p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">Rejected or resubmission requested: <strong className="text-foreground">{data.rejectedOrResubmission}</strong>. This aggregate endpoint is restricted by the explicit <code>platform.documents.view</code> permission.</p></> : !error ? <div className="h-44 animate-pulse rounded-2xl bg-muted" /> : null}
  </div>;
}
