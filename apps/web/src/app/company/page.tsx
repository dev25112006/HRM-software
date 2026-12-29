'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/ui/PageHeader';
import PoliciesWorkspace from '@/components/policies/PoliciesWorkspace';
import DocumentsWorkspace from '@/components/documents/DocumentsWorkspace';
import { EngagementPage } from '@/components/engagement/EngagementPage';
import { fetchMe, type AuthUser } from '@/lib/auth';

const sections = [
  { id: 'overview', label: 'Overview' },
  { id: 'policies', label: 'Policies' },
  { id: 'documents', label: 'Company documents' },
  { id: 'engagement', label: 'Announcements & engagement' },
] as const;
type Section = typeof sections[number]['id'];

function CompanyHubContent() {
  const router = useRouter();
  const search = useSearchParams();
  const selected = search?.get('section');
  const [user, setUser] = useState<AuthUser | null>(null);
  useEffect(() => { void fetchMe().then(setUser).catch(() => setUser(null)); }, []);
  const permissions = user?.permissions ?? [];
  const allowed = sections.filter(({ id }) => id === 'overview'
    || (id === 'policies' && permissions.some((p) => ['policies.manage', 'policies.view', 'policies.employee.view', 'policies.acknowledge'].includes(p)))
    || (id === 'documents' && permissions.some((p) => ['documents.view', 'documents.self', 'documents.upload', 'platform.documents.view'].includes(p)))
    || (id === 'engagement' && permissions.some((p) => ['engagement.view', 'engagement.manage'].includes(p))));
  const active = allowed.some((section) => section.id === selected) ? selected as Section : 'overview';
  const choose = (section: Section) => router.replace(section === 'overview' ? '/company' : `/company?section=${section}`, { scroll: false });

  return <div className="space-y-5">
    <PageHeader title="Company Hub" description="Company policies, documents, announcements and engagement." />
    <nav aria-label="Company Hub sections" className="flex flex-wrap gap-2 border-b border-border pb-3">
      {allowed.map(({ id, label }) => <button key={id} type="button" aria-current={active === id ? 'page' : undefined} onClick={() => choose(id)} className={`rounded-lg px-3 py-2 text-sm font-medium ${active === id ? 'bg-primary text-primary-foreground' : 'border border-border hover:bg-muted'}`}>{label}</button>)}
    </nav>
    {active === 'overview' && <div className="grid gap-4 md:grid-cols-3">{allowed.filter((section) => section.id !== 'overview').map(({ id, label }) => <button key={id} type="button" onClick={() => choose(id)} className="rounded-xl border border-border bg-card p-5 text-left hover:bg-muted"><h2 className="font-semibold">{label}</h2><p className="mt-2 text-sm text-muted-foreground">Open {label.toLowerCase()}.</p></button>)}</div>}
    {active === 'policies' && <PoliciesWorkspace />}
    {active === 'documents' && <DocumentsWorkspace />}
    {active === 'engagement' && <EngagementPage />}
  </div>;
}

export default function CompanyHubPage() {
  return <Suspense fallback={<div className="h-24 animate-pulse rounded-lg bg-muted" aria-busy="true" />}><CompanyHubContent /></Suspense>;
}
