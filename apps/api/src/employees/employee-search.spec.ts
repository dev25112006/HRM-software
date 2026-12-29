import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { EmployeesService } from './employees.service';
import { QueryEmployeesDto } from './dto/query-employees.dto';
import { EmployeesController } from './employees.controller';
import { PERMISSIONS_KEY } from '../auth/decorators/permissions.decorator';

describe('employee search and filtered listing', () => {
  const admin = { sub: 'admin-1', orgId: 'org-a', role: 'org_admin' } as never;
  const makeService = (total = 0) => {
    const prisma = {
      employeeProfile: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(total),
      },
      $transaction: jest.fn((queries: [Promise<unknown>, Promise<unknown>]) => Promise.all(queries)),
    };
    return { service: new EmployeesService(prisma as never, {} as never), prisma };
  };

  it('searches name, employee code, email, department, designation and branch case-insensitively', async () => {
    const { service, prisma } = makeService();
    await service.findAll(admin, { search: '  Sa  ', page: 1, pageSize: 10 });
    const where = prisma.employeeProfile.findMany.mock.calls[0]![0].where;
    expect(where.OR).toEqual([
      { employeeId: { contains: 'Sa', mode: 'insensitive' } },
      { user: { firstName: { contains: 'Sa', mode: 'insensitive' } } },
      { user: { lastName: { contains: 'Sa', mode: 'insensitive' } } },
      { user: { email: { contains: 'Sa', mode: 'insensitive' } } },
      { department: { name: { contains: 'Sa', mode: 'insensitive' } } },
      { designation: { name: { contains: 'Sa', mode: 'insensitive' } } },
      { branch: { name: { contains: 'Sa', mode: 'insensitive' } } },
    ]);
    expect(where.organizationId).toBe('org-a');
    const selected = prisma.employeeProfile.findMany.mock.calls[0]![0].select;
    expect(selected).toMatchObject({ employeeId: true, user: { select: { firstName: true, lastName: true, email: true } } });
    expect(selected).not.toHaveProperty('dateOfBirth');
    expect(selected).not.toHaveProperty('profileDetails');
  });

  it('combines search and department/designation/branch/status filters before pagination', async () => {
    const { service, prisma } = makeService(23);
    const response = await service.findAll(admin, {
      search: 'EMP-4', departmentId: 'dept-a', designationId: 'des-a', branchId: 'branch-a',
      status: 'ACTIVE' as never, page: 2, pageSize: 10, sortBy: 'name', sortDir: 'asc',
    });
    const query = prisma.employeeProfile.findMany.mock.calls[0]![0];
    expect(query.where).toMatchObject({
      organizationId: 'org-a', deletedAt: null, departmentId: 'dept-a', designationId: 'des-a',
      branchId: 'branch-a', employmentStatus: 'ACTIVE',
      OR: [{ employeeId: { contains: 'EMP-4', mode: 'insensitive' } }, expect.any(Object), expect.any(Object), expect.any(Object), expect.any(Object), expect.any(Object), expect.any(Object)],
    });
    expect(query.skip).toBe(10);
    expect(query.take).toBe(10);
    expect(query.orderBy).toEqual([{ user: { firstName: 'asc' } }, { user: { lastName: 'asc' } }, { id: 'asc' }]);
    expect(response.meta).toEqual({ page: 2, pageSize: 10, total: 23, totalPages: 3 });
  });

  it('uses filtered counts for page totals and supports stable server-side sort direction', async () => {
    const { service, prisma } = makeService(11);
    const response = await service.findAll(admin, { departmentId: 'dept-a', page: 2, pageSize: 10, sortBy: 'hireDate', sortDir: 'desc' });
    expect(prisma.employeeProfile.count).toHaveBeenCalledWith({ where: expect.objectContaining({ organizationId: 'org-a', departmentId: 'dept-a' }) });
    expect(prisma.employeeProfile.findMany.mock.calls[0]![0].orderBy).toEqual([{ hireDate: 'desc' }, { id: 'asc' }]);
    expect(response.meta.totalPages).toBe(2);
  });

  it('keeps employee self-search scoped to their own profile and tenant', async () => {
    const { service, prisma } = makeService();
    await service.findAll({ sub: 'employee-user', orgId: 'org-a', role: 'employee' } as never, { search: 'alex', page: 1, pageSize: 10 });
    expect(prisma.employeeProfile.findMany.mock.calls[0]![0].where).toMatchObject({ organizationId: 'org-a', userId: 'employee-user' });
  });

  it('returns an empty page cleanly when filters have no matches', async () => {
    const { service } = makeService(0);
    await expect(service.findAll(admin, { search: 'missing', page: 1, pageSize: 10 })).resolves.toMatchObject({ data: [], meta: { total: 0, totalPages: 1 } });
  });

  it('rejects oversized search, invalid identifiers, invalid sort fields and page sizes', async () => {
    for (const input of [
      { search: 'x'.repeat(101) }, { departmentId: 'not-a-uuid' }, { branchId: 'not-a-uuid' }, { designationId: 'not-a-uuid' },
      { status: 'UNKNOWN' }, { sortBy: 'salary' }, { sortDir: 'sideways' }, { page: 0 }, { pageSize: 101 },
    ]) {
      const dto = plainToInstance(QueryEmployeesDto, input);
      expect(await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).not.toHaveLength(0);
    }
  });

  it('requires the existing employee view grant at the API endpoint', () => {
    expect(Reflect.getMetadata(PERMISSIONS_KEY, EmployeesController.prototype.findAll)).toEqual(['employees.view']);
  });
});
