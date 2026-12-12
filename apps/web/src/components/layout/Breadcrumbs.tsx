'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fragment } from 'react';

const LABELS: Record<string, string> = {
  dashboard: 'Dashboard',
  employees: 'Employees',
  attendance: 'Attendance',
  leave: 'Leave',
  payroll: 'Payroll',
  recruitment: 'Recruitment',
  reports: 'Reports',
  settings: 'Settings',
  profile: 'Profile',
  platform: 'Platform',
};

export function Breadcrumbs() {
  const pathname = usePathname() || '/';
  if (pathname === '/employee/dashboard') {
    return <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-muted-foreground"><Link href="/employee/dashboard" className="transition-colors hover:text-foreground">Home</Link><span className="text-muted-foreground/60">/</span><span className="font-medium text-foreground">Dashboard</span></nav>;
  }
  const segments = pathname.split('/').filter(Boolean);

  if (segments.length === 0) {
    return (
      <nav aria-label="Breadcrumb" className="text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Home</span>
      </nav>
    );
  }

  const crumbs = segments.map((seg, idx) => {
    const href = '/' + segments.slice(0, idx + 1).join('/');
    const label = LABELS[seg] || decodeURIComponent(seg).replace(/-/g, ' ');
    return { href, label, last: idx === segments.length - 1 };
  });

  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Link href="/dashboard" className="hover:text-foreground transition-colors">
        Home
      </Link>
      {crumbs.map((crumb) => (
        <Fragment key={crumb.href}>
          <span className="text-muted-foreground/60">/</span>
          {crumb.last ? (
            <span className="font-medium text-foreground capitalize">{crumb.label}</span>
          ) : (
            <Link href={crumb.href} className="hover:text-foreground transition-colors capitalize">
              {crumb.label}
            </Link>
          )}
        </Fragment>
      ))}
    </nav>
  );
}
