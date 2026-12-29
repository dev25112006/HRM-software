'use client';

import { useState } from 'react';
import { useOrganizationSubscription } from '@/hooks/useOrganization';
import { useOnboardingProgress } from '@/hooks/useOnboardingProgress';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useRouter } from 'next/navigation';
import { logout } from '@/lib/auth';

export function DashboardSubscriptionBar() {
  const { data: subscription, isLoading, error: subscriptionError, reload } = useOrganizationSubscription();
  const { step, updateStep, completeOnboarding } = useOnboardingProgress();

  const router = useRouter()
const [isMenuOpen, setIsMenuOpen] = useState(false);

  const handleMenuOpen = () => setIsMenuOpen(true);

  const subscriptionInfo = subscription?.data?.subscription as 
{ status?: string; expiresAt?: string | null; plan?: { name?: string; key?: string } } | undefined;
  const planInfo = subscription?.data?.plan as { name?: string; key?: string } | undefined;
  const usageInfo = subscription?.data?.usage as { employeeCount?: number; employeeLimit?: number | null; isWithinLimit?: boolean; isActive?: boolean; trialDaysRemaining?: number } | undefined;

  const planName = planInfo?.name;
  const planKey = planInfo?.key;
  const employeeCount = usageInfo?.employeeCount ?? 0;
  const employeeLimit = usageInfo?.employeeLimit;
  const isWithinLimit = usageInfo?.isWithinLimit;
  const isActive = usageInfo?.isActive;

  const expiresAt = subscriptionInfo?.expiresAt ? new Date(subscriptionInfo.expiresAt) : null;
  const daysRemaining = expiresAt ? Math.max(0, Math.ceil((expiresAt.getTime() - Date.now()) / 86_400_000)) : null;
  const isTrial = subscriptionInfo?.status === 'TRIALING' || subscriptionInfo?.status === 'TRIAL';
  const expired = subscriptionInfo?.status === 'EXPIRED';

  if (isLoading) return null;
  if (subscriptionError) return <div role="alert" className="border-b border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">Subscription status could not be loaded. <Button size="sm" variant="outline" onClick={() => void reload()}>Retry</Button></div>;
  if (!subscriptionInfo) return null;

  return (
    <>
    {expiresAt && !expired && daysRemaining !== null && daysRemaining <= 10 && (
      <div role="status" className="border-b border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
        <div className="flex w-full flex-wrap items-center justify-between gap-2 px-4 sm:px-5 lg:px-6">
          <span>Your {planName ?? 'subscription'} expires in {daysRemaining} {daysRemaining === 1 ? 'day' : 'days'} ({expiresAt.toLocaleDateString()}). Renew to continue using included features.</span>
          <Button size="sm" onClick={() => router.push('/subscription')}>Renew or upgrade</Button>
        </div>
      </div>
    )}
    <div className="bg-white border-b border-slate-200 shadow-sm">
      <div className="flex w-full items-center justify-between px-4 py-4 sm:px-5 lg:px-6">
        <div className="flex items-center gap-6">
          {/* Subscription Status */}
          <div className="flex items-center gap-3">
            {isTrial ? (
              <Badge variant="default">
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="11" cy="11" r="8" />
                  <polyline points="21 17 16 12 21 7" />
                </svg>
                Trial
              </Badge>
            ) : (
              <Badge variant={isActive ? 'default' : 'danger'}>
                {isActive ? 'Active' : 'Suspended'}
              </Badge>
            )}

            {/* Plan Display */}
            {planName && (
              <span className="text-sm font-medium text-slate-600">
                {planName} {planKey ? `(${planKey})` : ''}
              </span>
            )}

            {/* Employee Limit Warning */}
            {employeeLimit !== null && (
              <Badge
                variant={isWithinLimit ? 'default' : 'danger'}
                className="ml-2"
              >
                {isWithinLimit ? '' : 'Limit!'}
              </Badge>
            )}

            {/* Employee Count */}
            <span className="text-sm text-slate-500">
              {employeeCount}/{employeeLimit ?? 'unlimited'} employees
            </span>
          </div>

          {/* Onboarding Progress & Settings Menu */}
          <div className="hidden lg:flex items-center gap-4">
            <Button
              size="icon"
              aria-label="Settings"
              onClick={handleMenuOpen}
              className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 6v6l4 2" />
                <path d="M12 18v6l-4 2" />
                <path d="M4.93 4.93l2.83 2.83a5.95 5.95 0 1 1-8.44 8.44l2.83-2.83A2.99 2.99 0 0 1 4 12a2.99 2.99 0 0 1 2.03-1.93l2.83 2.83a5.95 5.95 0 1 1-8.44 8.44L19.73 21l2.15-2.15a7.937 7.937 0 0 1-.28-2.83L12 6Z" />
              </svg>
            </Button>
          </div>

          {/* Mobile Menu Button */}
          <Button
            size="icon"
            aria-label="Menu"
            onClick={handleMenuOpen}
            className="lg:hidden rounded-full p-1.5 text-slate-500 hover:bg-slate-100"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </Button>
        </div>

        {/* Mobile Menu */}
        {isMenuOpen && (
          <div className="absolute right-0 mt-6 w-64 bg-white rounded-lg shadow-lg py-4 border border-slate-200">
            <Button size="sm" onClick={() => updateStep(Math.max(1, step - 1))}>
              Previous Step
            </Button>
            <Button size="sm" onClick={() => updateStep(Math.min(10, step + 1))}>
              Next Step
            </Button>
            <Button size="sm" onClick={() => completeOnboarding()}>
              Complete Onboarding
            </Button>
            <hr className="my-4 border-t border-slate-200" />
            <Button size="sm" onClick={() => router.push('/organization/settings')}>
              Organization Settings
            </Button>
            <Button size="sm" onClick={() => router.push('/billing')}>
              Billing Information
            </Button>
          </div>
        )}
      </div>
    </div>
    {expired && (
      <div role="dialog" aria-modal="true" aria-labelledby="subscription-expired-title" className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto overscroll-contain bg-slate-950/55 px-4 py-4 backdrop-blur-sm sm:items-center">
        <section className="my-auto max-h-[calc(100dvh_-_2rem)] w-full min-w-0 max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
          <h2 id="subscription-expired-title" className="text-xl font-bold text-slate-900 dark:text-white">Subscription expired</h2>
          <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">Your {planName ?? 'organization'} plan expired{expiresAt ? ` on ${expiresAt.toLocaleDateString()}` : ''}. Organization features are restricted until the subscription is renewed or extended.</p>
          <div className="mt-6 flex flex-wrap justify-end gap-3">
            <Button variant="secondary" onClick={async () => { await logout(); router.replace('/login'); }}>Log out</Button>
            <Button onClick={() => router.push('/subscription')}>View renewal options</Button>
          </div>
        </section>
      </div>
    )}
    </>
  );
}
