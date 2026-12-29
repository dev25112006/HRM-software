import { redirect } from 'next/navigation';

export default async function DocumentsRoute({ searchParams }: { searchParams: Promise<{ section?: string | string[]; documentSection?: string | string[] }> }) {
  const query = await searchParams;
  const requested = query.documentSection ?? query.section;
  const documentSection = Array.isArray(requested) ? requested[0] : requested;
  const targetSection = ['employees', 'requirements', 'reports'].includes(documentSection ?? '') ? documentSection : 'employees';
  redirect(`/company?section=documents&documentSection=${targetSection}`);
}
