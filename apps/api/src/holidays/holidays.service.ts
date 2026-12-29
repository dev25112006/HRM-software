import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { parseCsv, renderCsv } from '../common/tabular-files';
import { UploadedFile } from '../common/uploaded-file';

type HolidayCreateInput = Prisma.OrganizationHolidayUncheckedCreateInput & { scopeKey: string };
type HolidayUpdateInput = Prisma.OrganizationHolidayUncheckedUpdateInput & { scopeKey: string };
import { JwtPayload } from '../auth/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { HolidayDto, HolidayQueryDto } from './holiday.dto';

@Injectable()
export class HolidaysService {
  constructor(private readonly prisma: PrismaService) {}

  private tenant(user: JwtPayload): string {
    if (!user.orgId) throw new ForbiddenException('Organization context is required');
    return user.orgId;
  }

  private parseDate(value: string): Date {
    const date = new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value.slice(0, 10)) throw new BadRequestException('Holiday date must be a valid calendar date');
    return date;
  }

  private async validateScope(organizationId: string, dto: HolidayDto) {
    if (dto.branchId && !await this.prisma.branch.findFirst({ where: { id: dto.branchId, organizationId, deletedAt: null }, select: { id: true } })) throw new BadRequestException('Branch must belong to this organization');
    if (dto.departmentId) {
      const department = await this.prisma.department.findFirst({ where: { id: dto.departmentId, organizationId, deletedAt: null }, select: { id: true, branchId: true } });
      if (!department) throw new BadRequestException('Department must belong to this organization');
      if (dto.branchId && department.branchId && department.branchId !== dto.branchId) throw new BadRequestException('Department does not belong to the selected branch');
    }
  }

  async list(user: JwtPayload, query: HolidayQueryDto) {
    const organizationId = this.tenant(user);
    if (query.from && query.to && query.from > query.to) throw new BadRequestException('Holiday range start must be before its end');
    return this.prisma.organizationHoliday.findMany({
      where: { organizationId, ...(query.status ? { status: query.status } : {}), ...(query.from || query.to ? { date: { ...(query.from ? { gte: this.parseDate(query.from) } : {}), ...(query.to ? { lte: this.parseDate(query.to) } : {}) } } : {}) },
      include: { branch: { select: { id: true, name: true } }, department: { select: { id: true, name: true } } },
      orderBy: [{ date: 'asc' }, { name: 'asc' }],
    });
  }

  private async assertUnique(organizationId: string, dto: HolidayDto, excludeId?: string) {
    const date = this.parseDate(dto.date);
    const scopeKey = this.scopeKey(dto, date);
    const duplicate = await this.prisma.organizationHoliday.findFirst({ where: {
      organizationId, date, name: { equals: dto.name.trim(), mode: 'insensitive' },
      branchId: dto.branchId ?? null, departmentId: dto.departmentId ?? null,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    }, select: { id: true } });
    if (duplicate) throw new ConflictException('A holiday with this name, date, and scope already exists');
    return { date, scopeKey };
  }

  private scopeKey(dto: HolidayDto, date = this.parseDate(dto.date)) {
    return createHash('sha256').update(`${dto.name.trim().toLocaleLowerCase()}|${date.toISOString().slice(0, 10)}|${dto.branchId ?? ''}|${dto.departmentId ?? ''}`).digest('hex');
  }

  async create(user: JwtPayload, dto: HolidayDto) {
    const organizationId = this.tenant(user);
    await this.validateScope(organizationId, dto);
    const { date, scopeKey } = await this.assertUnique(organizationId, dto);
    return this.prisma.$transaction(async (tx) => {
      const holiday = await tx.organizationHoliday.create({ data: {
        organizationId, name: dto.name.trim(), date, scopeKey, description: dto.description?.trim() || null,
        type: dto.type ?? 'PUBLIC', paid: dto.paid ?? true, status: dto.status ?? 'ACTIVE',
        branchId: dto.branchId ?? null, departmentId: dto.departmentId ?? null, createdById: user.sub,
      } as HolidayCreateInput });
      await tx.auditLog.create({ data: { organizationId, userId: user.sub, action: 'holiday.create', entityType: 'OrganizationHoliday', entityId: holiday.id, newValues: { name: holiday.name, date: holiday.date.toISOString().slice(0, 10), paid: holiday.paid } } });
      return holiday;
    });
  }

  async update(user: JwtPayload, id: string, dto: HolidayDto) {
    const organizationId = this.tenant(user);
    const current = await this.prisma.organizationHoliday.findFirst({ where: { id, organizationId } });
    if (!current) throw new NotFoundException('Holiday not found');
    await this.validateScope(organizationId, dto);
    const { date, scopeKey } = await this.assertUnique(organizationId, dto, id);
    return this.prisma.$transaction(async (tx) => {
      const holiday = await tx.organizationHoliday.update({ where: { id }, data: {
        name: dto.name.trim(), date, scopeKey, description: dto.description?.trim() || null,
        type: dto.type ?? current.type, paid: dto.paid ?? current.paid, status: dto.status ?? current.status,
        branchId: dto.branchId === undefined ? current.branchId : dto.branchId,
        departmentId: dto.departmentId === undefined ? current.departmentId : dto.departmentId,
      } as HolidayUpdateInput });
      await tx.auditLog.create({ data: { organizationId, userId: user.sub, action: 'holiday.update', entityType: 'OrganizationHoliday', entityId: id, oldValues: { name: current.name, date: current.date.toISOString().slice(0, 10), paid: current.paid }, newValues: { name: holiday.name, date: holiday.date.toISOString().slice(0, 10), paid: holiday.paid } } });
      return holiday;
    });
  }

  async remove(user: JwtPayload, id: string) {
    const organizationId = this.tenant(user);
    const current = await this.prisma.organizationHoliday.findFirst({ where: { id, organizationId }, select: { id: true, name: true, date: true } });
    if (!current) throw new NotFoundException('Holiday not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.organizationHoliday.delete({ where: { id } });
      await tx.auditLog.create({ data: { organizationId, userId: user.sub, action: 'holiday.delete', entityType: 'OrganizationHoliday', entityId: id, oldValues: { name: current.name, date: current.date.toISOString().slice(0, 10) } as Prisma.InputJsonValue } });
    });
    return { success: true };
  }

  template(): Buffer {
    return renderCsv({ headers: ['name', 'date', 'description', 'type', 'paid', 'status', 'branchId', 'departmentId'], rows: [['National Day', '2026-12-02', 'Optional notes', 'PUBLIC', 'true', 'ACTIVE', '', '']] });
  }

  private async parseImport(user: JwtPayload, file?: UploadedFile) {
    const organizationId = this.tenant(user);
    if (!file?.buffer?.length || file.buffer.length > 2 * 1024 * 1024) throw new BadRequestException('Select a CSV file no larger than 2 MB');
    if (!/\.csv$/i.test(file.originalname) || !['text/csv', 'application/vnd.ms-excel', 'text/plain'].includes(file.mimetype)) throw new BadRequestException('Upload a CSV file');
    const table = parseCsv(file.buffer.toString('utf8'));
    const headerIndex = new Map(table.headers.map((header, index) => [header.toLowerCase(), index]));
    for (const required of ['name', 'date']) if (!headerIndex.has(required)) throw new BadRequestException(`CSV is missing the required ${required} column`);
    const seen = new Set<string>();
    const rows = [] as Array<{ row: number; data?: HolidayDto; errors: string[]; valid: boolean }>;
    for (const [index, cells] of table.rows.entries()) {
      const value = (key: string) => cells[headerIndex.get(key) ?? -1]?.trim() ?? '';
      const errors: string[] = [];
      const name = value('name'), dateText = value('date');
      if (!name || name.length > 160) errors.push('Name is required and must be 160 characters or fewer.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) errors.push('Date must use YYYY-MM-DD format.');
      else { try { this.parseDate(dateText); } catch { errors.push('Date is not a valid calendar date.'); } }
      const type = value('type') || 'PUBLIC';
      if (!['PUBLIC', 'COMPANY', 'RELIGIOUS', 'OTHER'].includes(type)) errors.push('Type must be PUBLIC, COMPANY, RELIGIOUS, or OTHER.');
      const paidText = (value('paid') || 'true').toLowerCase();
      if (!['true', 'false', 'yes', 'no'].includes(paidText)) errors.push('Paid must be true or false.');
      const status = value('status') || 'ACTIVE';
      if (!['ACTIVE', 'INACTIVE'].includes(status)) errors.push('Status must be ACTIVE or INACTIVE.');
      const branchId = value('branchId') || null, departmentId = value('departmentId') || null;
      const dto: HolidayDto = { name, date: dateText, description: value('description') || null, type, paid: paidText === 'true' || paidText === 'yes', status: status as 'ACTIVE' | 'INACTIVE', branchId, departmentId };
      if (!errors.length) {
        try {
          await this.validateScope(organizationId, dto);
          const key = this.scopeKey(dto);
          if (seen.has(key)) errors.push('Duplicate holiday in this CSV file.');
          else {
            seen.add(key);
            try { await this.assertUnique(organizationId, dto); } catch (cause) { if (cause instanceof ConflictException) errors.push('Holiday already exists for this name, date, and scope.'); else throw cause; }
          }
        } catch (cause) { if (cause instanceof BadRequestException) errors.push(cause.message); else throw cause; }
      }
      rows.push({ row: index + 2, ...(errors.length ? {} : { data: dto }), errors, valid: errors.length === 0 });
    }
    return { rows, validCount: rows.filter((row) => row.valid).length, invalidCount: rows.filter((row) => !row.valid).length };
  }

  async previewImport(user: JwtPayload, file?: UploadedFile) { return this.parseImport(user, file); }

  async importCsv(user: JwtPayload, file?: UploadedFile) {
    const organizationId = this.tenant(user);
    const preview = await this.parseImport(user, file);
    const validRows = preview.rows.filter((row): row is typeof row & { data: HolidayDto } => Boolean(row.valid && row.data));
    const created = await this.prisma.$transaction(async (tx) => {
      const results = [];
      for (const row of validRows) {
        const date = this.parseDate(row.data.date);
        const scopeKey = this.scopeKey(row.data, date);
        results.push(await tx.organizationHoliday.create({ data: { organizationId, name: row.data.name.trim(), date, scopeKey, description: row.data.description?.trim() || null, type: row.data.type ?? 'PUBLIC', paid: row.data.paid ?? true, status: row.data.status ?? 'ACTIVE', branchId: row.data.branchId ?? null, departmentId: row.data.departmentId ?? null, createdById: user.sub } as HolidayCreateInput }));
      }
      if (results.length) await tx.auditLog.create({ data: { organizationId, userId: user.sub, action: 'holiday.csv_import', entityType: 'OrganizationHoliday', entityId: results[0]!.id, newValues: { createdCount: results.length, holidayIds: results.map(({ id }) => id) } } });
      return results;
    });
    return { createdCount: created.length, created, invalidRows: preview.rows.filter((row) => !row.valid) };
  }
}
