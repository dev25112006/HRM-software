import React from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/use-auth';
import { DashboardBrandLogo } from '@/components/branding/DashboardBrandLogo';
import { DashboardFooter } from '@/components/layout/DashboardFooter';

interface PlatformAdminLayoutProps {
  children: React.ReactNode;
}

export const PlatformAdminLayout: React.FC<PlatformAdminLayoutProps> = ({
  children,
}) => {
  const { user, loading } = useAuth();

  if (loading) {
    return <div className="flex min-h-48 items-center justify-center bg-sidebar"><DashboardBrandLogo user={user} className="h-12 w-48 rounded-md" /></div>;
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <nav className="bg-blue-600 text-white p-4">
        <div className="w-full">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4"><DashboardBrandLogo user={user} className="h-10 w-40 rounded-md" /><h1 className="text-xl font-bold">Platform Admin</h1></div>
            <span className="text-sm">Welcome, {user?.firstName}</span>
          </div>
          <div className="mt-2">
            <Link
              href="/platform/dashboard"
              className="bg-white text-blue-600 hover:text-blue-800 px-3 py-1 rounded"
            >
              Dashboard
            </Link>
            <Link
              href="/platform/organizations"
              className="bg-white text-blue-600 hover:text-blue-800 px-3 py-1 rounded ml-2"
            >
              Organizations
            </Link>
            <Link
              href="/auth/logout"
              className="mt-2 bg-white text-red-600 hover:text-red-800 px-3 py-1 rounded"
            >
              Logout
            </Link>
          </div>
        </div>
      </nav>

      <main className="w-full min-w-0 flex-1 p-4 sm:p-5 lg:p-6">
        {children}
      </main>
      <DashboardFooter />
    </div>
  );
};
