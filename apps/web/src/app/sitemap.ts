import type { MetadataRoute } from 'next';

type SitemapJob = {
  slug: string;
  publishedAt?: string;
  organization: {
    slug: string;
  };
};

export const dynamic = 'force-dynamic';

const site = (
  process.env.NEXT_PUBLIC_APP_URL ??
  process.env.NEXT_PUBLIC_URL ??
  'http://localhost:3000'
).replace(/\/$/, '');

const apiHostPort = process.env.API_INTERNAL_HOSTPORT?.trim();

const api = apiHostPort
  ? `http://${apiHostPort}`
  : process.env.API_INTERNAL_URL?.trim() || 'http://127.0.0.1:4000';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticRoutes: MetadataRoute.Sitemap = [
    {
      url: `${site}/careers`,
      changeFrequency: 'hourly',
      priority: 0.8,
    },
  ];

  try {
    const response = await fetch(`${api}/public/jobs/sitemap`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) return staticRoutes;

    const jobs = (await response.json()) as SitemapJob[];

    if (!Array.isArray(jobs)) return staticRoutes;

    const jobRoutes: MetadataRoute.Sitemap = jobs
      .filter(
        (job) =>
          typeof job?.slug === 'string' &&
          typeof job?.organization?.slug === 'string',
      )
      .map((job) => {
        const publishedAt = job.publishedAt
          ? new Date(job.publishedAt)
          : undefined;

        return {
          url: `${site}/jobs/${encodeURIComponent(job.organization.slug)}/${encodeURIComponent(job.slug)}`,
          ...(publishedAt && !Number.isNaN(publishedAt.getTime())
            ? { lastModified: publishedAt }
            : {}),
          changeFrequency: 'weekly' as const,
          priority: 0.7,
        };
      });

    return [...staticRoutes, ...jobRoutes];
  } catch {
    return staticRoutes;
  }
}
