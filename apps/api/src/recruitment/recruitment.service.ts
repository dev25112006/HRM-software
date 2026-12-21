import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { JwtPayload } from '../auth/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { DocumentStorage } from '../documents/document-storage';
import { EmployeeLifecycleService } from '../employee-lifecycle/employee-lifecycle.service';
import { EmailService } from '../email/email.service';
import {
  CandidateQueryDto,
  CreateApplicationDto,
  CreateCandidateDto,
  CreateInterviewFeedbackDto,
  CreateJobOfferDto,
  CreateJobOpeningDto,
  InterviewQueryDto,
  JobQueryDto,
  LinkOfferEmployeeDto,
  ScheduleInterviewDto,
  UpdateCandidateDto,
  UpdateInterviewDto,
  UpdateJobOpeningDto,
  UpdateOfferDto,
  UpdateStageDto,
} from './dtos';

const TRANSITIONS: Record<string, readonly string[]> = {
  APPLIED: ['SCREENING', 'REJECTED', 'WITHDRAWN'],
  SCREENING: ['SHORTLISTED', 'REJECTED', 'WITHDRAWN'],
  SHORTLISTED: ['INTERVIEW', 'REJECTED', 'WITHDRAWN'],
  INTERVIEW: ['SELECTED', 'REJECTED', 'WITHDRAWN'],
  SELECTED: ['OFFER_RELEASED', 'REJECTED', 'WITHDRAWN'],
  OFFER_RELEASED: ['REJECTED', 'WITHDRAWN'],
  HIRED: [],
  REJECTED: [],
  WITHDRAWN: [],
};

type Tx = Prisma.TransactionClient;

@Injectable()
export class RecruitmentService {
  constructor(private readonly prisma: PrismaService, @Optional() private readonly documentStorage?: DocumentStorage, @Optional() private readonly lifecycle?: EmployeeLifecycleService, @Optional() private readonly email?: EmailService) {}

  private requirePublicationManager(user: JwtPayload) {
    if (!['org_admin', 'hr_manager'].includes(user.role ?? '') || !user.permissions?.includes('recruitment.manage.job-openings')) throw new ForbiddenException('Only authorized organization administrators and HR managers can manage job publication');
  }

  private publicJobUrl(organizationSlug: string, jobSlug: string) {
    let baseUrl = process.env.PUBLIC_APP_URL?.trim();
    if (!baseUrl && process.env.NODE_ENV !== 'production') baseUrl = 'http://localhost:3000';
    if (!baseUrl) throw new BadRequestException('PUBLIC_APP_URL must be configured before publishing public jobs');
    return `${baseUrl.replace(/\/$/, '')}/jobs/${encodeURIComponent(organizationSlug)}/${encodeURIComponent(jobSlug)}`;
  }

  private getOrgId(user: JwtPayload): string {
    if (!user.orgId) throw new ForbiddenException('No organization context');
    return user.orgId;
  }

  private async audit(
    tx: Tx,
    user: JwtPayload,
    action: string,
    entityType: string,
    entityId: string,
    oldValues?: Prisma.InputJsonValue,
    newValues?: Prisma.InputJsonValue,
  ) {
    await tx.auditLog.create({
      data: {
        userId: user.sub,
        organizationId: user.orgId,
        action,
        entityType,
        entityId,
        oldValues,
        newValues,
      },
    });
  }

  private async validateOpeningRelations(
    tx: Tx,
    orgId: string,
    departmentId?: string | null,
    designationId?: string | null,
  ) {
    if (departmentId) {
      const department = await tx.department.findFirst({
        where: { id: departmentId, organizationId: orgId, deletedAt: null },
        select: { id: true },
      });
      if (!department) throw new BadRequestException('Department not found in organization');
    }
    if (designationId) {
      const designation = await tx.designation.findFirst({
        where: { id: designationId, organizationId: orgId, deletedAt: null },
        select: { id: true },
      });
      if (!designation) throw new BadRequestException('Designation not found in organization');
    }
  }

  async dashboard(user: JwtPayload) {
    const organizationId = this.getOrgId(user);
    const now = new Date();
    const [totalJobs, activeJobs, totalCandidates, totalApplications, pendingApplications, totalInterviews, upcomingInterviews, pendingOffers] =
      await Promise.all([
        this.prisma.jobOpening.count({ where: { organizationId, isArchived: false } }),
        this.prisma.jobOpening.count({ where: { organizationId, isArchived: false, status: 'ACTIVE' } }),
        this.prisma.candidate.count({ where: { organizationId, isActive: true, deletedAt: null } }),
        this.prisma.jobApplication.count({ where: { organizationId } }),
        this.prisma.jobApplication.count({ where: { organizationId, stage: 'APPLIED' } }),
        this.prisma.interview.count({ where: { organizationId } }),
        this.prisma.interview.count({
          where: { organizationId, status: 'SCHEDULED', scheduledAt: { gte: now } },
        }),
        this.prisma.jobOffer.count({ where: { organizationId, status: 'PENDING' } }),
      ]);

    return {
      jobs: { total: totalJobs, active: activeJobs },
      candidates: { total: totalCandidates },
      applications: { total: totalApplications, pending: pendingApplications },
      interviews: { total: totalInterviews, upcoming: upcomingInterviews },
      offers: { pending: pendingOffers },
    };
  }

  async createJobOpening(user: JwtPayload, dto: CreateJobOpeningDto) {
    const organizationId = this.getOrgId(user);
    return this.prisma.$transaction(async (tx) => {
      await this.validateOpeningRelations(tx, organizationId, dto.departmentId, dto.designationId);
      if (dto.salaryMinimum != null && dto.salaryMaximum != null && dto.salaryMinimum > dto.salaryMaximum) throw new BadRequestException('Salary minimum must not exceed the maximum');
      const opening = await tx.jobOpening.create({
        data: {
          organizationId,
          title: dto.title.trim(),
          slug: `${dto.title.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-')}-${randomUUID().slice(0, 8)}`,
          description: dto.description,
          location: dto.location,
          departmentId: dto.departmentId,
          designationId: dto.designationId,
          vacancyCount: dto.vacancyCount ?? 1,
          hireBy: dto.hireBy ? new Date(dto.hireBy) : undefined,
          status: dto.status ?? 'PENDING',
          isPublished: false,
          publicationStatus: 'DRAFT',
          publicVisible: dto.publicVisible ?? true,
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
          responsibilities: dto.responsibilities,
          requirements: dto.requirements,
          qualifications: dto.qualifications,
          skills: dto.skills ?? [],
          employmentType: dto.employmentType as any,
          salaryVisible: dto.salaryVisible ?? false,
          salaryMinimum: dto.salaryMinimum,
          salaryMaximum: dto.salaryMaximum,
          salaryCurrency: dto.salaryCurrency ?? 'USD',
        },
      });
      await this.audit(tx, user, 'recruitment.job-opening.create', 'JobOpening', opening.id, undefined, {
        title: opening.title,
        status: opening.status,
      });
      return opening;
    });
  }

  async findJobOpenings(user: JwtPayload, query: JobQueryDto) {
    const organizationId = this.getOrgId(user);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.JobOpeningWhereInput = {
      organizationId,
      ...(query.isPublished !== undefined ? { isPublished: query.isPublished } : {}),
      ...(query.isArchived !== undefined ? { isArchived: query.isArchived } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search.trim(), mode: 'insensitive' } },
              { description: { contains: query.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.jobOpening.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          department: { select: { id: true, name: true } },
          designation: { select: { id: true, name: true } },
          organization: { select: { slug: true } },
        },
      }),
      this.prisma.jobOpening.count({ where }),
    ]);
    return { items: items.map(({ organization, ...opening }) => ({ ...opening, ...(opening.publicationStatus === 'PUBLISHED' ? { publicUrl: this.publicJobUrl(organization.slug, opening.slug) } : {}) })), total, page, pageSize };
  }

  async findJobOpening(user: JwtPayload, id: string) {
    const organizationId = this.getOrgId(user);
    const opening = await this.prisma.jobOpening.findFirst({
      where: { id, organizationId },
      include: {
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
        applications: {
          where: { organizationId },
          include: { candidate: { select: { id: true, firstName: true, lastName: true } } },
        },
      },
    });
    if (!opening) throw new NotFoundException('Job opening not found');
    return opening;
  }

  async updateJobOpening(user: JwtPayload, id: string, dto: UpdateJobOpeningDto) {
    const organizationId = this.getOrgId(user);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.jobOpening.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundException('Job opening not found');
      const salaryMinimum = dto.salaryMinimum ?? (existing.salaryMinimum == null ? undefined : Number(existing.salaryMinimum));
      const salaryMaximum = dto.salaryMaximum ?? (existing.salaryMaximum == null ? undefined : Number(existing.salaryMaximum));
      if (salaryMinimum != null && salaryMaximum != null && salaryMinimum > salaryMaximum) throw new BadRequestException('Salary minimum must not exceed the maximum');
      await this.validateOpeningRelations(
        tx,
        organizationId,
        dto.departmentId ?? existing.departmentId,
        dto.designationId ?? existing.designationId,
      );
      const updated = await tx.jobOpening.update({
        where: { id },
        data: {
          title: dto.title?.trim(),
          description: dto.description,
          location: dto.location,
          departmentId: dto.departmentId,
          designationId: dto.designationId,
          vacancyCount: dto.vacancyCount,
          hireBy: dto.hireBy ? new Date(dto.hireBy) : undefined,
          status: dto.status,
          publicVisible: dto.publicVisible,
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
          responsibilities: dto.responsibilities,
          requirements: dto.requirements,
          qualifications: dto.qualifications,
          skills: dto.skills,
          employmentType: dto.employmentType as any,
          salaryVisible: dto.salaryVisible,
          salaryMinimum: dto.salaryMinimum,
          salaryMaximum: dto.salaryMaximum,
          salaryCurrency: dto.salaryCurrency,
        },
      });
      await this.audit(tx, user, 'recruitment.job-opening.update', 'JobOpening', id, {
        status: existing.status,
      }, {
        status: updated.status,
      });
      return updated;
    });
  }

  async deleteJobOpening(user: JwtPayload, id: string) {
    const organizationId = this.getOrgId(user);
    const existing = await this.prisma.jobOpening.findFirst({ where: { id, organizationId } });
    if (!existing) throw new NotFoundException('Job opening not found');
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.jobOpening.update({ where: { id }, data: { isArchived: true, isPublished: false, publicationStatus: 'ARCHIVED' } });
      await this.audit(tx, user, 'recruitment.job-opening.archive', 'JobOpening', id, {
        isArchived: existing.isArchived,
      }, {
        isArchived: true,
      });
      return updated;
    });
  }

  async publishJobOpening(user: JwtPayload, id: string) {
    this.requirePublicationManager(user);
    const organizationId = this.getOrgId(user);
    return this.prisma.$transaction(async (tx) => {
      const opening = await tx.jobOpening.findFirst({ where: { id, organizationId, isArchived: false } });
      if (!opening) throw new NotFoundException('Job opening not found');
      if (!opening.title.trim() || !opening.description?.trim()) throw new BadRequestException('Add a job description before publishing');
      if (opening.expiresAt && opening.expiresAt <= new Date()) throw new BadRequestException('An expired job cannot be published');
      const organization = await tx.organization.findFirst({ where: { id: organizationId, status: 'ACTIVE', deletedAt: null }, select: { id: true, slug: true } });
      if (!organization) throw new BadRequestException('Only active organizations can publish jobs');
      const publicUrl = this.publicJobUrl(organization.slug, opening.slug);
      const updated = await tx.jobOpening.update({ where: { id }, data: { publicationStatus: 'PUBLISHED', isPublished: true, status: 'ACTIVE', publishedAt: opening.publishedAt ?? new Date() } });
      await this.audit(tx, user, 'recruitment.job-opening.publish', 'JobOpening', id, { publicationStatus: opening.publicationStatus }, { publicationStatus: 'PUBLISHED' });
      return { ...updated, publicUrl };
    });
  }

  async unpublishJobOpening(user: JwtPayload, id: string) {
    this.requirePublicationManager(user);
    const organizationId = this.getOrgId(user);
    return this.prisma.$transaction(async (tx) => {
      const opening = await tx.jobOpening.findFirst({ where: { id, organizationId, isArchived: false } });
      if (!opening) throw new NotFoundException('Job opening not found');
      const updated = await tx.jobOpening.update({ where: { id }, data: { publicationStatus: 'DRAFT', isPublished: false } });
      await this.audit(tx, user, 'recruitment.job-opening.unpublish', 'JobOpening', id, { publicationStatus: opening.publicationStatus }, { publicationStatus: 'DRAFT' });
      return updated;
    });
  }

  async closeJobOpening(user: JwtPayload, id: string) {
    this.requirePublicationManager(user);
    const organizationId = this.getOrgId(user);
    return this.prisma.$transaction(async (tx) => {
      const opening = await tx.jobOpening.findFirst({ where: { id, organizationId, isArchived: false } });
      if (!opening) throw new NotFoundException('Job opening not found');
      const updated = await tx.jobOpening.update({ where: { id }, data: { publicationStatus: 'CLOSED', isPublished: false, status: 'CLOSED' } });
      await this.audit(tx, user, 'recruitment.job-opening.close', 'JobOpening', id, { publicationStatus: opening.publicationStatus }, { publicationStatus: 'CLOSED' });
      return updated;
    });
  }

  async publicAnalytics(user: JwtPayload) {
    const organizationId = this.getOrgId(user);
    const jobs = await this.prisma.jobOpening.findMany({ where: { organizationId }, select: { id: true, title: true, publicationStatus: true } });
    const [events, applications] = await Promise.all([
      this.prisma.publicJobEvent.groupBy({ by: ['jobOpeningId', 'eventType'], where: { organizationId }, _count: { _all: true } }),
      this.prisma.jobApplication.groupBy({ by: ['jobOpeningId'], where: { organizationId, stage: { not: 'WITHDRAWN' } }, _count: { _all: true } }),
    ]);
    return jobs.map((job) => {
      const count = (type: string) => events.find((event) => event.jobOpeningId === job.id && event.eventType === type)?._count._all ?? 0;
      const views = count('VIEW');
      const submissions = applications.find((item) => item.jobOpeningId === job.id)?._count._all ?? 0;
      return { jobOpeningId: job.id, title: job.title, publicationStatus: job.publicationStatus, views, applyClicks: count('APPLY_CLICK'), formStarts: count('APPLICATION_START'), submissions, conversionRate: views ? Math.round((submissions / views) * 10000) / 100 : 0 };
    });
  }

  async applicationResume(user: JwtPayload, applicationId: string) {
    const organizationId = this.getOrgId(user);
    const application = await this.prisma.jobApplication.findFirst({ where: { id: applicationId, organizationId }, select: { resumeKey: true, resumeMimeType: true, resumeFilename: true, candidate: { select: { resumeKey: true, resumeMimeType: true, firstName: true, lastName: true } } } });
    const key = application?.resumeKey ?? application?.candidate.resumeKey;
    const mimeType = application?.resumeMimeType ?? application?.candidate.resumeMimeType;
    const filename = application?.resumeFilename ?? `${application?.candidate.firstName ?? 'candidate'}-${application?.candidate.lastName ?? ''}-resume`;
    if (!key || !mimeType) throw new NotFoundException('Resume not found');
    if (!this.documentStorage) throw new NotFoundException('Resume storage is unavailable');
    return { data: await this.documentStorage.read(key), mimeType, filename };
  }

  async createCandidate(user: JwtPayload, dto: CreateCandidateDto) {
    const organizationId = this.getOrgId(user);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const candidate = await tx.candidate.create({
          data: {
            organizationId,
            firstName: dto.firstName.trim(),
            lastName: dto.lastName.trim(),
            email: dto.email.trim().toLowerCase(),
            phone: dto.phone,
            source: dto.source,
            sourceReference: dto.sourceReference,
            currentTitle: dto.currentTitle,
            currentCompany: dto.currentCompany,
            currentSalary: dto.currentSalary,
            experienceYears: dto.experienceYears,
            noticePeriod: dto.noticePeriod,
            skills: dto.skills ?? [],
            education: dto.education as Prisma.InputJsonValue | undefined,
          },
        });
        await this.audit(tx, user, 'recruitment.candidate.create', 'Candidate', candidate.id, undefined, {
          id: candidate.id,
          isActive: candidate.isActive,
        });
        return candidate;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A candidate with this email already exists');
      }
      throw error;
    }
  }

  async findCandidates(user: JwtPayload, query: CandidateQueryDto) {
    const organizationId = this.getOrgId(user);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.CandidateWhereInput = {
      organizationId,
      deletedAt: null,
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.search
        ? {
            OR: [
              { firstName: { contains: query.search.trim(), mode: 'insensitive' } },
              { lastName: { contains: query.search.trim(), mode: 'insensitive' } },
              { email: { contains: query.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.candidate.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.candidate.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  async findCandidate(user: JwtPayload, id: string) {
    const organizationId = this.getOrgId(user);
    const candidate = await this.prisma.candidate.findFirst({
      where: { id, organizationId, deletedAt: null },
      include: {
        applications: {
          where: { organizationId },
          include: { jobOpening: { select: { id: true, title: true, status: true } } },
        },
      },
    });
    if (!candidate) throw new NotFoundException('Candidate not found');
    return candidate;
  }

  async updateCandidate(user: JwtPayload, id: string, dto: UpdateCandidateDto) {
    const organizationId = this.getOrgId(user);
    const existing = await this.prisma.candidate.findFirst({
      where: { id, organizationId, deletedAt: null },
      select: { id: true, isActive: true, email: true },
    });
    if (!existing) throw new NotFoundException('Candidate not found');
    if (dto.email && dto.email.trim().toLowerCase() !== existing.email) {
      const acceptedOfferCount = await this.prisma.jobOffer.count({
        where: { organizationId, candidateId: id, status: 'ACCEPTED' },
      });
      if (acceptedOfferCount > 0) {
        throw new ConflictException('Candidate email cannot change after an offer has been accepted');
      }
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const candidate = await tx.candidate.update({
          where: { id },
          data: {
            firstName: dto.firstName?.trim(),
            lastName: dto.lastName?.trim(),
            email: dto.email?.trim().toLowerCase(),
            phone: dto.phone,
            source: dto.source,
            sourceReference: dto.sourceReference,
            currentTitle: dto.currentTitle,
            currentCompany: dto.currentCompany,
            currentSalary: dto.currentSalary,
            experienceYears: dto.experienceYears,
            noticePeriod: dto.noticePeriod,
            skills: dto.skills,
            education: dto.education as Prisma.InputJsonValue | undefined,
            isActive: dto.isActive,
          },
        });
        await this.audit(tx, user, 'recruitment.candidate.update', 'Candidate', id, {
          isActive: existing.isActive,
        }, {
          isActive: candidate.isActive,
        });
        return candidate;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A candidate with this email already exists');
      }
      throw error;
    }
  }

  async deleteCandidate(user: JwtPayload, id: string) {
    const organizationId = this.getOrgId(user);
    const existing = await this.prisma.candidate.findFirst({
      where: { id, organizationId, deletedAt: null },
      select: { id: true, isActive: true },
    });
    if (!existing) throw new NotFoundException('Candidate not found');
    return this.prisma.$transaction(async (tx) => {
      const candidate = await tx.candidate.update({
        where: { id },
        data: { isActive: false, deletedAt: new Date() },
      });
      await this.audit(tx, user, 'recruitment.candidate.archive', 'Candidate', id, {
        isActive: existing.isActive,
      }, {
        isActive: false,
      });
      return candidate;
    });
  }

  async createApplication(user: JwtPayload, dto: CreateApplicationDto) {
    const organizationId = this.getOrgId(user);
    const [candidate, opening] = await Promise.all([
      this.prisma.candidate.findFirst({
        where: { id: dto.candidateId, organizationId, deletedAt: null, isActive: true },
        select: { id: true },
      }),
      this.prisma.jobOpening.findFirst({
        where: { id: dto.jobOpeningId, organizationId, isArchived: false, status: { not: 'CLOSED' } },
        select: { id: true },
      }),
    ]);
    if (!candidate) throw new NotFoundException('Candidate not found');
    if (!opening) throw new NotFoundException('Open job not found');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const application = await tx.jobApplication.create({
          data: {
            organizationId,
            candidateId: candidate.id,
            jobOpeningId: opening.id,
            recruiterId: user.sub,
            notes: dto.notes,
            stage: 'APPLIED',
            movedAt: new Date(),
          },
        });
        await tx.jobApplicationStageHistory.create({
          data: {
            organizationId,
            applicationId: application.id,
            fromStage: null,
            toStage: 'APPLIED',
            changedById: user.sub,
          },
        });
        await this.audit(tx, user, 'recruitment.application.create', 'JobApplication', application.id, undefined, {
          stage: 'APPLIED',
          jobOpeningId: opening.id,
        });
        return application;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Candidate already has an application for this job');
      }
      throw error;
    }
  }

  async findApplications(user: JwtPayload, jobOpeningId?: string, stage?: string) {
    const organizationId = this.getOrgId(user);
    if (jobOpeningId) {
      const opening = await this.prisma.jobOpening.findFirst({
        where: { id: jobOpeningId, organizationId },
        select: { id: true },
      });
      if (!opening) throw new NotFoundException('Job opening not found');
    }
    const applications = await this.prisma.jobApplication.findMany({
      where: { organizationId, ...(jobOpeningId ? { jobOpeningId } : {}), ...(stage ? { stage } : {}) },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true, organizationId: true, candidateId: true, jobOpeningId: true, stage: true, appliedAt: true, movedAt: true, recruiterId: true, rejectionReason: true, notes: true, coverLetter: true, source: true, sourceReference: true, utmMedium: true, utmCampaign: true, consentAt: true, referenceNumber: true, resumeKey: true,
        candidate: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, currentLocation: true, currentEmploymentStatus: true, portfolioUrl: true, linkedInUrl: true, currentTitle: true, currentCompany: true, experienceYears: true, noticePeriod: true, skills: true, resumeKey: true } },
        jobOpening: { select: { id: true, title: true, status: true } },
        stageHistory: { orderBy: { createdAt: 'asc' } },
      },
    });
    return applications.map(({ resumeKey, candidate, ...application }) => {
      const { resumeKey: candidateResumeKey, ...safeCandidate } = candidate;
      return { ...application, candidate: safeCandidate, hasResume: Boolean(resumeKey || candidateResumeKey) };
    });
  }

  async updateApplicationStage(user: JwtPayload, id: string, dto: UpdateStageDto) {
    const organizationId = this.getOrgId(user);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.jobApplication.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundException('Application not found');
      if (!TRANSITIONS[existing.stage]?.includes(dto.stage)) {
        throw new BadRequestException(`Invalid application transition from ${existing.stage} to ${dto.stage}`);
      }
      if (dto.stage === 'REJECTED' && !dto.rejectionReason?.trim()) {
        throw new BadRequestException('A rejection reason is required');
      }
      const transition = await tx.jobApplication.updateMany({
        where: { id, organizationId, stage: existing.stage },
        data: {
          stage: dto.stage,
          movedAt: new Date(),
          recruiterId: user.sub,
          rejectionReason: dto.stage === 'REJECTED' ? dto.rejectionReason!.trim() : undefined,
          notes: dto.notes,
        },
      });
      if (transition.count !== 1) {
        throw new ConflictException('Application stage changed concurrently; reload and try again');
      }
      await tx.jobApplicationStageHistory.create({
        data: {
          organizationId,
          applicationId: id,
          fromStage: existing.stage,
          toStage: dto.stage,
          changedById: user.sub,
        },
      });
      await this.audit(tx, user, 'recruitment.application.stage', 'JobApplication', id, {
        stage: existing.stage,
      }, {
        stage: dto.stage,
      });
      return tx.jobApplication.findFirst({ where: { id, organizationId } });
    });
  }

  async scheduleInterview(user: JwtPayload, dto: ScheduleInterviewDto) {
    const organizationId = this.getOrgId(user);
    const application = await this.prisma.jobApplication.findFirst({
      where: { id: dto.applicationId, organizationId },
      select: { id: true, candidateId: true, jobOpeningId: true },
    });
    if (!application) throw new NotFoundException('Application not found');
    const applicationState = await this.prisma.jobApplication.findFirst({
      where: { id: application.id, organizationId },
      select: { stage: true },
    });
    if (!applicationState || !['SHORTLISTED', 'INTERVIEW'].includes(applicationState.stage)) {
      throw new ConflictException('Interviews may only be scheduled for shortlisted or interviewing applications');
    }
    if (dto.mode === 'video') {
      try { const meeting = new URL(dto.locationOrLink ?? ''); if (meeting.protocol !== 'https:') throw new Error(); }
      catch { throw new BadRequestException('A valid HTTPS meeting URL is required for a video interview invitation'); }
    }
    if (dto.mode === 'in-person' && !dto.locationOrLink?.trim()) throw new BadRequestException('Interview location is required for an in-person interview invitation');
    if (dto.interviewerIds?.length) {
      if (dto.interviewerIds.length !== new Set(dto.interviewerIds).size) {
        throw new BadRequestException('Interviewer IDs must be unique');
      }
      const memberCount = await this.prisma.organizationMembership.count({
        where: {
          organizationId,
          isActive: true,
          userId: { in: dto.interviewerIds },
        },
      });
      if (memberCount !== new Set(dto.interviewerIds).size) {
        throw new BadRequestException('Every interviewer must be an active organization member');
      }
    }
    return this.prisma.$transaction(async (tx) => {
      const interview = await tx.interview.create({
        data: {
          organizationId,
          jobOpeningId: application.jobOpeningId,
          applicationId: application.id,
          candidateId: application.candidateId,
          title: dto.title.trim(),
          description: dto.description,
          round: dto.round ?? 1,
          scheduledAt: new Date(dto.scheduledAt),
          mode: dto.mode,
          locationOrLink: dto.locationOrLink ?? '',
          interviewerIds: dto.interviewerIds ?? [],
          status: 'SCHEDULED',
        },
      });
      if (this.email) {
        const [candidate, job, organization, interviewers] = await Promise.all([
          tx.candidate.findFirst({ where: { id: application.candidateId, organizationId }, select: { firstName: true, lastName: true, email: true } }),
          tx.jobOpening.findFirst({ where: { id: application.jobOpeningId, organizationId }, select: { title: true } }),
          tx.organization.findUnique({ where: { id: organizationId }, select: { name: true, email: true } }),
          tx.user.findMany({ where: { id: { in: dto.interviewerIds ?? [] } }, select: { firstName: true, lastName: true } }),
        ]);
        if (!candidate?.email || !job?.title) throw new BadRequestException('Candidate email and job title are required before an interview invitation can be sent');
        const scheduledAt = interview.scheduledAt;
        await this.email.enqueue(tx, { organizationId, recipient: candidate.email, category: 'RECRUITMENT_INTERVIEW', templateKey: 'interview_invitation', idempotencyKey: `interview:${interview.id}:scheduled:${scheduledAt.toISOString()}`, relatedEntityType: 'Interview', relatedEntityId: interview.id, data: { companyName: organization?.name ?? 'your organization', supportEmail: organization?.email ?? '', candidateName: `${candidate.firstName} ${candidate.lastName}`, jobTitle: job.title, interviewDate: scheduledAt.toISOString().slice(0, 10), interviewTime: scheduledAt.toISOString().slice(11, 16), timeZone: 'UTC', mode: interview.mode, meetingUrl: interview.mode === 'video' ? interview.locationOrLink : '', location: interview.mode === 'in-person' ? interview.locationOrLink : '', interviewer: interviewers[0] ? `${interviewers[0].firstName} ${interviewers[0].lastName}` : 'Hiring team', instructions: interview.description ?? '' } });
      }
      await this.audit(tx, user, 'recruitment.interview.schedule', 'Interview', interview.id, undefined, {
        applicationId: application.id,
        scheduledAt: interview.scheduledAt.toISOString(),
      });
      const currentApplication = await tx.jobApplication.findFirst({
        where: { id: application.id, organizationId },
        select: { id: true, stage: true },
      });
      if (currentApplication?.stage === 'SHORTLISTED') {
        const transition = await tx.jobApplication.updateMany({
          where: { id: application.id, organizationId, stage: 'SHORTLISTED' },
          data: { stage: 'INTERVIEW', movedAt: new Date(), recruiterId: user.sub },
        });
        if (transition.count !== 1) {
          throw new ConflictException('Application stage changed concurrently; interview was not scheduled');
        }
        await tx.jobApplicationStageHistory.create({
          data: {
            organizationId,
            applicationId: application.id,
            fromStage: currentApplication.stage,
            toStage: 'INTERVIEW',
            changedById: user.sub,
          },
        });
      }
      return interview;
    });
  }

  async findInterviews(user: JwtPayload, query: InterviewQueryDto) {
    const organizationId = this.getOrgId(user);
    return this.prisma.interview.findMany({
      where: {
        organizationId,
        ...(query.status ? { status: query.status } : {}),
        ...(query.applicationId ? { applicationId: query.applicationId } : {}),
      },
      skip: ((query.page ?? 1) - 1) * (query.pageSize ?? 20),
      take: query.pageSize ?? 20,
      orderBy: { scheduledAt: 'asc' },
      include: {
        candidate: { select: { id: true, firstName: true, lastName: true } },
        jobOpening: { select: { id: true, title: true } },
        feedbackEntries: {
          where: { organizationId },
          include: { rater: { select: { id: true, firstName: true, lastName: true } } },
        },
      },
    });
  }

  async updateInterview(user: JwtPayload, id: string, dto: UpdateInterviewDto) {
    const organizationId = this.getOrgId(user);
    const existing = await this.prisma.interview.findFirst({ where: { id, organizationId } });
    if (!existing) throw new NotFoundException('Interview not found');
    if (existing.status !== 'SCHEDULED') {
      throw new ConflictException('Completed or cancelled interviews cannot be changed');
    }
    return this.prisma.$transaction(async (tx) => {
      const interview = await tx.interview.update({
        where: { id },
        data: {
          title: dto.title?.trim(),
          description: dto.description,
          round: dto.round,
          scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : undefined,
          mode: dto.mode,
          locationOrLink: dto.locationOrLink,
          interviewerIds: dto.interviewerIds,
          status: dto.status,
        },
      });
      await this.audit(tx, user, 'recruitment.interview.update', 'Interview', id, {
        status: existing.status,
      }, {
        status: interview.status,
      });
      const cancelled = dto.status === 'CANCELLED' && existing.status !== 'CANCELLED';
      const rescheduled = Boolean(dto.scheduledAt && new Date(dto.scheduledAt).getTime() !== existing.scheduledAt.getTime());
      if (this.email && (cancelled || rescheduled)) {
        const [candidate, job, organization, interviewers] = await Promise.all([
          tx.candidate.findFirst({ where: { id: interview.candidateId!, organizationId }, select: { firstName: true, lastName: true, email: true } }),
          interview.jobOpeningId ? tx.jobOpening.findFirst({ where: { id: interview.jobOpeningId, organizationId }, select: { title: true } }) : null,
          tx.organization.findUnique({ where: { id: organizationId }, select: { name: true, email: true } }),
          tx.user.findMany({ where: { id: { in: interview.interviewerIds } }, select: { firstName: true, lastName: true } }),
        ]);
        if (!candidate?.email || !job?.title) throw new BadRequestException('Candidate email and job title are required before an interview notice can be sent');
        if (rescheduled && interview.mode === 'video') { try { const meeting = new URL(interview.locationOrLink); if (meeting.protocol !== 'https:') throw new Error(); } catch { throw new BadRequestException('A valid HTTPS meeting URL is required to reschedule a video interview'); } }
        if (rescheduled && interview.mode === 'in-person' && !interview.locationOrLink.trim()) throw new BadRequestException('Interview location is required to reschedule an in-person interview');
        const key = cancelled ? `interview:${interview.id}:cancelled:${interview.updatedAt.toISOString()}` : `interview:${interview.id}:rescheduled:${interview.scheduledAt.toISOString()}`;
        await this.email.enqueue(tx, { organizationId, recipient: candidate.email, category: 'RECRUITMENT_INTERVIEW', templateKey: cancelled ? 'interview_cancelled' : 'interview_rescheduled', idempotencyKey: key, relatedEntityType: 'Interview', relatedEntityId: interview.id, data: { companyName: organization?.name ?? 'your organization', supportEmail: organization?.email ?? '', candidateName: `${candidate.firstName} ${candidate.lastName}`, jobTitle: job.title, interviewDate: interview.scheduledAt.toISOString().slice(0, 10), interviewTime: interview.scheduledAt.toISOString().slice(11, 16), timeZone: 'UTC', mode: interview.mode, meetingUrl: interview.mode === 'video' ? interview.locationOrLink : '', location: interview.mode === 'in-person' ? interview.locationOrLink : '', interviewer: interviewers[0] ? `${interviewers[0].firstName} ${interviewers[0].lastName}` : 'Hiring team', instructions: interview.description ?? '' } });
      }
      return interview;
    });
  }

  async addInterviewFeedback(user: JwtPayload, id: string, dto: CreateInterviewFeedbackDto) {
    const organizationId = this.getOrgId(user);
    const interview = await this.prisma.interview.findFirst({
      where: { id, organizationId },
      select: { id: true, interviewerIds: true },
    });
    if (!interview) throw new NotFoundException('Interview not found');
    if (!interview.interviewerIds.includes(user.sub) && !user.permissions.includes('recruitment.manage.interviews')) {
      throw new ForbiddenException('Only an assigned interviewer may submit feedback');
    }
    return this.prisma.$transaction(async (tx) => {
      const feedback = await tx.interviewFeedback.create({
        data: {
          organizationId,
          interviewId: id,
          raterId: user.sub,
          rating: dto.rating,
          feedback: dto.feedback,
          strengths: dto.strengths,
          areasForImprovement: dto.areasForImprovement,
          results: dto.results,
        },
      });
      await this.audit(tx, user, 'recruitment.interview.feedback', 'InterviewFeedback', feedback.id, undefined, {
        interviewId: id,
        rating: feedback.rating,
      });
      return feedback;
    });
  }

  async createJobOffer(user: JwtPayload, dto: CreateJobOfferDto) {
    const organizationId = this.getOrgId(user);
    const candidate = await this.prisma.candidate.findFirst({
      where: { id: dto.candidateId, organizationId, isActive: true, deletedAt: null },
      select: { id: true },
    });
    if (!candidate) throw new NotFoundException('Candidate not found');
    if (dto.jobOpeningId) {
      const opening = await this.prisma.jobOpening.findFirst({
        where: { id: dto.jobOpeningId, organizationId, isArchived: false },
        select: { id: true },
      });
      if (!opening) throw new NotFoundException('Job opening not found');
    }
    const existingOffer = await this.prisma.jobOffer.findFirst({
      where: {
        organizationId,
        candidateId: candidate.id,
        jobOpeningId: dto.jobOpeningId ?? null,
        status: { in: ['PENDING', 'ACCEPTED'] },
      },
      select: { id: true },
    });
    if (existingOffer) throw new ConflictException('An active offer already exists for this candidate and opening');
    const joiningDate = new Date(dto.joiningDate);
    const expiryDate = new Date(dto.expiryDate);
    const salary = new Prisma.Decimal(dto.salary);
    if (salary.lessThanOrEqualTo(0)) throw new BadRequestException('Offer salary must be greater than zero');
    if (expiryDate <= new Date() || expiryDate >= joiningDate) {
      throw new BadRequestException('Offer expiry must be in the future and before the joining date');
    }
    const offer = await this.prisma.$transaction(async (tx) => {
      let selectedApplicationId: string | undefined;
      if (dto.jobOpeningId) {
        const selectedApplication = await tx.jobApplication.findFirst({
          where: {
            organizationId,
            candidateId: candidate.id,
            jobOpeningId: dto.jobOpeningId,
            stage: 'SELECTED',
          },
          select: { id: true, stage: true },
        });
        const otherApplication = await tx.jobApplication.findFirst({
          where: {
            organizationId,
            candidateId: candidate.id,
            jobOpeningId: dto.jobOpeningId,
            stage: { not: 'SELECTED' },
          },
          select: { id: true },
        });
        if (otherApplication && !selectedApplication) {
          throw new ConflictException('Application must be in SELECTED stage before creating an offer');
        }
        selectedApplicationId = selectedApplication?.id;
      }
      const created = await tx.jobOffer.create({
        data: {
          organizationId,
          candidateId: candidate.id,
          jobOpeningId: dto.jobOpeningId,
          designation: dto.designation.trim(),
          salary,
          joiningDate,
          expiryDate,
          status: 'PENDING',
        },
      });
      await this.audit(tx, user, 'recruitment.offer.create', 'JobOffer', created.id, undefined, {
        status: 'PENDING',
        candidateId: candidate.id,
        jobOpeningId: dto.jobOpeningId ?? null,
      });
      if (selectedApplicationId) {
        const transition = await tx.jobApplication.updateMany({
          where: { id: selectedApplicationId, organizationId, stage: 'SELECTED' },
          data: { stage: 'OFFER_RELEASED', movedAt: new Date(), recruiterId: user.sub },
        });
        if (transition.count !== 1) {
          throw new ConflictException('Application stage changed concurrently; offer was not created');
        }
        await tx.jobApplicationStageHistory.create({
          data: {
            organizationId,
            applicationId: selectedApplicationId,
            fromStage: 'SELECTED',
            toStage: 'OFFER_RELEASED',
            changedById: user.sub,
          },
        });
      }
      return created;
    });
    return offer;
  }

  async findJobOffers(user: JwtPayload) {
    const organizationId = this.getOrgId(user);
    return this.prisma.jobOffer.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      include: { candidate: { select: { id: true, firstName: true, lastName: true, email: true } } },
    });
  }

  async updateJobOffer(user: JwtPayload, id: string, dto: UpdateOfferDto) {
    const organizationId = this.getOrgId(user);
    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.jobOffer.findFirst({
        where: { id, organizationId },
        include: { candidate: { select: { id: true, email: true } } },
      });
      if (!existing) throw new NotFoundException('Offer not found');
      if (existing.status !== 'PENDING') throw new ConflictException('Only pending offers may be updated');
      if (existing.expiryDate <= new Date() && dto.status === 'ACCEPTED') {
        throw new ConflictException('Expired offers cannot be accepted');
      }

      let linkedEmployeeProfileId: string | null = null;
      let linkedApplication: { id: string; stage: string } | null = null;
      if (dto.status === 'ACCEPTED') {
        if (existing.jobOpeningId) {
          linkedApplication = await tx.jobApplication.findFirst({
            where: {
              organizationId,
              candidateId: existing.candidateId,
              jobOpeningId: existing.jobOpeningId,
            },
            select: { id: true, stage: true },
          });
          if (linkedApplication && linkedApplication.stage !== 'OFFER_RELEASED') {
            throw new ConflictException('Application is no longer awaiting an offer decision');
          }
        }
        const matches = await tx.employeeProfile.findMany({
          where: {
            organizationId,
            deletedAt: null,
            user: { email: existing.candidate.email },
          },
          select: { id: true },
          take: 2,
        });
        if (matches.length > 1) throw new ConflictException('Candidate matches multiple employee profiles');
        linkedEmployeeProfileId = matches[0]?.id ?? null;
        if (linkedEmployeeProfileId) {
          const alreadyLinked = await tx.jobOffer.findFirst({
            where: {
              organizationId,
              linkedEmployeeProfileId,
              id: { not: id },
            },
            select: { id: true },
          });
          if (alreadyLinked) throw new ConflictException('Employee profile is already linked to another offer');
        }
      }

      const offerUpdate = await tx.jobOffer.updateMany({
        where: { id, organizationId, status: 'PENDING' },
        data: {
          status: dto.status,
          acceptedAt: dto.status === 'ACCEPTED' ? new Date() : undefined,
          rejectedAt: dto.status === 'REJECTED' ? new Date() : undefined,
          linkedEmployeeProfileId: linkedEmployeeProfileId ?? undefined,
        },
      });
      if (offerUpdate.count !== 1) {
        throw new ConflictException('Offer decision changed concurrently; reload and try again');
      }
      const updated = await tx.jobOffer.findFirst({ where: { id, organizationId } });
      if (!updated) throw new NotFoundException('Offer not found');
      if (dto.status === 'ACCEPTED' && linkedApplication) {
        const transition = await tx.jobApplication.updateMany({
          where: {
            id: linkedApplication.id,
            organizationId,
            stage: 'OFFER_RELEASED',
          },
          data: { stage: 'HIRED', movedAt: new Date(), recruiterId: user.sub },
        });
        if (transition.count !== 1) {
          throw new ConflictException('Application stage changed concurrently; offer decision was not saved');
        }
        await tx.jobApplicationStageHistory.create({
          data: {
            organizationId,
            applicationId: linkedApplication.id,
            fromStage: linkedApplication.stage,
            toStage: 'HIRED',
            changedById: user.sub,
          },
        });
      }
      await this.audit(tx, user, 'recruitment.offer.status', 'JobOffer', id, {
        status: existing.status,
      }, {
        status: updated.status,
        linkedEmployeeProfileId,
      });
      return {
        ...updated,
        onboardingRequired: dto.status === 'ACCEPTED' && !linkedEmployeeProfileId,
      };
    });
    if (dto.status === 'ACCEPTED' && result.linkedEmployeeProfileId && this.lifecycle) {
      const onboarding = await this.lifecycle.startOnboardingFromRecruitment(user, result.linkedEmployeeProfileId);
      return { ...result, onboardingCase: onboarding };
    }
    return result;
  }

  async findOfferEmployeeMatches(user: JwtPayload, id: string) {
    const organizationId = this.getOrgId(user);
    const offer = await this.prisma.jobOffer.findFirst({
      where: { id, organizationId, status: 'ACCEPTED', linkedEmployeeProfileId: null },
      include: { candidate: { select: { email: true } } },
    });
    if (!offer) throw new NotFoundException('Unlinked accepted offer not found');
    const matches = await this.prisma.employeeProfile.findMany({
      where: {
        organizationId,
        deletedAt: null,
        user: { email: offer.candidate.email },
      },
      select: {
        id: true,
        employeeId: true,
        user: { select: { firstName: true, lastName: true } },
      },
      take: 2,
    });
    if (matches.length > 1) throw new ConflictException('Candidate matches multiple employee profiles');
    return matches;
  }

  async linkOfferEmployee(user: JwtPayload, id: string, dto: LinkOfferEmployeeDto) {
    const organizationId = this.getOrgId(user);
    const result = await this.prisma.$transaction(async (tx) => {
      const offer = await tx.jobOffer.findFirst({
        where: { id, organizationId, status: 'ACCEPTED', linkedEmployeeProfileId: null },
        include: { candidate: { select: { email: true } } },
      });
      if (!offer) throw new NotFoundException('Unlinked accepted offer not found');
      const employee = await tx.employeeProfile.findFirst({
        where: {
          id: dto.employeeProfileId,
          organizationId,
          deletedAt: null,
          user: { email: offer.candidate.email },
        },
        select: { id: true },
      });
      if (!employee) {
        throw new BadRequestException('Employee profile must belong to this organization and match the candidate email');
      }
      const alreadyLinked = await tx.jobOffer.findFirst({
        where: {
          organizationId,
          linkedEmployeeProfileId: employee.id,
          id: { not: id },
        },
        select: { id: true },
      });
      if (alreadyLinked) throw new ConflictException('Employee profile is already linked to another offer');
      const linked = await tx.jobOffer.update({
        where: { id },
        data: { linkedEmployeeProfileId: employee.id },
      });
      await this.audit(tx, user, 'recruitment.offer.link-employee', 'JobOffer', id, undefined, {
        linkedEmployeeProfileId: employee.id,
      });
      return linked;
    });
    const onboarding = this.lifecycle
      ? await this.lifecycle.startOnboardingFromRecruitment(user, dto.employeeProfileId)
      : null;
    return { ...result, onboardingCase: onboarding };
  }
}
