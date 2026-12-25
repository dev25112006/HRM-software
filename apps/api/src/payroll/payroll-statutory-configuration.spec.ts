import { PayrollService } from './payroll.service';
import { PrismaService } from '../prisma/prisma.service';

describe('PayrollService statutory configuration', () => {
  const previousEncryptionKey = process.env.FILE_STORAGE_ENCRYPTION_KEY;

  beforeEach(() => {
    process.env.FILE_STORAGE_ENCRYPTION_KEY = '00'.repeat(32);
  });

  afterAll(() => {
    if (previousEncryptionKey === undefined) delete process.env.FILE_STORAGE_ENCRYPTION_KEY;
    else process.env.FILE_STORAGE_ENCRYPTION_KEY = previousEncryptionKey;
  });

  function setup() {
    let stored: Record<string, unknown> | null = null;
    const profileModel = {
      findUnique: jest.fn().mockImplementation(async () => stored),
      upsert: jest.fn().mockImplementation(async ({ create, update }: { create: Record<string, unknown>; update: Record<string, unknown> }) => {
        stored = { ...(stored ?? create), ...update, ...(stored ? {} : create), updatedAt: new Date('2026-12-25T00:00:00.000Z') };
        return { updatedAt: stored.updatedAt };
      }),
    };
    const auditLog = { create: jest.fn().mockResolvedValue({ id: 'audit-1' }) };
    const prisma = {
      organizationPayrollStatutoryProfile: profileModel,
      auditLog,
      $transaction: jest.fn().mockImplementation(async (callback: (tx: unknown) => unknown) => callback({ organizationPayrollStatutoryProfile: profileModel, auditLog })),
    };
    return { service: new PayrollService(prisma as unknown as PrismaService), profileModel, auditLog };
  }

  const user = { sub: 'admin-1', orgId: 'org-1', role: 'org_admin', permissions: [], iat: 1, exp: 2 } as const;

  it('saves and reloads a reasoned Uttar Pradesh PT non-applicability without enabling a deduction', async () => {
    const { service, profileModel, auditLog } = setup();
    const ptReason = 'Uttar Pradesh does not levy salaried employee Professional Tax.';
    const saved = await service.updateStatutoryConfiguration(user, {
      state: 'Uttar Pradesh', taxYear: '2026-27',
      pfApplicabilityStatus: 'UNVERIFIED', esiApplicabilityStatus: 'UNVERIFIED',
      professionTaxApplicabilityStatus: 'NOT_APPLICABLE', professionTaxApplicabilityReason: ptReason,
      tdsApplicabilityStatus: 'UNVERIFIED',
    });

    await expect(service.getStatutoryConfiguration(user)).resolves.toMatchObject({
      configured: true,
      configuration: {
        state: 'Uttar Pradesh', taxYear: '2026-27',
        pfApplicable: false, esiApplicable: false,
        professionTaxApplicable: false,
        professionTaxApplicabilityStatus: 'NOT_APPLICABLE',
        professionTaxApplicabilityReason: ptReason,
        tdsApplicable: false,
        pfEstablishmentConfigured: false,
        esiEstablishmentConfigured: false,
      },
    });
    expect(saved.configuration.professionTaxApplicable).toBe(false);
    expect(profileModel.upsert).toHaveBeenCalledTimes(1);
    expect(auditLog.create).toHaveBeenCalledTimes(1);
  });

  it('rejects not-applicable status without a reason before writing', async () => {
    const { service, profileModel } = setup();
    await expect(service.updateStatutoryConfiguration(user, {
      state: 'Uttar Pradesh', taxYear: '2026-27', professionTaxApplicabilityStatus: 'NOT_APPLICABLE',
    })).rejects.toThrow('A reason is required when profession tax is marked not applicable');
    expect(profileModel.upsert).not.toHaveBeenCalled();
  });

  it('does not allow applicable PF without an establishment code after recording evidence', async () => {
    const { service, profileModel } = setup();
    await expect(service.updateStatutoryConfiguration(user, {
      state: 'Uttar Pradesh', taxYear: '2026-27', pfApplicabilityStatus: 'APPLICABLE', pfApplicabilityReason: 'EPFO registration and employee membership checked against admin records',
    })).rejects.toThrow('PF establishment configuration is required when PF applies');
    expect(profileModel.upsert).not.toHaveBeenCalled();
  });
});
