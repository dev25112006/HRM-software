import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PayrollService } from './payroll.service';
import { Prisma } from '@prisma/client';

describe('payslip PDF access', () => {
  const user = { sub: 'employee-a', email: 'a@example.test', orgId: 'org-a', role: 'employee', permissions: [], iat: 1, exp: 2 };
  it('rejects an employee attempting to download a coworker payslip', async () => {
    const prisma = { payrollRecord: { findFirst: jest.fn().mockResolvedValue({ organizationId: 'org-a', payrollPeriod: { status: 'FINALIZED' }, employeeProfile: { user: { id: 'employee-b' } } }) } };
    await expect(new PayrollService(prisma as unknown as PrismaService).payslipPdf(user, 'record-id')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.payrollRecord.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'record-id', organizationId: 'org-a' } }));
  });
  it('does not create a PDF for another tenant record', async () => {
    const prisma = { payrollRecord: { findFirst: jest.fn().mockResolvedValue(null) } };
    await expect(new PayrollService(prisma as unknown as PrismaService).payslipPdf(user, 'foreign-record')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('generates and persists a private PDF when a finalized legacy record has no file reference', async () => {
    const periodStart = new Date('2026-11-01T00:00:00.000Z');
    const periodEnd = new Date('2026-11-30T00:00:00.000Z');
    const record = { id: 'record-1', organizationId: 'org-a', employeeProfileId: 'profile-a', payrollPeriod: { status: 'FINALIZED', startDate: periodStart, endDate: periodEnd }, employeeProfile: { user: { id: 'employee-a', firstName: 'Asha', lastName: 'Rao' }, department: null, designation: null }, organization: { name: 'Acme', email: null, settings: {} }, calculationDetails: { calendarDays: 30, components: [] }, unpaidDays: new Prisma.Decimal(0), basePay: new Prisma.Decimal(1000), grossEarnings: new Prisma.Decimal(1000), totalDeductions: new Prisma.Decimal(0), netPay: new Prisma.Decimal(1000), currency: 'USD' };
    const prisma = { payrollRecord: { findFirst: jest.fn().mockResolvedValue(record), update: jest.fn().mockResolvedValue({}) } };
    const storage = { save: jest.fn().mockResolvedValue({ storageKey: 'stored-payslip.enc' }) };
    const branding = { resolve: jest.fn().mockResolvedValue({ organizationId: 'org-a', name: 'Acme', addressLines: [] }) };
    const pdf = await new PayrollService(prisma as unknown as PrismaService, storage as never, undefined, branding as never).payslipPdf(user, 'record-1');
    expect(pdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(storage.save).toHaveBeenCalledWith(expect.objectContaining({ mimetype: 'application/pdf' }), { organizationId: 'org-a', ownerId: 'profile-a', category: 'payslips' });
    expect(branding.resolve).toHaveBeenCalledWith('org-a');
    expect(prisma.payrollRecord.update).toHaveBeenCalledWith({ where: { id: 'record-1' }, data: { payslipStorageKey: 'stored-payslip.enc' } });
  });

  it('regenerates a stored payslip when it predates the current organization branding', async () => {
    const periodStart = new Date('2026-11-01T00:00:00.000Z');
    const periodEnd = new Date('2026-11-30T00:00:00.000Z');
    const record = { id: 'record-2', organizationId: 'org-a', employeeProfileId: 'profile-a', payslipStorageKey: 'old-payslip.enc', payrollPeriod: { status: 'FINALIZED', startDate: periodStart, endDate: periodEnd }, employeeProfile: { user: { id: 'employee-a', firstName: 'Asha', lastName: 'Rao' }, employeeId: 'EMP-1', department: null, designation: null }, calculationDetails: { calendarDays: 30, components: [] }, unpaidDays: new Prisma.Decimal(0), basePay: new Prisma.Decimal(1000), grossEarnings: new Prisma.Decimal(1000), totalDeductions: new Prisma.Decimal(0), netPay: new Prisma.Decimal(1000), currency: 'USD' };
    const prisma = { payrollRecord: { findFirst: jest.fn().mockResolvedValue(record), update: jest.fn().mockResolvedValue({}) } };
    const storage = { read: jest.fn().mockResolvedValue(Buffer.from('%PDF-1.4\nold')), save: jest.fn().mockResolvedValue({ storageKey: 'current-payslip.enc' }) };
    const branding = { resolve: jest.fn().mockResolvedValue({ organizationId: 'org-a', name: 'Acme', addressLines: [] }) };

    const pdf = await new PayrollService(prisma as unknown as PrismaService, storage as never, undefined, branding as never).payslipPdf(user, 'record-2');

    expect(pdf.toString('ascii')).toContain('%PeoplePilotBranding:');
    expect(storage.read).toHaveBeenCalledWith('old-payslip.enc');
    expect(storage.save).toHaveBeenCalledWith(expect.objectContaining({ mimetype: 'application/pdf' }), { organizationId: 'org-a', ownerId: 'profile-a', category: 'payslips' });
    expect(prisma.payrollRecord.update).toHaveBeenCalledWith({ where: { id: 'record-2' }, data: { payslipStorageKey: 'current-payslip.enc' } });
  });
});

describe('employee payroll self-service access', () => {
  const employee = { sub: 'employee-a', email: 'a@example.test', orgId: 'org-a', role: 'employee', permissions: [], iat: 1, exp: 2 };

  it('resolves the profile from the authenticated identity and scopes records to that profile and organization', async () => {
    const prisma = {
      employeeProfile: { findFirst: jest.fn().mockResolvedValue({ id: 'profile-a' }) },
      payrollRecord: { findMany: jest.fn().mockResolvedValue([{ id: 'record-a', calculationDetails: { private: true } }]) },
      tenantSubscription: { findUnique: jest.fn().mockResolvedValue(null) },
    };

    const records = await new PayrollService(prisma as unknown as PrismaService).findMyPayrollRecords(employee);

    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledWith({
      where: { organizationId: 'org-a', userId: 'employee-a', deletedAt: null },
      select: { id: true },
    });
    expect(prisma.payrollRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        organizationId: 'org-a',
        employeeProfileId: 'profile-a',
        payrollPeriod: { is: { status: 'FINALIZED' } },
      },
    }));
    expect(records).toEqual([{ id: 'record-a', payslipDetailLevel: 'STANDARD' }]);
  });

  it('returns an explicit not-found error when the authenticated employee has no profile mapping', async () => {
    const prisma = {
      employeeProfile: { findFirst: jest.fn().mockResolvedValue(null) },
      payrollRecord: { findMany: jest.fn() },
    };

    await expect(new PayrollService(prisma as unknown as PrismaService).findMyPayrollRecords(employee))
      .rejects.toThrow('Employee profile not found');
    expect(prisma.payrollRecord.findMany).not.toHaveBeenCalled();
  });

  it('denies employees access to another employee record but permits payroll-view managers', async () => {
    const record = {
      id: 'record-a',
      payrollPeriod: { id: 'period-a', startDate: new Date('2026-11-01T00:00:00.000Z'), endDate: new Date('2026-11-30T00:00:00.000Z'), status: 'FINALIZED' },
      employeeProfile: { id: 'profile-b', employeeId: 'EMP-B', userId: 'employee-b', user: { firstName: 'B', lastName: 'Employee' } },
    };
    const prisma = { payrollRecord: { findFirst: jest.fn().mockResolvedValue(record) } };
    const service = new PayrollService(prisma as unknown as PrismaService);

    await expect(service.findPayrollRecord(employee, 'record-a')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.payrollRecord.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'record-a', organizationId: 'org-a' },
    }));
    await expect(service.findPayrollRecord({ ...employee, role: 'hr_manager' }, 'record-a'))
      .rejects.toBeInstanceOf(ForbiddenException);

    await expect(service.findPayrollRecord({ ...employee, role: 'hr_manager', permissions: ['payroll.view'] }, 'record-a'))
      .resolves.toMatchObject({ id: 'record-a' });
  });

  it('does not disclose records from another organization, even to payroll-view managers', async () => {
    const prisma = { payrollRecord: { findFirst: jest.fn().mockResolvedValue(null) } };
    const manager = { ...employee, role: 'org_admin', permissions: ['payroll.view'] };

    await expect(new PayrollService(prisma as unknown as PrismaService).findPayrollRecord(manager, 'foreign-record'))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.payrollRecord.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'foreign-record', organizationId: 'org-a' },
    }));
  });
});
