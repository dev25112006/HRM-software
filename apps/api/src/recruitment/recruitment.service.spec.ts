import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { JwtPayload } from '../auth/crypto';
import { RecruitmentService } from './recruitment.service';

const user = {
  sub: 'user-1',
  email: 'recruiter@example.test',
  orgId: 'org-1',
  role: 'hr_manager',
  permissions: ['recruitment.manage.applications'],
  iat: 1,
  exp: 2,
} satisfies JwtPayload;

describe('RecruitmentService tenant boundaries and transitions', () => {
  it('returns paginated job openings for only the authenticated organization', async () => {
    const findMany = jest.fn().mockResolvedValue([{ id: 'job-1', organization: { slug: 'tenant-a' }, publicationStatus: 'DRAFT' }]);
    const count = jest.fn().mockResolvedValue(1);
    const prisma = {
      jobOpening: { findMany, count },
      $transaction: jest.fn((operations: unknown[]) => Promise.all(operations as Promise<unknown>[])),
    } as unknown as PrismaService;
    const service = new RecruitmentService(prisma);

    await expect(service.findJobOpenings(user, { page: 1, pageSize: 20, isArchived: false })).resolves.toEqual({
      items: [{ id: 'job-1', publicationStatus: 'DRAFT' }], total: 1, page: 1, pageSize: 20,
    });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-1', isArchived: false }), skip: 0, take: 20 }));
    expect(count).toHaveBeenCalledWith({ where: expect.objectContaining({ organizationId: 'org-1', isArchived: false }) });
  });

  it('creates a draft with the authenticated organization and safe defaults', async () => {
    const opening = { id: 'job-1', title: 'Engineer', organizationId: 'org-1', status: 'PENDING' };
    const tx = {
      department: { findFirst: jest.fn() },
      designation: { findFirst: jest.fn() },
      jobOpening: { create: jest.fn().mockResolvedValue(opening) },
      auditLog: { create: jest.fn().mockResolvedValue(undefined) },
    };
    const prisma = { $transaction: jest.fn((callback: (client: typeof tx) => unknown) => callback(tx)) } as unknown as PrismaService;
    const service = new RecruitmentService(prisma);

    await expect(service.createJobOpening(user, { title: ' Engineer ' })).resolves.toEqual(opening);
    expect(tx.jobOpening.create).toHaveBeenCalledWith({ data: expect.objectContaining({ organizationId: 'org-1', title: 'Engineer', status: 'PENDING', isPublished: false, publicationStatus: 'DRAFT', vacancyCount: 1 }) });
    expect(tx.auditLog.create).toHaveBeenCalled();
  });

  it('rejects publishing when the user lacks the job-opening management permission', async () => {
    const prisma = { $transaction: jest.fn() } as unknown as PrismaService;
    const service = new RecruitmentService(prisma);
    await expect(service.publishJobOpening(user, 'job-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('scopes candidate lookup to the authenticated organization', async () => {
    const prisma = {
      candidate: { findFirst: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;
    const service = new RecruitmentService(prisma);

    await expect(service.findCandidate(user, 'candidate-2')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.candidate.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'candidate-2', organizationId: 'org-1', deletedAt: null } }),
    );
  });

  it('does not create an application when the candidate is outside the organization', async () => {
    const prisma = {
      candidate: { findFirst: jest.fn().mockResolvedValue(null) },
      jobOpening: { findFirst: jest.fn().mockResolvedValue({ id: 'job-1' }) },
      $transaction: jest.fn(),
    } as unknown as PrismaService;
    const service = new RecruitmentService(prisma);

    await expect(service.createApplication(user, {
      candidateId: 'candidate-outside',
      jobOpeningId: 'job-1',
    })).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.candidate.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'candidate-outside', organizationId: 'org-1' }),
    }));
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects invalid pipeline transitions without writing or auditing', async () => {
    const tx = {
      jobApplication: {
        findFirst: jest.fn().mockResolvedValue({ id: 'application-1', stage: 'APPLIED' }),
        updateMany: jest.fn(),
      },
      jobApplicationStageHistory: { create: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) => callback(tx)),
    } as unknown as PrismaService;
    const service = new RecruitmentService(prisma);

    await expect(service.updateApplicationStage(user, 'application-1', { stage: 'HIRED' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(tx.jobApplication.findFirst).toHaveBeenCalledWith({
      where: { id: 'application-1', organizationId: 'org-1' },
    });
    expect(tx.jobApplication.updateMany).not.toHaveBeenCalled();
    expect(tx.jobApplicationStageHistory.create).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('does not overwrite a concurrent application stage change', async () => {
    const tx = {
      jobApplication: {
        findFirst: jest.fn().mockResolvedValue({ id: 'application-1', stage: 'APPLIED' }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      jobApplicationStageHistory: { create: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    } as unknown as PrismaService;
    const service = new RecruitmentService(prisma);

    await expect(service.updateApplicationStage(user, 'application-1', { stage: 'SCREENING' }))
      .rejects.toThrow('Application stage changed concurrently');
    expect(tx.jobApplication.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'application-1', organizationId: 'org-1', stage: 'APPLIED' },
    }));
    expect(tx.jobApplicationStageHistory.create).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('allows feedback from an assigned interviewer without broad interview-management permission', async () => {
    const feedback = { id: 'feedback-1', interviewId: 'interview-1', rating: 4 };
    const tx = {
      interviewFeedback: { create: jest.fn().mockResolvedValue(feedback) },
      auditLog: { create: jest.fn().mockResolvedValue(undefined) },
    };
    const prisma = {
      interview: {
        findFirst: jest.fn().mockResolvedValue({ id: 'interview-1', interviewerIds: [user.sub] }),
      },
      $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    } as unknown as PrismaService;
    const service = new RecruitmentService(prisma);

    await expect(service.addInterviewFeedback(user, 'interview-1', { rating: 4 })).resolves.toEqual(feedback);
    expect(tx.interviewFeedback.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ organizationId: 'org-1', interviewId: 'interview-1', raterId: user.sub }),
    }));
  });

  it('rejects feedback from a user who is neither an interviewer nor an interview manager', async () => {
    const tx = { interviewFeedback: { create: jest.fn() }, auditLog: { create: jest.fn() } };
    const prisma = {
      interview: {
        findFirst: jest.fn().mockResolvedValue({ id: 'interview-1', interviewerIds: ['another-user'] }),
      },
      $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    } as unknown as PrismaService;
    const service = new RecruitmentService(prisma);

    await expect(service.addInterviewFeedback(user, 'interview-1', { rating: 4 }))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.interviewFeedback.create).not.toHaveBeenCalled();
  });
});
