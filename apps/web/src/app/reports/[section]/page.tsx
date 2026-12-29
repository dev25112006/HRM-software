import { notFound } from 'next/navigation';
import ReportsDashboard from '@/components/reports/ReportsDashboard';

const REPORT_SECTIONS = new Set([
  'workforce', 'attendance', 'leave', 'payroll', 'recruitment', 'documents', 'vendors',
  'projects', 'assets', 'helpdesk', 'training', 'onboarding', 'personal',
]);

export default async function ReportSectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (!REPORT_SECTIONS.has(section)) notFound();
  return <ReportsDashboard initialSection={section} />;
}
