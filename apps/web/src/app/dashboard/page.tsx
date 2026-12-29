'use client';

import { useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/use-auth';
import { DashboardAnalytics } from '@/components/dashboard/DashboardAnalytics';

const EngagementDashboardSection = dynamic(() => import('@/components/engagement/EngagementDashboardSection').then((module) => module.EngagementDashboardSection), {
  loading: () => <div aria-busy="true" className="h-36 animate-pulse rounded-xl bg-muted" />,
});
const EmployeeAttendanceQuickActions = dynamic(() => import('@/components/attendance/EmployeeAttendanceQuickActions').then((module) => module.EmployeeAttendanceQuickActions), {
  loading: () => <div aria-busy="true" className="h-28 animate-pulse rounded-xl bg-muted" />,
});

export default function DashboardPage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user?.role === 'employee') router.replace('/employee/dashboard');
  }, [loading, user, router]);

  if (loading || user?.role === 'employee') {
    return <div aria-busy="true" className="h-48 animate-pulse rounded-xl bg-muted" />;
  }

  return (
    <div className="space-y-6">
      <DashboardAnalytics user={user} />
      {user?.permissions.includes('attendance.checkin') && !(['org_admin', 'hr_manager'].includes(user.role ?? '') && user.planModules?.includes('onboarding-offboarding')) && (
        <div className="max-w-3xl">
          <EmployeeAttendanceQuickActions role={user?.role} />
        </div>
      )}
      <EngagementDashboardSection />
    </div>
  );
}
