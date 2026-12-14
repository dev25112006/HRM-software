import type { Metadata } from 'next';
import JobDetailClient from './JobDetailClient';

const api = process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, '') ?? 'http://localhost:4000';
const site = (process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXT_PUBLIC_URL)?.replace(/\/$/, '') ?? 'http://localhost:3000';

type JobMeta = { title: string; description?: string; organization: { name: string }; location?: string; seoSettings?: { metaTitle?: string | null; metaKeywords?: string | null; metaDescription?: string | null; canonicalUrl?: string | null; ogTitle?: string | null; ogDescription?: string | null; ogImageUrl?: string | null } };
export async function generateMetadata({ params }: { params: Promise<{ organizationSlug: string; jobSlug: string }> }): Promise<Metadata> {
  const { organizationSlug, jobSlug } = await params;
  const canonical = `${site}/jobs/${encodeURIComponent(organizationSlug)}/${encodeURIComponent(jobSlug)}`;
  try {
    const response = await fetch(`${api}/public/jobs/${encodeURIComponent(organizationSlug)}/${encodeURIComponent(jobSlug)}/metadata`, { next: { revalidate: 60 } });
    if (!response.ok) throw new Error('Not found');
    const job = await response.json() as JobMeta;
    const title = job.seoSettings?.metaTitle?.trim() || `${job.title} at ${job.organization.name} | PeoplePilot Careers`;
    const description = job.seoSettings?.metaDescription?.trim() || [job.description?.slice(0, 150), job.location].filter(Boolean).join(' · ') || `Apply for ${job.title} at ${job.organization.name}.`;
    const canonicalUrl = job.seoSettings?.canonicalUrl?.trim() || canonical;
    const ogTitle = job.seoSettings?.ogTitle?.trim() || title;
    const ogDescription = job.seoSettings?.ogDescription?.trim() || description;
    const images = job.seoSettings?.ogImageUrl ? [{ url: job.seoSettings.ogImageUrl }] : undefined;
    const keywords = job.seoSettings?.metaKeywords?.split(',').map((keyword) => keyword.trim()).filter(Boolean);
    return { title, description, ...(keywords?.length ? { keywords } : {}), alternates: { canonical: canonicalUrl }, openGraph: { type: 'website', title: ogTitle, description: ogDescription, url: canonicalUrl, siteName: 'PeoplePilot Careers', images }, twitter: { card: images ? 'summary_large_image' : 'summary', title: ogTitle, description: ogDescription, images }, robots: { index: true, follow: true } };
  } catch {
    return { title: 'Open position | PeoplePilot Careers', alternates: { canonical }, robots: { index: false, follow: false } };
  }
}

export default function PublicJobPage() { return <JobDetailClient />; }
