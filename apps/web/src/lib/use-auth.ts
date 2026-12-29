
'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  fetchMe,
  getCachedAuthUser,
  login,
  demoLogin,
  logout,
  type AuthUser,
} from '@/lib/auth';

export function useAuth() {
  const [user, setUser] = useState<AuthUser | null>(() => getCachedAuthUser());
  const [loading, setLoading] = useState(() => getCachedAuthUser() === null);
  const router = useRouter();

  useEffect(() => {
    let isMounted = true;

    const checkAuthentication = async () => {
      try {
        const currentUser = await fetchMe();

        if (isMounted) {
          setUser(currentUser);
        }
      } catch {
        if (isMounted) {
          setUser(null);
          router.replace('/login');
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    void checkAuthentication();

    return () => {
      isMounted = false;
    };
  }, [router]);

  useEffect(() => {
    if (loading || !user) return;

    if (user.mustChangePassword) {
      if (window.location.pathname !== '/change-password') router.replace('/change-password');
      return;
    }

    if (window.location.pathname === '/change-password') {
      const routes: Record<string, string> = { platform_admin: '/platform', org_admin: '/dashboard', hr_manager: '/hr/dashboard', employee: '/employee/dashboard' };
      router.replace(routes[user.role ?? ''] ?? '/dashboard');
      return;
    }

  }, [user, loading, router]);

  return {
    user,
    loading,
    login,
    demoLogin,
    logout,
    fetchMe,
  };
}
