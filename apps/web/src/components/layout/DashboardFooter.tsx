'use client';

import { FooterNotice } from './FooterNotice';

function officialMyrUrl(): string | null {
  const configured = process.env.NEXT_PUBLIC_MYR_WEBSITE_URL?.trim();
  if (!configured) return null;
  try {
    const url = new URL(configured);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch { return null; }
}

export function DashboardFooter() {
  const website = officialMyrUrl();
  return <footer className="mt-auto border-t border-border bg-card px-4 py-3 text-center text-xs text-muted-foreground sm:px-6">
    <FooterNotice myrWebsiteUrl={website} />
  </footer>;
}
