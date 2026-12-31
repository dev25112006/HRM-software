'use client';

import { useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/lib/use-auth';

export default function DocumentsRoute() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  useEffect(() => {
    if (loading || !user) return;
    if (user.role === 'platform_admin') router.replace('/platform/documents');
    else {
      const requested = params?.get('documentSection') ?? params?.get('section');
      const section = ['employees', 'requirements', 'reports'].includes(requested ?? '') ? requested : 'employees';
      router.replace(`/company?section=documents&documentSection=${section}`);
    }
  }, [loading, params, router, user]);
  return <div className="p-6 text-sm text-muted-foreground">Opening documents…</div>;
}
