import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PayrollService } from './payroll.service';
import { PrismaService } from '../prisma/prisma.service';

function harness(syntheticPayrollTestOnly = true) {
  const rows: Array<Record<string, unknown>> = [];
  const auditLog = { create: jest.fn().mockResolvedValue(undefined) };
  const ruleModel = {
    create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => { const row = { id: `rule-${rows.length + 1}`, ...data }; rows.push(row); return row; }),
    findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => rows.find((row) => row.id === where.id && row.organizationId === where.organizationId && (!where.status || row.status === where.status)) as never ?? null),
    findFirstOrThrow: jest.fn(async ({ where }: { where: Record<string, unknown> }) => rows.find((row) => row.id === where.id && row.organizationId === where.organizationId) as never),
    update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { const row = rows.find((item) => item.id === where.id)!; Object.assign(row, data); return row as never; }),
    updateMany: jest.fn(async ({ where, data }: { where: { id: string; status: string }; data: Record<string, unknown> }) => { const row = rows.find((item) => item.id === where.id && item.status === where.status); if (!row) return { count: 0 }; Object.assign(row, data); return { count: 1 }; }),
  };
  const tx = { payrollStatutoryRuleVersion: ruleModel, auditLog, $queryRaw: jest.fn().mockResolvedValue([{ id: 'org-test' }]) };
  const prisma = {
    organization: { findUnique: jest.fn().mockResolvedValue({ syntheticPayrollTestOnly }) },
    payrollStatutoryRuleVersion: ruleModel,
    $transaction: jest.fn(async (callback: (value: unknown) => Promise<unknown>) => callback(tx)),
  } as unknown as PrismaService;
  return { service: new PayrollService(prisma), rows, ruleModel, auditLog };
}

const admin = { sub: 'admin-1', orgId: 'org-test', role: 'org_admin', permissions: ['payroll.manage.salary', 'payroll.approve'] } as never;
const dto = { scheme: 'PF', jurisdiction: 'TEST-JURISDICTION', taxYear: 'TEST-YEAR', classification: 'SYNTHETIC_TEST_ONLY', effectiveFrom: '2026-04-01', effectiveTo: '2027-03-31', sourceUrl: 'synthetic fixture', rules: { wageCap: 100, employeeRate: 1, employerRate: 1 } } as never;

describe('statutory rule version workflow', () => {
  it('creates, submits, approves and activates an audited immutable version', async () => {
    const { service, rows, auditLog } = harness();
    const created = await service.createStatutoryRuleVersion(admin, dto);
    expect(created.status).toBe('DRAFT');
    await service.updateStatutoryRuleVersion(admin, created.id, { rules: { wageCap: 125, employeeRate: 1, employerRate: 1 } } as never);
    await service.submitStatutoryRuleVersion(admin, created.id);
    await service.approveStatutoryRuleVersion(admin, created.id);
    const activated = await service.activateStatutoryRuleVersion(admin, created.id);
    expect(activated.status).toBe('ACTIVE');
    expect(activated.createdById).toBe('admin-1');
    expect(activated.reviewedById).toBe('admin-1');
    expect(activated.activatedById).toBe('admin-1');
    expect(rows).toHaveLength(1);
    expect(auditLog.create).toHaveBeenCalledTimes(5);
    await expect(service.updateStatutoryRuleVersion(admin, created.id, { rules: { wageCap: 999 } } as never)).rejects.toBeInstanceOf(ConflictException);
  });

  it('blocks synthetic rule creation for an ordinary organization and non-admin workflow access', async () => {
    const { service } = harness(false);
    await expect(service.createStatutoryRuleVersion(admin, dto)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.createStatutoryRuleVersion({ ...admin, role: 'hr_manager' } as never, dto)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects an overlapping active version before activation', async () => {
    const { service, rows } = harness();
    const first = await service.createStatutoryRuleVersion(admin, dto);
    await service.submitStatutoryRuleVersion(admin, first.id);
    await service.approveStatutoryRuleVersion(admin, first.id);
    await service.activateStatutoryRuleVersion(admin, first.id);
    const second = await service.createStatutoryRuleVersion(admin, { ...dto, effectiveFrom: '2026-06-01' } as never);
    await service.submitStatutoryRuleVersion(admin, second.id);
    await service.approveStatutoryRuleVersion(admin, second.id);
    rows[0]!.status = 'ACTIVE';
    const findFirst = (service as unknown as { prisma: { payrollStatutoryRuleVersion: { findFirst: jest.Mock } } }).prisma.payrollStatutoryRuleVersion.findFirst;
    findFirst.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => where.status === 'ACTIVE' && where.id && where.id !== first.id ? { id: first.id } : rows.find((row) => row.id === where.id && row.organizationId === where.organizationId) ?? null);
    await expect(service.activateStatutoryRuleVersion(admin, second.id)).rejects.toBeInstanceOf(ConflictException);
  });
});
