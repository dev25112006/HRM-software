'use client';

import { useState } from 'react';
import Link from 'next/link';
import { BrandLogo } from '@/components/branding/BrandLogo';
import { FooterNotice } from '@/components/layout/FooterNotice';

export default function BookDemoPage() {
  const [demoError, setDemoError] = useState<string | null>(null);
  const [demoSuccess, setDemoSuccess] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setDemoError(null);
    setDemoSuccess('Demo request submitted. Our team will contact you shortly.');
    setTimeout(() => setDemoSuccess(null), 5000);
  };

  return (
    <div className="min-h-screen bg-white text-slate-900">
      <header className="border-b border-sidebar-border bg-sidebar text-sidebar-foreground">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <Link href="/" aria-label="People Pilot home"><BrandLogo className="h-11 w-44 rounded-md" /></Link>
          <nav className="hidden gap-6 text-sm font-medium text-slate-200 md:flex">
            <Link href="/" className="hover:text-amber-400">Home</Link>
            <Link href="/features" className="hover:text-amber-400">Features</Link>
            <Link href="/pricing" className="hover:text-amber-400">Pricing</Link>
            <Link href="/contact" className="hover:text-amber-400">Contact</Link>
          </nav>
          <div className="flex gap-3">
            <Link href="/login" className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium">
              Login
            </Link>
            <Link href="/book-demo" className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
              Book Demo
            </Link>
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-6 py-24">
        <div className="max-w-md mx-auto text-center">
          <h2 className="text-3xl font-bold tracking-tight text-slate-900 mb-6">Book a Demo</h2>
          <p className="text-lg text-slate-600 mb-10 max-w-xl mx-auto">
            Tell us about your organization and our team will schedule a personalized demo.
          </p>

          {demoSuccess && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 mb-6">
              {demoSuccess}
            </div>
          )}

          {demoError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 mb-6">
              {demoError}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Name</label>
              <input type="text" className="w-full rounded-lg border border-slate-200 px-3 py-2" required placeholder="Your name" />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Email</label>
              <input type="email" className="w-full rounded-lg border border-slate-200 px-3 py-2" required placeholder="your.email@example.com" />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Company</label>
              <input type="text" className="w-full rounded-lg border border-slate-200 px-3 py-2" required placeholder="Your company name" />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Organization Size</label>
              <select className="w-full rounded-lg border border-slate-200 px-3 py-2">
                <option value="">Select organization size</option>
                <option value="1-10">1-10 employees</option>
                <option value="11-50">11-50 employees</option>
                <option value="51-200">51-200 employees</option>
                <option value="200+">200+ employees</option>
              </select>
            </div>

            <button type="submit" className="rounded-lg bg-blue-600 px-6 py-2 text-sm font-medium text-white w-full">
              Request Demo
            </button>
          </form>
        </div>
      </section>

      <footer className="border-t border-slate-200 bg-white py-10">
        <div className="mx-auto max-w-7xl px-6 text-sm text-slate-500">
          <FooterNotice />
          <div className="mt-3 flex gap-4">
            <Link href="/features" className="hover:text-amber-400">Features</Link>
            <Link href="/pricing" className="hover:text-amber-400">Pricing</Link>
            <Link href="/contact" className="hover:text-amber-400">Contact</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
