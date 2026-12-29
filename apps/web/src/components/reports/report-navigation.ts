export type ReportRole = 'platform_admin' | 'org_admin' | 'hr_manager' | 'employee' | null;

export function resolveReportSection(options: {
  requested?: string;
  initialSection: string;
  role: ReportRole;
  activeSection: string;
}): string {
  if (options.requested) return options.requested;
  if (options.initialSection !== 'overview') return options.initialSection;
  if (options.activeSection !== 'overview') return options.activeSection;
  if (options.role === 'platform_admin') return 'platform';
  if (options.role === 'employee') return 'personal';
  return 'overview';
}
