'use client';

'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import ReportsDashboard from '@/components/reports/ReportsDashboard';
import { useAuth } from '@/lib/use-auth';

export default function ReportsPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  useEffect(() => { if (!loading && user?.role === 'platform_admin') router.replace('/platform/reports'); }, [loading, router, user?.role]);
  if (user?.role === 'platform_admin') return <div className="p-6 text-sm text-muted-foreground">Opening platform reports…</div>;
  return (
    <ReportsDashboard />
  );
}
