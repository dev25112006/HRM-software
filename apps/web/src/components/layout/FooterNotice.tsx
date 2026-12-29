export function FooterNotice({ className, myrWebsiteUrl }: { className?: string; myrWebsiteUrl?: string | null }) {
  return (
    <p className={className}>
      © 2026 People Pilot – Complete HRM &amp; Payroll Management System | Developed by Team{' '}
      {myrWebsiteUrl ? <a href={myrWebsiteUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-foreground underline decoration-orange-500 underline-offset-2 hover:text-orange-600">MYR</a> : 'MYR'}
      {' '}| All Rights Reserved.
    </p>
  );
}
