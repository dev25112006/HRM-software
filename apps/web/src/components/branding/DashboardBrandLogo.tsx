'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import type { AuthUser } from '@/lib/auth';
import { BrandLogo } from './BrandLogo';

type LogoVariant = 'professional' | 'enterprise' | 'organization-admin' | 'hr-admin';

function configuredLogo(user: AuthUser | null | undefined): string | undefined {
  const roleVariant: LogoVariant | undefined = user?.role === 'org_admin' ? 'organization-admin' : user?.role === 'hr_manager' ? 'hr-admin' : undefined;
  const planVariant: LogoVariant | undefined = user?.subscriptionPlanKey?.toLowerCase().includes('enterprise') ? 'enterprise'
    : user?.subscriptionPlanKey?.toLowerCase().includes('professional') ? 'professional' : undefined;
  const paths: Record<LogoVariant, string | undefined> = {
    professional: process.env.NEXT_PUBLIC_MYR_PROFESSIONAL_LOGO_PATH,
    enterprise: process.env.NEXT_PUBLIC_MYR_ENTERPRISE_LOGO_PATH,
    'organization-admin': process.env.NEXT_PUBLIC_MYR_ORG_ADMIN_LOGO_PATH,
    'hr-admin': process.env.NEXT_PUBLIC_MYR_HR_ADMIN_LOGO_PATH,
  };
  const path = (roleVariant && paths[roleVariant]) || (planVariant && paths[planVariant]);
  return path?.startsWith('/brand/myr/') && !path.includes('..') ? path : undefined;
}

/** Shared plan/role logo resolver. Missing MYR assets fall back to the existing product logo, which already carries the MYR attribution. */
export function DashboardBrandLogo({ user, className = '', priority = false }: { user?: AuthUser | null; className?: string; priority?: boolean }) {
  const src = configuredLogo(user);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) return <BrandLogo className={className} priority={priority} />;
  return <span className={`relative inline-block shrink-0 ${className}`} role="img" aria-label="MYR — Advance Solution">
    <Image src={src} alt="" width={900} height={230} priority={priority} onError={() => setFailed(true)} sizes="(max-width: 768px) 160px, 220px" className="block h-full w-full object-contain" />
  </span>;
}
