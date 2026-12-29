import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { EmploymentType } from '@prisma/client';
import { DocumentStorage } from '../documents/document-storage';
import { PublicJobApplicationDto, PublicJobEventDto, PublicJobQueryDto } from './public-recruitment.dto';
import { UploadedFile } from '../common/uploaded-file';

@Injectable()
export class PublicRecruitmentService {
  private readonly rate = new Map<string, { count: number; resetAt: number }>();
  constructor(private readonly prisma: PrismaService, private readonly documents: DocumentStorage) {}

  private limit(key: string, max: number, windowMs: number) {
    const now = Date.now();
    for (const [k, v] of this.rate) if (v.resetAt <= now) this.rate.delete(k);
    const entry = this.rate.get(key);
    if (!entry || entry.resetAt <= now) this.rate.set(key, { count: 1, resetAt: now + windowMs });
    else if (++entry.count > max) throw new HttpException('Too many requests. Please try again later.', HttpStatus.TOO_MANY_REQUESTS);
    if (this.rate.size > 10000) this.rate.clear();
  }

  private async publishedJob(orgSlug: string, jobSlug: string) {
    const job = await this.prisma.jobOpening.findFirst({
      where: { slug: jobSlug, organization: { slug: orgSlug, status: 'ACTIVE', deletedAt: null }, status: 'ACTIVE', isArchived: false, isPublished: true, publicVisible: true, publicationStatus: 'PUBLISHED', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      select: { id: true, organizationId: true, slug: true, title: true, description: true, responsibilities: true, requirements: true, qualifications: true, skills: true, employmentType: true, salaryVisible: true, salaryMinimum: true, salaryMaximum: true, salaryCurrency: true, location: true, vacancyCount: true, publishedAt: true, expiresAt: true, department: { select: { name: true } }, organization: { select: { slug: true, name: true } } },
    });
    if (!job) throw new NotFoundException('Job not found');
    return job;
  }

  async list(query: PublicJobQueryDto, ip: string) {
    this.limit(`list:${ip}`, 120, 60_000);
    const now = new Date();
    const where = {
      isArchived: false, isPublished: true, publicVisible: true, publicationStatus: 'PUBLISHED' as const, status: 'ACTIVE',
      organization: { status: 'ACTIVE' as const, deletedAt: null },
      ...(query.employmentType ? { employmentType: query.employmentType as EmploymentType } : {}),
      ...(query.department ? { department: { name: { contains: query.department, mode: 'insensitive' as const } } } : {}),
      ...(query.location ? { location: { contains: query.location, mode: 'insensitive' as const } } : {}),
      AND: [
        { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        ...(query.search ? [{ OR: [{ title: { contains: query.search.trim(), mode: 'insensitive' as const } }, { description: { contains: query.search.trim(), mode: 'insensitive' as const } }] }] : []),
      ],
    };
    const page = Math.max(1, query.page ?? 1); const pageSize = Math.min(50, Math.max(1, query.pageSize ?? 12));
    const [items, total] = await this.prisma.$transaction([
      this.prisma.jobOpening.findMany({ where, skip: (page - 1) * pageSize, take: pageSize, orderBy: { publishedAt: 'desc' }, select: { slug: true, title: true, description: true, location: true, employmentType: true, publishedAt: true, expiresAt: true, department: { select: { name: true } }, organization: { select: { slug: true, name: true } } } }),
      this.prisma.jobOpening.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  async sitemap(ip = 'unknown') {
    this.limit(`sitemap:${ip}`, 30, 60_000);
    return this.prisma.jobOpening.findMany({ where: { status: 'ACTIVE', isArchived: false, isPublished: true, publicVisible: true, publicationStatus: 'PUBLISHED', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }], organization: { status: 'ACTIVE', deletedAt: null } }, select: { slug: true, publishedAt: true, organization: { select: { slug: true } } }, take: 1000 });
  }

  async metadata(orgSlug: string, jobSlug: string) {
    const job = await this.publishedJob(orgSlug, jobSlug);
    const { id: _id, organizationId: _organizationId, ...publicJob } = job;
    const organization = await this.prisma.organization.findFirst({ where: { id: job.organizationId, status: 'ACTIVE', deletedAt: null }, select: { settings: true } });
    const stored = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings)
      ? organization.settings as Record<string, unknown> : {};
    const seo = stored.seoSettings && typeof stored.seoSettings === 'object' && !Array.isArray(stored.seoSettings)
      ? stored.seoSettings as Record<string, unknown> : {};
    return { ...publicJob, seoSettings: {
      metaTitle: typeof seo.metaTitle === 'string' ? seo.metaTitle : null,
      metaDescription: typeof seo.metaDescription === 'string' ? seo.metaDescription : null,
      canonicalUrl: typeof seo.canonicalUrl === 'string' ? seo.canonicalUrl : null,
      ogTitle: typeof seo.ogTitle === 'string' ? seo.ogTitle : null,
      ogDescription: typeof seo.ogDescription === 'string' ? seo.ogDescription : null,
      ogImageUrl: typeof seo.ogImageUrl === 'string' ? seo.ogImageUrl : null,
    } };
  }

  async detail(orgSlug: string, jobSlug: string, ip: string, utm: Pick<PublicJobEventDto, 'utmSource'|'utmMedium'|'utmCampaign'> = {}, authenticatedStaff = false) {
    const job = await this.publishedJob(orgSlug, jobSlug);
    if (!authenticatedStaff) {
      this.limit(`view:${ip}:${job.id}`, 60, 60_000);
      await this.prisma.publicJobEvent.create({ data: { organizationId: job.organizationId, jobOpeningId: job.id, eventType: 'VIEW', source: utm.utmSource, medium: utm.utmMedium, campaign: utm.utmCampaign } });
    }
    const { id: _id, organizationId: _organizationId, ...publicJob } = job;
    return publicJob;
  }

  async event(orgSlug: string, jobSlug: string, dto: PublicJobEventDto, ip: string) {
    const job = await this.publishedJob(orgSlug, jobSlug);
    this.limit(`event:${ip}:${job.id}`, 60, 60_000);
    await this.prisma.publicJobEvent.create({ data: { organizationId: job.organizationId, jobOpeningId: job.id, eventType: dto.eventType, source: dto.utmSource, medium: dto.utmMedium, campaign: dto.utmCampaign } });
    return { accepted: true };
  }

  async apply(orgSlug: string, jobSlug: string, dto: PublicJobApplicationDto, resume: UploadedFile | undefined, ip: string) {
    this.limit(`apply:${ip}:${orgSlug}:${jobSlug}`, 5, 60 * 60_000);
    if (dto.website?.trim()) return { accepted: true };
    if (!dto.consent) throw new BadRequestException('Consent is required to submit an application');
    const job = await this.publishedJob(orgSlug, jobSlug);
    const email = dto.email.trim().toLowerCase();
    let stored: Awaited<ReturnType<DocumentStorage['save']>> | undefined;
    if (resume) stored = await this.documents.save(resume, { organizationId: job.organizationId, category: 'recruitment-resumes' });
    const referenceNumber = `PP-${new Date().getUTCFullYear()}-${randomBytes(5).toString('hex').toUpperCase()}`;
    try {
      return await this.prisma.$transaction(async (tx) => {
        let candidate = await tx.candidate.findFirst({ where: { organizationId: job.organizationId, email, deletedAt: null } });
        if (!candidate) {
          candidate = await tx.candidate.create({ data: { organizationId: job.organizationId, firstName: dto.firstName.trim(), lastName: dto.lastName.trim(), email, phone: dto.phone.trim(), currentLocation: dto.currentLocation.trim(), currentEmploymentStatus: dto.currentEmploymentStatus, experienceYears: dto.experienceYears, portfolioUrl: dto.portfolioUrl, linkedInUrl: dto.linkedInUrl, source: dto.referralSource ?? 'CAREERS_PAGE', sourceReference: dto.utmSource, skills: [], ...(stored ? { resumeKey: stored.storageKey, resumeMimeType: stored.mimeType, resumeSizeBytes: stored.fileSize } : {}) } });
        }
        const application = await tx.jobApplication.create({ data: { organizationId: job.organizationId, candidateId: candidate.id, jobOpeningId: job.id, stage: 'APPLIED', movedAt: new Date(), coverLetter: dto.coverLetter?.trim(), source: 'CAREERS_PAGE', sourceReference: dto.utmSource, utmMedium: dto.utmMedium, utmCampaign: dto.utmCampaign, consentAt: new Date(), referenceNumber, ...(stored ? { resumeKey: stored.storageKey, resumeMimeType: stored.mimeType, resumeSizeBytes: stored.fileSize, resumeFilename: stored.originalFilename } : {}), stageHistory: { create: { fromStage: null, toStage: 'APPLIED', changedById: null } } }, select: { referenceNumber: true, appliedAt: true } });
        await tx.publicJobEvent.create({ data: { organizationId: job.organizationId, jobOpeningId: job.id, eventType: 'APPLICATION_SUBMISSION', source: dto.utmSource, medium: dto.utmMedium, campaign: dto.utmCampaign } });
        await tx.auditLog.create({ data: { organizationId: job.organizationId, userId: null, action: 'recruitment.public-application.submit', entityType: 'JobApplication', entityId: referenceNumber, newValues: { jobOpeningId: job.id, source: 'CAREERS_PAGE' } } });
        return { accepted: true, referenceNumber: application.referenceNumber, appliedAt: application.appliedAt };
      });
    } catch (error) {
      if (stored) await this.documents.remove(stored.storageKey);
      if ((error as { code?: string })?.code === 'P2002') throw new ConflictException('An application for this job already exists for this email address');
      throw error;
    }
  }
}
