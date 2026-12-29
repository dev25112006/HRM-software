import { PayrollService } from './payroll.service';
import { PrismaService } from '../prisma/prisma.service';

describe('PayrollService employee tax declarations', () => {
  it('scopes the declaration lookup to the signed-in employee and tenant', async () => {
    const employeeProfile = {
      findFirst: jest.fn().mockResolvedValue({ id: 'employee-1' }),
    };
    const employeePayrollPrivateDetails = {
      findUnique: jest.fn().mockResolvedValue(null),
    };
    const service = new PayrollService({ employeeProfile, employeePayrollPrivateDetails } as unknown as PrismaService);
    const user = {
      sub: 'user-1', orgId: 'org-1', role: 'employee', permissions: [], iat: 1, exp: 2,
    } as const;

    await expect(service.getMyTaxDeclaration(user)).resolves.toEqual({
      taxRegime: null,
      previousEmployerTaxableSalary: null,
      previousEmployerTds: null,
      annualProjectedTaxableIncome: null,
      declared80C: null,
      declared80D: null,
      annualRentPaid: null,
      housingLoanInterest: null,
    });
    expect(employeeProfile.findFirst).toHaveBeenCalledWith({
      where: { userId: 'user-1', organizationId: 'org-1', deletedAt: null },
      select: { id: true },
    });
    expect(employeePayrollPrivateDetails.findUnique).toHaveBeenCalledWith({
      where: { employeeProfileId_organizationId: { employeeProfileId: 'employee-1', organizationId: 'org-1' } },
      select: { encryptedDetails: true },
    });
  });
});
