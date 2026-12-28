'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { logout } from '@/lib/auth';

export default function LogoutPage() {
  const router = useRouter();
  const logoutStarted = useRef(false);

  useEffect(() => {
    if (logoutStarted.current) return;
    logoutStarted.current = true;
    void logout().finally(() => {
      router.replace('/login');
    });
  }, [router]);

  return <main aria-live="polite" className="grid min-h-screen place-items-center bg-background p-6 text-sm text-muted-foreground">Signing out…</main>;
}
