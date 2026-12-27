
'use client';

import Link from 'next/link';
import { useAuth } from '@/lib/use-auth';

export function EmployeeNav() {
  const { loading } = useAuth();

  if (loading) {
    return (
      <div className="p-4 text-sm text-muted-foreground" role="status">
        Loading navigation...
      </div>
    );
  }

  const links = [
    { href: '/employee/dashboard', label: 'Dashboard' },
    { href: '/employee/profile', label: 'Profile' },
    { href: '/attendance', label: 'Attendance' },
    { href: '/leave', label: 'Leave' },
    { href: '/payroll', label: 'Payslips' },
    { href: '/documents', label: 'Documents' },
  ];

  return (
    <nav className="rounded-xl bg-amber-600 p-4 text-white">
      <h2 className="mb-3 text-lg font-bold">Employee</h2>

      <ul className="space-y-2">
        {links.map((link) => (
          <li key={link.href}>
            <Link
              href={link.href}
              className="block rounded px-4 py-2 transition-colors hover:bg-white hover:text-amber-800"
            >
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export default EmployeeNav;
