'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import * as P from '@/lib/platform';
import { BrandLogo } from '@/components/branding/BrandLogo';
import { FooterNotice } from '@/components/layout/FooterNotice';
import { useOnboardingProgress } from '@/hooks/useOnboardingProgress';
import { Button } from '@/components/ui/Button';

export default function OnboardingWizard() {
  const { step, updateStep, completeOnboarding } = useOnboardingProgress();
  const [user, setUser] = useState<P.PlatformUser | null>(null);

  useEffect(() => {
    P.fetchPlatformMe().then((me) => setUser(me)).catch(() => {});
  }, []);

  if (!user) return null;

  return (
    <div className="min-h-screen bg-white text-slate-900">
      <header className="border-b border-sidebar-border bg-sidebar text-sidebar-foreground">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <Link href="/" aria-label="People Pilot home"><BrandLogo className="h-11 w-44 rounded-md" /></Link>
          <nav className="hidden gap-6 text-sm font-medium text-slate-200 md:flex">
            <Link href="/" className="hover:text-amber-400">Home</Link>
            <Link href="/features">Features</Link>
            <Link href="/pricing">Pricing</Link>
            <Link href="/contact">Contact</Link>
          </nav>
          <div className="flex gap-3">
            <Link href="/login">Login</Link>
            <Link href="/book-demo">Book Demo</Link>
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-6 py-24">
        <div className="max-w-md mx-auto">
          <h2 className="text-3xl font-bold tracking-tight text-slate-900 mb-6">
            Onboarding Wizard
          </h2>
          <p className="text-slate-600 mb-8">
            Welcome {user.firstName || ''}! Setting up your workspace.
          </p>

          <div className="rounded-xl border border-slate-200 p-6 shadow-card">
            <div className="flex text-xxs font-medium tracking-wider mb-3">
              <span className="flex-1 bg-slate-200 rounded-full h-2"> </span>
              <span className="flex-1 bg-slate-200 rounded-full h-2"> </span>
              <span className="flex-1 bg-slate-200 rounded-full h-2"> </span>
              <span className="flex-1 bg-slate-200 rounded-full h-2"> </span>
              <span className="flex-1 bg-slate-200 rounded-full h-2"> </span>
              <span className="flex-1 bg-slate-200 rounded-full h-2"> </span>
              <span className="flex-1 bg-slate-200 rounded-full h-2"> </span>
              <span className="flex-1 bg-slate-200 rounded-full h-2"> </span>
              <span className="flex-1 bg-slate-200 rounded-full h-2"> </span>
              <span className="flex-1 bg-slate-200 rounded-full h-2"> </span>
            </div>
            <p className="text-xxs text-slate-500 mb-4">
              Step {step} of 10
            </p>
            <Button onClick={() => updateStep(Math.max(1, step - 1))} className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 w-24">
              Prev
            </Button>
            <Button onClick={() => updateStep(Math.min(10, step + 1))} className="rounded-lg bg-blue-600 px-4 py-1 text-xs font-medium text-white w-48">
              Next
            </Button>
          </div>

          <p className="mt-8 text-sm text-slate-500">
            Click <Link href="/login" className="font-medium text-blue-600 underline">here</Link> to skip onboarding and access the dashboard.
          </p>
        </div>
      </section>

      <footer className="border-t border-slate-200 bg-white py-10">
        <div className="mx-auto max-w-7xl px-6 text-sm text-slate-500">
          <FooterNotice />
          <div className="mt-3 flex gap-4">
            <Link href="/features" className="hover:text-amber-400">Features</Link>
            <Link href="/pricing" className="hover:text-amber-400">Pricing</Link>
            <Link href="/contact">Contact</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
