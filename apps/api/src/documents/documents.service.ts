import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { JwtPayload } from '../auth/crypto';
import { UploadedFile } from '../common/uploaded-file';
import { PrismaService } from '../prisma/prisma.service';
import { DocumentStorage } from './document-storage';
import { CreateDocumentTypeDto, DocumentCategory, EmployeeDocumentQueryDto, ReviewDocumentDto, UpdateDocumentTypeDto, UpsertDocumentRequirementDto, UploadDocumentDto } from './documents.dto';

type Db = PrismaService | Prisma.TransactionClient;
type MemberRow = { roleKey: string; permissions: string[] };
type EmployeeRow = { id: string; employeeId: string; userId: string; organizationId: string; firstName: string; lastName: string; email: string; departmentId: string | null; departmentName: string | null; designationId: string | null; designationName: string | null; employmentType: string };
type TypeRow = { employeeProfileId?: string; id: string; key: string; name: string; category: DocumentCategory; description: string | null; isSensitive: boolean; employeeCanUpload: boolean; requiresExpiry: boolean; isActive: boolean; isRequired: boolean };
type VersionRow = { employeeProfileId?: string; documentId: string; documentTypeId: string; versionId: string; version: number; status: string; originalFilename: string; mimeType: string; fileSize: number; expiryDate: Date | null; uploadedAt: Date; uploaderFirstName: string; uploaderLastName: string; reviewerRemarks: string | null };
type UploadContext = { id: string; employeeProfileId: string; documentTypeId: string; currentVersionNumber: number; currentStatus: string | null };

const DEFAULT_TYPES: Array<{ key: string; name: string; category: DocumentCategory; sensitive?: boolean; employeeUpload?: boolean; requiresExpiry?: boolean }> = [
  { key: 'aadhaar', name: 'Aadhaar Card', category: 'PERSONAL', sensitive: true }, { key: 'pan', name: 'PAN Card', category: 'PERSONAL', sensitive: true },
  { key: 'passport', name: 'Passport', category: 'PERSONAL', sensitive: true, requiresExpiry: true }, { key: 'voter-id', name: 'Voter ID', category: 'PERSONAL', sensitive: true },
  { key: 'driving-licence', name: 'Driving Licence', category: 'PERSONAL', sensitive: true, requiresExpiry: true }, { key: 'passport-photo', name: 'Passport-size Photograph', category: 'PERSONAL' },
  { key: 'address-proof', name: 'Address Proof', category: 'PERSONAL', sensitive: true }, { key: 'resume', name: 'Resume / CV', category: 'PROFESSIONAL' },
  { key: 'experience-letter', name: 'Previous Employment Experience Letter', category: 'PROFESSIONAL' }, { key: 'relieving-letter', name: 'Relieving Letter', category: 'PROFESSIONAL' },
  { key: 'previous-salary-slips', name: 'Previous Salary Slips', category: 'PROFESSIONAL', sensitive: true }, { key: 'previous-offer-letter', name: 'Offer Letter from Previous Employer', category: 'PROFESSIONAL', sensitive: true },
  { key: 'experience-certificate', name: 'Experience Certificate', category: 'PROFESSIONAL' }, { key: 'class-10-certificate', name: '10th Marksheet / Certificate', category: 'EDUCATIONAL' },
  { key: 'class-12-certificate', name: '12th Marksheet / Certificate', category: 'EDUCATIONAL' }, { key: 'graduation-degree', name: 'Graduation Marksheet / Degree', category: 'EDUCATIONAL' },
  { key: 'post-graduation', name: 'Post-Graduation Certificate', category: 'EDUCATIONAL' }, { key: 'other-education', name: 'Other Educational Certificates', category: 'EDUCATIONAL' },
  { key: 'company-offer', name: 'Current Company Offer Letter', category: 'EMPLOYMENT', employeeUpload: false }, { key: 'appointment-letter', name: 'Appointment Letter', category: 'EMPLOYMENT', employeeUpload: false },
  { key: 'joining-letter', name: 'Joining Letter', category: 'EMPLOYMENT', employeeUpload: false }, { key: 'employment-agreement', name: 'Signed Employment Agreement', category: 'EMPLOYMENT', sensitive: true, employeeUpload: false },
  { key: 'nda', name: 'NDA / Confidentiality Agreement', category: 'EMPLOYMENT', sensitive: true, employeeUpload: false }, { key: 'employee-declaration', name: 'Employee Declaration', category: 'EMPLOYMENT' },
  { key: 'emergency-contact', name: 'Emergency Contact Details', category: 'EMPLOYMENT', sensitive: true }, { key: 'bank-cheque', name: 'Bank Passbook / Cancelled Cheque', category: 'BANKING_PAYROLL', sensitive: true },
  { key: 'bank-proof', name: 'Bank Account Proof', category: 'BANKING_PAYROLL', sensitive: true }, { key: 'other-payroll', name: 'Other Payroll-related Documents', category: 'BANKING_PAYROLL', sensitive: true },
  { key: 'medical-fitness', name: 'Medical Fitness Certificate', category: 'OTHER', sensitive: true, requiresExpiry: true }, { key: 'training-certificate', name: 'Training Certificate', category: 'OTHER' },
  { key: 'professional-certification', name: 'Professional Certification', category: 'OTHER', requiresExpiry: true }, { key: 'other-document', name: 'Other Documents', category: 'OTHER' },
];
const PROFESSIONAL_DOCUMENT_KEYS = new Set(['resume', 'aadhaar']);

@Injectable()
export class DocumentsService {
  constructor(private readonly prisma: PrismaService, private readonly storage: DocumentStorage) {}

  private query<T>(db: Db, sql: Prisma.Sql): Promise<T[]> { return db.$queryRaw<T[]>(sql); }
  private execute(db: Db, sql: Prisma.Sql): Promise<number> { return db.$executeRaw(sql); }

  private async authorize(user: JwtPayload, permission: string): Promise<{ organizationId: string; roleKey: string; permissions: string[] }> {
    if (!user.orgId) throw new ForbiddenException('Organization context is required');
    const rows = await this.query<MemberRow>(this.prisma, Prisma.sql`
      SELECT r."key" AS "roleKey", COALESCE(array_agg(p."key") FILTER (WHERE p."key" IS NOT NULL), ARRAY[]::text[]) AS "permissions"
      FROM "OrganizationMembership" m JOIN "Role" r ON r."id" = m."roleId" AND r."organizationId" = m."organizationId"
      LEFT JOIN "RolePermission" rp ON rp."roleId" = r."id" LEFT JOIN "Permission" p ON p."id" = rp."permissionId"
      JOIN "Organization" o ON o."id" = m."organizationId"
      WHERE m."userId" = ${user.sub} AND m."organizationId" = ${user.orgId} AND m."isActive" = TRUE AND o."deletedAt" IS NULL
      GROUP BY r."key"`);
    const member = rows[0];
    if (!member) throw new ForbiddenException('No active organization membership');
    if (member.roleKey !== 'org_admin' && !member.permissions.includes(permission)) throw new ForbiddenException(`Missing ${permission} permission`);
    return { organizationId: user.orgId, roleKey: member.roleKey, permissions: member.permissions };
  }

  private async authorizeSelfOrManager(user: JwtPayload) {
    try { return await this.authorize(user, 'documents.self'); }
    catch (error) {
      if (!(error instanceof ForbiddenException)) throw error;
      return this.authorize(user, 'documents.view');
    }
  }

  private async ensureDefaultTypes(organizationId: string): Promise<void> {
    const values = DEFAULT_TYPES.map((type) => Prisma.sql`(${randomUUID()}, ${organizationId}, ${type.key}, ${type.name}, ${type.category}::"DocumentCategory", ${type.sensitive ?? false}, ${type.employeeUpload ?? true}, ${type.requiresExpiry ?? false}, NOW())`);
    await this.execute(this.prisma, Prisma.sql`
      INSERT INTO "DocumentType" ("id", "organizationId", "key", "name", "category", "isSensitive", "employeeCanUpload", "requiresExpiry", "updatedAt")
      VALUES ${Prisma.join(values)} ON CONFLICT ("organizationId", "key") DO NOTHING`);
  }

  private async employee(user: JwtPayload, employeeProfileId?: string): Promise<EmployeeRow> {
    if (!user.orgId) throw new ForbiddenException('Organization context is required');
    const rows = await this.query<EmployeeRow>(this.prisma, employeeProfileId
      ? Prisma.sql`SELECT ep."id", ep."employeeId", ep."userId", ep."organizationId", u."firstName", u."lastName", u."email", ep."departmentId", d."name" AS "departmentName", ep."designationId", g."name" AS "designationName", ep."employmentType"::text AS "employmentType" FROM "EmployeeProfile" ep JOIN "User" u ON u."id" = ep."userId" LEFT JOIN "Department" d ON d."id" = ep."departmentId" AND d."organizationId" = ep."organizationId" LEFT JOIN "Designation" g ON g."id" = ep."designationId" AND g."organizationId" = ep."organizationId" WHERE ep."id" = ${employeeProfileId} AND ep."organizationId" = ${user.orgId} AND ep."deletedAt" IS NULL`
      : Prisma.sql`SELECT ep."id", ep."employeeId", ep."userId", ep."organizationId", u."firstName", u."lastName", u."email", ep."departmentId", d."name" AS "departmentName", ep."designationId", g."name" AS "designationName", ep."employmentType"::text AS "employmentType" FROM "EmployeeProfile" ep JOIN "User" u ON u."id" = ep."userId" LEFT JOIN "Department" d ON d."id" = ep."departmentId" AND d."organizationId" = ep."organizationId" LEFT JOIN "Designation" g ON g."id" = ep."designationId" AND g."organizationId" = ep."organizationId" JOIN "OrganizationMembership" m ON m."userId" = ep."userId" AND m."organizationId" = ep."organizationId" AND m."isActive" = TRUE WHERE ep."userId" = ${user.sub} AND ep."organizationId" = ${user.orgId} AND ep."deletedAt" IS NULL`);
    if (!rows[0]) throw new NotFoundException(employeeProfileId ? 'Employee not found' : 'Your employee profile was not found');
    return rows[0];
  }

  private async typesFor(employee: EmployeeRow): Promise<TypeRow[]> {
    return this.query<TypeRow>(this.prisma, Prisma.sql`
      SELECT dt."id", dt."key", dt."name", dt."category"::text AS "category", dt."description", dt."isSensitive", dt."employeeCanUpload", dt."requiresExpiry", dt."isActive",
        COALESCE(BOOL_OR(dr."isRequired"), FALSE) AS "isRequired"
      FROM "DocumentType" dt LEFT JOIN "DocumentRequirement" dr ON dr."organizationId" = dt."organizationId" AND dr."documentTypeId" = dt."id"
        AND (dr."departmentId" IS NULL OR dr."departmentId" = ${employee.departmentId})
        AND (dr."designationId" IS NULL OR dr."designationId" = ${employee.designationId})
        AND (dr."employmentType" IS NULL OR dr."employmentType"::text = ${employee.employmentType})
        AND (dr."onboardingStage" IS NULL OR dr."onboardingStage" = 'onboarding')
      WHERE dt."organizationId" = ${employee.organizationId} AND dt."isActive" = TRUE
      GROUP BY dt."id" ORDER BY dt."category", dt."name"`);
  }

  private async currentVersions(employee: EmployeeRow): Promise<VersionRow[]> {
    return this.query<VersionRow>(this.prisma, Prisma.sql`
      SELECT d."id" AS "documentId", d."documentTypeId", v."id" AS "versionId", v."version", v."status"::text AS "status", v."originalFilename", v."mimeType", v."fileSize", v."expiryDate", v."createdAt" AS "uploadedAt",
        u."firstName" AS "uploaderFirstName", u."lastName" AS "uploaderLastName",
        (SELECT rv."remarks" FROM "DocumentReview" rv WHERE rv."documentVersionId" = v."id" ORDER BY rv."createdAt" DESC LIMIT 1) AS "reviewerRemarks"
      FROM "EmployeeDocument" d JOIN "DocumentVersion" v ON v."employeeDocumentId" = d."id" AND v."version" = d."currentVersionNumber"
      JOIN "User" u ON u."id" = v."uploadedById"
      WHERE d."organizationId" = ${employee.organizationId} AND d."employeeProfileId" = ${employee.id}`);
  }

  private completion(types: TypeRow[], versions: VersionRow[]) {
    const byType = new Map(versions.map((version) => [version.documentTypeId, version]));
    const required = types.filter((type) => type.isRequired);
    const countStatus = (version: VersionRow | undefined) => {
      if (!version) return 'NOT_UPLOADED';
      if (version.expiryDate && version.expiryDate < new Date()) return 'EXPIRED';
      return version.status;
    };
    const completedRequired = required.filter((type) => countStatus(byType.get(type.id)) === 'APPROVED').length;
    const statuses = types.map((type) => countStatus(byType.get(type.id)));
    const missingRequired = required.filter((type) => ['NOT_UPLOADED', 'REJECTED', 'RESUBMISSION_REQUIRED', 'EXPIRED'].includes(countStatus(byType.get(type.id)))).length;
    const pending = statuses.filter((status) => status === 'SUBMITTED' || status === 'UNDER_REVIEW').length;
    const rejected = statuses.filter((status) => status === 'REJECTED' || status === 'RESUBMISSION_REQUIRED').length;
    const approved = statuses.filter((status) => status === 'APPROVED').length;
    const percent = required.length ? Math.floor((completedRequired / required.length) * 100) : 0;
    return {
      hasRequirements: required.length > 0,
      overallPercent: percent,
      documentCompletionPercent: percent,
      totalRequired: required.length,
      completedRequired: completedRequired,
      missingMandatoryCount: missingRequired,
      pendingVerificationCount: pending,
      rejectedCount: rejected,
      submittedCount: statuses.filter((status) => status !== 'NOT_UPLOADED').length,
      approvedCount: approved,
      requiredCount: required.length,
    };
  }

  private async profile(employee: EmployeeRow, includeSensitive: boolean) {
    const [types, versions] = await Promise.all([this.typesFor(employee), this.currentVersions(employee)]);
    const professional = await this.isProfessionalPlan(employee.organizationId);
    const allowedTypes = professional ? types.filter((type) => PROFESSIONAL_DOCUMENT_KEYS.has(type.key)) : types;
    const allowedIds = new Set(allowedTypes.map((type) => type.id));
    return this.buildProfile(employee, allowedTypes, versions.filter((version) => allowedIds.has(version.documentTypeId)), includeSensitive);
  }

  private async isProfessionalPlan(organizationId: string) {
    const subscription = await this.prisma.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: { select: { key: true } } } });
    return subscription?.plan.key === 'professional';
  }

  private buildProfile(employee: EmployeeRow, types: TypeRow[], versions: VersionRow[], includeSensitive: boolean) {
    const byType = new Map(versions.map((version) => [version.documentTypeId, version]));
    const visibleTypes = types.filter((type) => includeSensitive || !type.isSensitive);
    const documents = visibleTypes.map((type) => {
      const version = byType.get(type.id);
      const status = version?.expiryDate && version.expiryDate < new Date() && version.status === 'APPROVED' ? 'EXPIRED' : version?.status ?? 'NOT_UPLOADED';
      return {
        id: version?.documentId ?? null,
        versionId: version?.versionId ?? null,
        documentTypeId: type.id,
        key: type.key,
        name: type.name,
        category: type.category,
        isRequired: type.isRequired,
        isSensitive: type.isSensitive,
        employeeCanUpload: type.employeeCanUpload,
        requiresExpiry: type.requiresExpiry,
        status,
        currentVersion: version?.version ?? null,
        filename: version ? `${type.name}${/\.(pdf|jpe?g|png)$/i.exec(version.originalFilename)?.[0] ?? ''}` : null,
        mimeType: version?.mimeType ?? null,
        fileSize: version?.fileSize ?? null,
        uploadedAt: version?.uploadedAt ?? null,
        expiryDate: version?.expiryDate ?? null,
        reviewerRemarks: version?.reviewerRemarks ?? null,
        uploader: version ? `${version.uploaderFirstName} ${version.uploaderLastName}` : null,
        canUpload: type.employeeCanUpload && (!version || ['REJECTED', 'RESUBMISSION_REQUIRED'].includes(status)),
      };
    });
    return {
      employee: { id: employee.id, employeeId: employee.employeeId, firstName: employee.firstName, lastName: employee.lastName, email: employee.email, department: employee.departmentName, designation: employee.designationName },
      completion: this.completion(types, versions),
      uploadMaxFileSizeBytes: this.storage.maxFileSizeBytes('employee-documents'),
      documents,
    };
  }

  private async profilesForEmployees(employees: EmployeeRow[], includeSensitive: boolean) {
    if (employees.length === 0) return [];
    const firstEmployee = employees[0];
    if (!firstEmployee) return [];
    const employeeIds = Prisma.join(employees.map((employee) => Prisma.sql`${employee.id}`));
    const organizationId = firstEmployee.organizationId;
    const [typeRows, versionRows] = await Promise.all([
      this.query<TypeRow>(this.prisma, Prisma.sql`
        SELECT ep."id" AS "employeeProfileId", dt."id", dt."key", dt."name", dt."category"::text AS "category", dt."description", dt."isSensitive", dt."employeeCanUpload", dt."requiresExpiry", dt."isActive",
          COALESCE(BOOL_OR(dr."isRequired"), FALSE) AS "isRequired"
        FROM "EmployeeProfile" ep
        JOIN "DocumentType" dt ON dt."organizationId" = ep."organizationId" AND dt."isActive" = TRUE
        LEFT JOIN "DocumentRequirement" dr ON dr."organizationId" = dt."organizationId" AND dr."documentTypeId" = dt."id"
          AND (dr."departmentId" IS NULL OR dr."departmentId" = ep."departmentId")
          AND (dr."designationId" IS NULL OR dr."designationId" = ep."designationId")
          AND (dr."employmentType" IS NULL OR dr."employmentType"::text = ep."employmentType"::text)
          AND (dr."onboardingStage" IS NULL OR dr."onboardingStage" = 'onboarding')
        WHERE ep."organizationId" = ${organizationId} AND ep."id" IN (${employeeIds}) AND ep."deletedAt" IS NULL
        GROUP BY ep."id", dt."id" ORDER BY dt."category", dt."name"`),
      this.query<VersionRow>(this.prisma, Prisma.sql`
        SELECT d."employeeProfileId", d."id" AS "documentId", d."documentTypeId", v."id" AS "versionId", v."version", v."status"::text AS "status", v."originalFilename", v."mimeType", v."fileSize", v."expiryDate", v."createdAt" AS "uploadedAt",
          u."firstName" AS "uploaderFirstName", u."lastName" AS "uploaderLastName",
          (SELECT rv."remarks" FROM "DocumentReview" rv WHERE rv."documentVersionId" = v."id" ORDER BY rv."createdAt" DESC LIMIT 1) AS "reviewerRemarks"
        FROM "EmployeeDocument" d JOIN "DocumentVersion" v ON v."employeeDocumentId" = d."id" AND v."version" = d."currentVersionNumber"
        JOIN "User" u ON u."id" = v."uploadedById"
        WHERE d."organizationId" = ${organizationId} AND d."employeeProfileId" IN (${employeeIds})`),
    ]);
    const professional = await this.isProfessionalPlan(organizationId);
    const visibleTypes = professional ? typeRows.filter((type) => PROFESSIONAL_DOCUMENT_KEYS.has(type.key)) : typeRows;
    const visibleTypeIds = new Set(visibleTypes.map((type) => type.id));
    const typesByEmployee = new Map<string, TypeRow[]>();
    for (const type of visibleTypes) {
      if (!type.employeeProfileId) continue;
      const employeeTypes = typesByEmployee.get(type.employeeProfileId) ?? [];
      employeeTypes.push(type);
      typesByEmployee.set(type.employeeProfileId, employeeTypes);
    }
    const versionsByEmployee = new Map<string, VersionRow[]>();
    for (const version of versionRows.filter((item) => !professional || visibleTypeIds.has(item.documentTypeId))) {
      if (!version.employeeProfileId) continue;
      const employeeVersions = versionsByEmployee.get(version.employeeProfileId) ?? [];
      employeeVersions.push(version);
      versionsByEmployee.set(version.employeeProfileId, employeeVersions);
    }
    return employees.map((employee) => this.buildProfile(
      employee,
      typesByEmployee.get(employee.id) ?? [],
      versionsByEmployee.get(employee.id) ?? [],
      includeSensitive,
    ));
  }

  async getOwnProfile(user: JwtPayload) {
    await this.authorize(user, 'documents.self');
    const employee = await this.employee(user);
    await this.ensureDefaultTypes(employee.organizationId);
    const [profile, subscription, usage, tenantUsage] = await Promise.all([
      this.profile(employee, true),
      this.prisma.tenantSubscription.findUnique({ where: { organizationId: employee.organizationId }, include: { plan: true } }),
      this.query<{ documentCount: bigint; storageBytes: bigint }>(this.prisma, Prisma.sql`
        SELECT COUNT(DISTINCT d."id") FILTER (WHERE d."currentVersionNumber" > 0)::bigint AS "documentCount",
          COALESCE(SUM(v."fileSize"), 0)::bigint AS "storageBytes"
        FROM "EmployeeDocument" d LEFT JOIN "DocumentVersion" v ON v."employeeDocumentId" = d."id" AND v."organizationId" = d."organizationId"
        WHERE d."organizationId" = ${employee.organizationId} AND d."employeeProfileId" = ${employee.id}`),
      this.query<{ storageBytes: bigint }>(this.prisma, Prisma.sql`SELECT COALESCE(SUM("fileSize"), 0)::bigint AS "storageBytes" FROM "DocumentVersion" WHERE "organizationId" = ${employee.organizationId}`),
    ]);
    const professional = subscription?.plan.key === 'professional';
    const professionalUsage = professional ? await this.query<{ documentCount: bigint; storageBytes: bigint }>(this.prisma, Prisma.sql`
      SELECT COUNT(DISTINCT d."id") FILTER (WHERE d."currentVersionNumber" > 0)::bigint AS "documentCount",
        COALESCE(SUM(v."fileSize"), 0)::bigint AS "storageBytes"
      FROM "EmployeeDocument" d JOIN "DocumentType" t ON t."id" = d."documentTypeId" AND t."organizationId" = d."organizationId"
      LEFT JOIN "DocumentVersion" v ON v."employeeDocumentId" = d."id" AND v."organizationId" = d."organizationId"
      WHERE d."organizationId" = ${employee.organizationId} AND d."employeeProfileId" = ${employee.id} AND t."key" IN ('resume','aadhaar')`) : null;
    const current = professionalUsage?.[0] ?? usage[0] ?? { documentCount: 0n, storageBytes: 0n };
    const snapshot = subscription?.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements)
      ? subscription.entitlements as Record<string, unknown>
      : (subscription?.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements) ? subscription.plan.entitlements as Record<string, unknown> : {});
    const planValues = subscription?.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements) ? subscription.plan.entitlements as Record<string, unknown> : {};
    const documentLimit = professional ? 2 : typeof snapshot.maxDocumentsPerEmployee === 'number' ? snapshot.maxDocumentsPerEmployee : typeof planValues.maxDocumentsPerEmployee === 'number' ? planValues.maxDocumentsPerEmployee : null;
    const storageLimit = typeof snapshot.maxStorageMb === 'number' ? snapshot.maxStorageMb : typeof planValues.maxStorageMb === 'number' ? planValues.maxStorageMb : null;
    return {
      ...profile,
      planKey: subscription?.plan.key ?? null,
      uploadMaxFileSizeBytes: this.storage.maxFileSizeBytes('employee-documents'),
      usage: { documentCount: Number(current.documentCount), employeeStorageBytes: Number(current.storageBytes), organizationStorageBytes: Number(tenantUsage[0]?.storageBytes ?? 0n), maxDocumentsPerEmployee: documentLimit, maxStorageMb: storageLimit },
    };
  }

  async listTypes(user: JwtPayload) {
    const access = await this.authorizeSelfOrManager(user);
    await this.ensureDefaultTypes(access.organizationId);
    const types = await this.query<{ key: string } & Record<string, unknown>>(this.prisma, Prisma.sql`SELECT "id", "key", "name", "category"::text AS "category", "description", "isActive", "isSensitive", "employeeCanUpload", "requiresExpiry" FROM "DocumentType" WHERE "organizationId" = ${access.organizationId} AND "isActive" = TRUE ORDER BY "category", "name"`);
    return await this.isProfessionalPlan(access.organizationId) ? types.filter((type) => PROFESSIONAL_DOCUMENT_KEYS.has(type.key)) : types;
  }

  async listEmployees(user: JwtPayload, query: EmployeeDocumentQueryDto) {
    const access = await this.authorize(user, 'documents.view');
    await this.ensureDefaultTypes(access.organizationId);
    const page = query.page ?? 1; const limit = query.limit ?? 20; const search = query.search?.trim();
    const filters = search ? Prisma.sql`AND (ep."employeeId" ILIKE ${`%${search}%`} OR u."firstName" ILIKE ${`%${search}%`} OR u."lastName" ILIKE ${`%${search}%`} OR u."email" ILIKE ${`%${search}%`} OR COALESCE(d."name", '') ILIKE ${`%${search}%`})` : Prisma.empty;
    const totalRows = await this.query<{ total: bigint }>(this.prisma, Prisma.sql`SELECT COUNT(*)::bigint AS total FROM "EmployeeProfile" ep JOIN "User" u ON u."id" = ep."userId" LEFT JOIN "Department" d ON d."id" = ep."departmentId" AND d."organizationId" = ep."organizationId" WHERE ep."organizationId" = ${access.organizationId} AND ep."deletedAt" IS NULL ${filters}`);
    const employees = await this.query<EmployeeRow>(this.prisma, Prisma.sql`SELECT ep."id", ep."employeeId", ep."userId", ep."organizationId", u."firstName", u."lastName", u."email", ep."departmentId", d."name" AS "departmentName", ep."designationId", g."name" AS "designationName", ep."employmentType"::text AS "employmentType" FROM "EmployeeProfile" ep JOIN "User" u ON u."id" = ep."userId" LEFT JOIN "Department" d ON d."id" = ep."departmentId" AND d."organizationId" = ep."organizationId" LEFT JOIN "Designation" g ON g."id" = ep."designationId" AND g."organizationId" = ep."organizationId" WHERE ep."organizationId" = ${access.organizationId} AND ep."deletedAt" IS NULL ${filters} ORDER BY u."lastName", u."firstName", ep."employeeId" LIMIT ${limit} OFFSET ${(page - 1) * limit}`);
    const profiles = await this.profilesForEmployees(employees, access.roleKey === 'org_admin' || access.permissions.includes('documents.sensitive.view'));
    const filtered = query.completion && query.completion !== 'all' ? profiles.filter((profile) => query.completion === 'complete' ? profile.completion.missingMandatoryCount === 0 : profile.completion.missingMandatoryCount > 0) : profiles;
    return { items: filtered, page, limit, total: Number(totalRows[0]?.total ?? 0), pages: Math.ceil(Number(totalRows[0]?.total ?? 0) / limit) };
  }

  async getEmployeeProfile(user: JwtPayload, employeeProfileId: string) {
    const access = await this.authorize(user, 'documents.view');
    const employee = await this.employee({ ...user, orgId: access.organizationId }, employeeProfileId);
    return this.profile(employee, access.roleKey === 'org_admin' || access.permissions.includes('documents.sensitive.view'));
  }

  async upload(user: JwtPayload, file: UploadedFile | undefined, input: UploadDocumentDto, typeId: string, employeeProfileId?: string) {
    const self = !employeeProfileId;
    const access = await this.authorize(user, self ? 'documents.self' : 'documents.upload');
    const employee = self ? await this.employee(user) : await this.employee({ ...user, orgId: access.organizationId }, employeeProfileId);
    const typeRows = await this.query<TypeRow>(this.prisma, Prisma.sql`SELECT "id", "key", "name", "category"::text AS "category", "description", "isSensitive", "employeeCanUpload", "requiresExpiry", "isActive", FALSE AS "isRequired" FROM "DocumentType" WHERE "id" = ${typeId} AND "organizationId" = ${access.organizationId} AND "isActive" = TRUE`);
    const type = typeRows[0];
    if (!type) throw new NotFoundException('Document type not found');
    const subscription = await this.prisma.tenantSubscription.findUnique({ where: { organizationId: access.organizationId }, include: { plan: true } });
    const professional = subscription?.plan.key === 'professional';
    if (professional && !PROFESSIONAL_DOCUMENT_KEYS.has(type.key)) throw new ForbiddenException('Professional includes only Resume / CV and Aadhaar Card employee documents.');
    if (type.isSensitive && !self && access.roleKey !== 'org_admin' && !access.permissions.includes('documents.sensitive.view')) throw new ForbiddenException('Sensitive document permission is required');
    if (self && !type.employeeCanUpload) throw new ForbiddenException('This document must be uploaded by an HR Manager or Organization Admin');
    if (type.requiresExpiry && !input.expiryDate) throw new BadRequestException('An expiry date is required for this document type');
    const snapshot = subscription?.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements)
      ? subscription.entitlements as Record<string, unknown>
      : (subscription?.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements) ? subscription.plan.entitlements as Record<string, unknown> : {});
    const planValues = subscription?.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements) ? subscription.plan.entitlements as Record<string, unknown> : {};
    const maxDocumentsPerEmployee = professional ? 2 : typeof snapshot.maxDocumentsPerEmployee === 'number' ? snapshot.maxDocumentsPerEmployee : typeof planValues.maxDocumentsPerEmployee === 'number' ? planValues.maxDocumentsPerEmployee : null;
    const maxStorageMb = typeof snapshot.maxStorageMb === 'number' ? snapshot.maxStorageMb : typeof planValues.maxStorageMb === 'number' ? planValues.maxStorageMb : null;
    const stored = await this.storage.save(file, { organizationId: access.organizationId, ownerId: employee.id, category: 'employee-documents' });
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Serialize uploads per tenant so concurrent writes cannot race past
        // either the employee document-count cap or the organization quota.
        await this.query(tx, Prisma.sql`SELECT "id" FROM "Organization" WHERE "id" = ${access.organizationId} FOR UPDATE`);
        await this.execute(tx, Prisma.sql`INSERT INTO "EmployeeDocument" ("id", "organizationId", "employeeProfileId", "documentTypeId", "currentVersionNumber", "updatedAt") VALUES (${randomUUID()}, ${access.organizationId}, ${employee.id}, ${type.id}, 0, NOW()) ON CONFLICT ("organizationId", "employeeProfileId", "documentTypeId") DO NOTHING`);
        const contextRows = await this.query<UploadContext>(tx, Prisma.sql`SELECT d."id", d."employeeProfileId", d."documentTypeId", d."currentVersionNumber", v."status"::text AS "currentStatus" FROM "EmployeeDocument" d LEFT JOIN "DocumentVersion" v ON v."employeeDocumentId" = d."id" AND v."version" = d."currentVersionNumber" WHERE d."organizationId" = ${access.organizationId} AND d."employeeProfileId" = ${employee.id} AND d."documentTypeId" = ${type.id} FOR UPDATE OF d`);
        const context = contextRows[0];
        if (!context) throw new NotFoundException('Employee document profile was not found');
        if (self && context.currentStatus === 'APPROVED') throw new ForbiddenException('Approved documents are read-only. Ask HR to authorize a replacement.');
        if (self && context.currentVersionNumber > 0 && !['REJECTED', 'RESUBMISSION_REQUIRED'].includes(context.currentStatus ?? '')) throw new ConflictException('This document is already submitted and cannot be replaced yet');
        if (context.currentVersionNumber === 0 && maxDocumentsPerEmployee !== null) {
          const countRows = await this.query<{ count: bigint }>(tx, professional
            ? Prisma.sql`SELECT COUNT(*)::bigint AS count FROM "EmployeeDocument" d JOIN "DocumentType" t ON t."id" = d."documentTypeId" AND t."organizationId" = d."organizationId" WHERE d."organizationId" = ${access.organizationId} AND d."employeeProfileId" = ${employee.id} AND d."currentVersionNumber" > 0 AND t."key" IN ('resume','aadhaar')`
            : Prisma.sql`SELECT COUNT(*)::bigint AS count FROM "EmployeeDocument" WHERE "organizationId" = ${access.organizationId} AND "employeeProfileId" = ${employee.id} AND "currentVersionNumber" > 0`);
          if (Number(countRows[0]?.count ?? 0n) >= maxDocumentsPerEmployee) throw new ForbiddenException(`Your plan allows up to ${maxDocumentsPerEmployee} uploaded documents per employee.`);
        }
        if (maxStorageMb !== null) {
          const storageRows = await this.query<{ bytes: bigint }>(tx, Prisma.sql`SELECT COALESCE(SUM("fileSize"), 0)::bigint AS bytes FROM "DocumentVersion" WHERE "organizationId" = ${access.organizationId}`);
          if (Number(storageRows[0]?.bytes ?? 0n) + stored.fileSize > maxStorageMb * 1024 * 1024) throw new ForbiddenException(`The organization's ${maxStorageMb} MB document storage limit has been reached.`);
        }
        const version = context.currentVersionNumber + 1;
        const versionId = randomUUID();
        await this.execute(tx, Prisma.sql`INSERT INTO "DocumentVersion" ("id", "organizationId", "employeeDocumentId", "version", "storageKey", "originalFilename", "mimeType", "fileSize", "status", "uploadedById", "expiryDate", "updatedAt") VALUES (${versionId}, ${access.organizationId}, ${context.id}, ${version}, ${stored.storageKey}, ${stored.originalFilename}, ${stored.mimeType}, ${stored.fileSize}, 'SUBMITTED', ${user.sub}, ${input.expiryDate ? new Date(input.expiryDate) : null}, NOW())`);
        await this.execute(tx, Prisma.sql`UPDATE "EmployeeDocument" SET "currentVersionNumber" = ${version}, "updatedAt" = NOW() WHERE "id" = ${context.id} AND "organizationId" = ${access.organizationId}`);
        await this.audit(tx, access.organizationId, user.sub, self ? 'document.employee_upload' : 'document.hr_upload', context.id, { typeId: type.id, version });
        return { id: context.id, versionId, version, status: 'SUBMITTED', name: type.name };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      await this.storage.remove(stored.storageKey);
      throw error;
    }
  }

  async review(user: JwtPayload, versionId: string, input: ReviewDocumentDto) {
    const access = await this.authorize(user, 'documents.review');
    if (input.status !== 'APPROVED' && !input.remarks?.trim()) throw new BadRequestException('A review remark is required when rejecting or requesting resubmission');
    return this.prisma.$transaction(async (tx) => {
      const rows = await this.query<UploadContext & { sensitive: boolean }>(tx, Prisma.sql`SELECT d."id", d."employeeProfileId", d."documentTypeId", d."currentVersionNumber", v."status"::text AS "currentStatus", dt."isSensitive" AS "sensitive" FROM "DocumentVersion" v JOIN "EmployeeDocument" d ON d."id" = v."employeeDocumentId" AND d."organizationId" = v."organizationId" JOIN "DocumentType" dt ON dt."id" = d."documentTypeId" AND dt."organizationId" = d."organizationId" WHERE v."id" = ${versionId} AND v."organizationId" = ${access.organizationId} FOR UPDATE OF v, d`);
      const document = rows[0];
      if (!document) throw new NotFoundException('Document version not found');
      if (document.sensitive && access.roleKey !== 'org_admin' && !access.permissions.includes('documents.sensitive.view')) throw new ForbiddenException('Sensitive document permission is required');
      const current = await this.query<{ id: string; version: number }>(tx, Prisma.sql`SELECT "id", "version" FROM "DocumentVersion" WHERE "id" = ${versionId} AND "employeeDocumentId" = ${document.id} AND "version" = ${document.currentVersionNumber} AND "status" IN ('SUBMITTED', 'UNDER_REVIEW')`);
      if (!current[0]) throw new ConflictException('Only the current submitted document version can be reviewed');
      const remarks = input.remarks?.trim() || null;
      await this.execute(tx, Prisma.sql`UPDATE "DocumentVersion" SET "status" = ${input.status}::"EmployeeDocumentStatus", "updatedAt" = NOW() WHERE "id" = ${versionId} AND "organizationId" = ${access.organizationId}`);
      await this.execute(tx, Prisma.sql`INSERT INTO "DocumentReview" ("id", "organizationId", "documentVersionId", "reviewerId", "status", "remarks") VALUES (${randomUUID()}, ${access.organizationId}, ${versionId}, ${user.sub}, ${input.status}::"EmployeeDocumentStatus", ${remarks})`);
      await this.audit(tx, access.organizationId, user.sub, `document.${input.status.toLowerCase()}`, document.id, { version: current[0].version, hasRemarks: Boolean(remarks) });
      return { versionId, status: input.status, reviewedAt: new Date() };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async history(user: JwtPayload, documentId: string) {
    const access = await this.authorizeSelfOrManager(user);
    const rows = await this.query<{ employeeProfileId: string; documentTypeId: string; isSensitive: boolean; key: string }>(this.prisma, Prisma.sql`SELECT d."employeeProfileId", d."documentTypeId", dt."isSensitive", dt."key" FROM "EmployeeDocument" d JOIN "DocumentType" dt ON dt."id" = d."documentTypeId" AND dt."organizationId" = d."organizationId" WHERE d."id" = ${documentId} AND d."organizationId" = ${access.organizationId}`);
    const document = rows[0];
    if (!document) throw new NotFoundException('Document not found');
    if (await this.isProfessionalPlan(access.organizationId) && !PROFESSIONAL_DOCUMENT_KEYS.has(document.key)) throw new NotFoundException('Document not found');
    const ownRows = await this.query<{ id: string }>(this.prisma, Prisma.sql`SELECT "id" FROM "EmployeeProfile" WHERE "userId" = ${user.sub} AND "organizationId" = ${access.organizationId} AND "deletedAt" IS NULL LIMIT 1`);
    if (document.employeeProfileId !== ownRows[0]?.id) {
      const manager = await this.authorize(user, 'documents.view');
      if (document.isSensitive && manager.roleKey !== 'org_admin' && !manager.permissions.includes('documents.sensitive.view')) throw new ForbiddenException('Sensitive document permission is required');
    }
    return this.query(this.prisma, Prisma.sql`SELECT v."id", v."version", v."status"::text AS "status", t."name" || CASE WHEN LOWER(v."originalFilename") ~ '\\.(pdf|jpe?g|png)$' THEN substring(v."originalFilename" FROM '(\\.[^.]*)$') ELSE '' END AS "filename", v."mimeType", v."fileSize", v."expiryDate", v."createdAt", u."firstName" AS "uploaderFirstName", u."lastName" AS "uploaderLastName", COALESCE((SELECT json_agg(json_build_object('status', r."status"::text, 'remarks', r."remarks", 'createdAt', r."createdAt", 'reviewer', json_build_object('firstName', ru."firstName", 'lastName', ru."lastName")) ORDER BY r."createdAt" DESC) FROM "DocumentReview" r JOIN "User" ru ON ru."id" = r."reviewerId" WHERE r."documentVersionId" = v."id"), '[]'::json) AS "reviews" FROM "DocumentVersion" v JOIN "User" u ON u."id" = v."uploadedById" JOIN "EmployeeDocument" ed ON ed."id" = v."employeeDocumentId" JOIN "DocumentType" t ON t."id" = ed."documentTypeId" WHERE v."employeeDocumentId" = ${documentId} AND v."organizationId" = ${access.organizationId} ORDER BY v."version" DESC`);
  }

  async file(user: JwtPayload, versionId: string): Promise<{ data: Buffer; mimeType: string; filename: string }> {
    const access = await this.authorizeSelfOrManager(user);
    const rows = await this.query<{ storageKey: string; mimeType: string; filename: string; employeeProfileId: string; isSensitive: boolean; documentId: string; key: string }>(this.prisma, Prisma.sql`SELECT v."storageKey", v."mimeType", dt."key", dt."name" || CASE WHEN LOWER(v."originalFilename") ~ '\\.(pdf|docx?|jpe?g|png|webp|mp4)$' THEN substring(v."originalFilename" FROM '(\\.[^.]*)$') ELSE '' END AS "filename", d."employeeProfileId", dt."isSensitive", d."id" AS "documentId" FROM "DocumentVersion" v JOIN "EmployeeDocument" d ON d."id" = v."employeeDocumentId" AND d."organizationId" = v."organizationId" JOIN "DocumentType" dt ON dt."id" = d."documentTypeId" AND dt."organizationId" = d."organizationId" WHERE v."id" = ${versionId} AND v."organizationId" = ${access.organizationId}`);
    const row = rows[0];
    if (!row) throw new NotFoundException('Document version not found');
    if (await this.isProfessionalPlan(access.organizationId) && !PROFESSIONAL_DOCUMENT_KEYS.has(row.key)) throw new NotFoundException('Document version not found');
    const ownRows = await this.query<{ id: string }>(this.prisma, Prisma.sql`SELECT "id" FROM "EmployeeProfile" WHERE "userId" = ${user.sub} AND "organizationId" = ${access.organizationId} AND "deletedAt" IS NULL LIMIT 1`);
    if (ownRows[0]?.id !== row.employeeProfileId) {
      const manager = await this.authorize(user, 'documents.view');
      if (row.isSensitive && manager.roleKey !== 'org_admin' && !manager.permissions.includes('documents.sensitive.view')) throw new ForbiddenException('Sensitive document permission is required');
    }
    const data = await this.storage.read(row.storageKey);
    await this.audit(this.prisma, access.organizationId, user.sub, 'document.file_access', row.documentId, { versionId });
    return { data, mimeType: row.mimeType, filename: row.filename };
  }

  async typesForManagement(user: JwtPayload) {
    const access = await this.authorize(user, 'documents.view');
    await this.ensureDefaultTypes(access.organizationId);
    const types = await this.query<{ key: string } & Record<string, unknown>>(this.prisma, Prisma.sql`SELECT "id", "key", "name", "category"::text AS "category", "description", "isActive", "isSensitive", "employeeCanUpload", "requiresExpiry" FROM "DocumentType" WHERE "organizationId" = ${access.organizationId} ORDER BY "category", "name"`);
    return await this.isProfessionalPlan(access.organizationId) ? types.filter((type) => PROFESSIONAL_DOCUMENT_KEYS.has(type.key)) : types;
  }

  async createType(user: JwtPayload, input: CreateDocumentTypeDto) {
    const access = await this.authorize(user, 'documents.requirements.manage');
    const key = input.name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100);
    if (!key) throw new BadRequestException('Document type name must contain letters or numbers');
    const id = randomUUID();
    try {
      await this.execute(this.prisma, Prisma.sql`INSERT INTO "DocumentType" ("id", "organizationId", "key", "name", "category", "description", "isSensitive", "employeeCanUpload", "requiresExpiry", "updatedAt") VALUES (${id}, ${access.organizationId}, ${key}, ${input.name.trim()}, ${input.category}::"DocumentCategory", ${input.description?.trim() || null}, ${input.isSensitive ?? false}, ${input.employeeCanUpload ?? true}, ${input.requiresExpiry ?? false}, NOW())`);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('A document type with a similar name already exists');
      if (error instanceof Error && /unique constraint/i.test(error.message)) throw new ConflictException('A document type with a similar name already exists');
      throw error;
    }
    await this.audit(this.prisma, access.organizationId, user.sub, 'document.type_create', id, { category: input.category });
    return { id, key, name: input.name.trim(), category: input.category };
  }

  async updateType(user: JwtPayload, id: string, input: UpdateDocumentTypeDto) {
    const access = await this.authorize(user, 'documents.requirements.manage');
    const current = await this.query<{ id: string }>(this.prisma, Prisma.sql`SELECT "id" FROM "DocumentType" WHERE "id" = ${id} AND "organizationId" = ${access.organizationId}`);
    if (!current[0]) throw new NotFoundException('Document type not found');
    await this.execute(this.prisma, Prisma.sql`UPDATE "DocumentType" SET "name" = COALESCE(${input.name?.trim() ?? null}, "name"), "description" = CASE WHEN ${input.description !== undefined} THEN ${input.description?.trim() || null} ELSE "description" END, "isActive" = COALESCE(${input.isActive ?? null}, "isActive"), "isSensitive" = COALESCE(${input.isSensitive ?? null}, "isSensitive"), "employeeCanUpload" = COALESCE(${input.employeeCanUpload ?? null}, "employeeCanUpload"), "requiresExpiry" = COALESCE(${input.requiresExpiry ?? null}, "requiresExpiry"), "updatedAt" = NOW() WHERE "id" = ${id} AND "organizationId" = ${access.organizationId}`);
    await this.audit(this.prisma, access.organizationId, user.sub, 'document.type_update', id, { changedFields: Object.keys(input) });
    return { id, updated: true };
  }

  async requirements(user: JwtPayload) {
    const access = await this.authorize(user, 'documents.view');
    await this.ensureDefaultTypes(access.organizationId);
    return this.query(this.prisma, Prisma.sql`SELECT r."id", r."documentTypeId", r."scopeKey", r."departmentId", d."name" AS "departmentName", r."designationId", g."name" AS "designationName", r."employmentType"::text AS "employmentType", r."onboardingStage", r."isRequired", t."name" AS "documentName", t."category"::text AS "category" FROM "DocumentRequirement" r JOIN "DocumentType" t ON t."id" = r."documentTypeId" AND t."organizationId" = r."organizationId" LEFT JOIN "Department" d ON d."id" = r."departmentId" AND d."organizationId" = r."organizationId" LEFT JOIN "Designation" g ON g."id" = r."designationId" AND g."organizationId" = r."organizationId" WHERE r."organizationId" = ${access.organizationId} ORDER BY t."name", d."name", g."name"`);
  }

  async upsertRequirement(user: JwtPayload, input: UpsertDocumentRequirementDto) {
    const access = await this.authorize(user, 'documents.requirements.manage');
    const scopeKey = JSON.stringify([input.documentTypeId, input.departmentId ?? '', input.designationId ?? '', input.employmentType ?? '', input.onboardingStage?.trim().toLowerCase() ?? '']);
    const id = randomUUID();
    const rows = await this.query<{ id: string }>(this.prisma, Prisma.sql`INSERT INTO "DocumentRequirement" ("id", "organizationId", "documentTypeId", "scopeKey", "departmentId", "designationId", "employmentType", "onboardingStage", "isRequired", "createdById", "updatedAt") SELECT ${id}, ${access.organizationId}, t."id", ${scopeKey}, ${input.departmentId ?? null}, ${input.designationId ?? null}, ${input.employmentType ?? null}::"EmploymentType", ${input.onboardingStage?.trim() || null}, ${input.isRequired}, ${user.sub}, NOW() FROM "DocumentType" t WHERE t."id" = ${input.documentTypeId} AND t."organizationId" = ${access.organizationId} AND t."isActive" = TRUE ON CONFLICT ("organizationId", "scopeKey") DO UPDATE SET "departmentId" = EXCLUDED."departmentId", "designationId" = EXCLUDED."designationId", "employmentType" = EXCLUDED."employmentType", "onboardingStage" = EXCLUDED."onboardingStage", "isRequired" = EXCLUDED."isRequired", "createdById" = EXCLUDED."createdById", "updatedAt" = NOW() RETURNING "id"`);
    if (!rows[0]) throw new NotFoundException('Active document type not found');
    await this.audit(this.prisma, access.organizationId, user.sub, 'document.requirement_update', rows[0].id, { typeId: input.documentTypeId, isRequired: input.isRequired });
    return { id: rows[0].id, isRequired: input.isRequired };
  }

  async report(user: JwtPayload) {
    const access = await this.authorize(user, 'documents.view');
    await this.ensureDefaultTypes(access.organizationId);
    const employees = await this.query<EmployeeRow>(this.prisma, Prisma.sql`SELECT ep."id", ep."employeeId", ep."userId", ep."organizationId", u."firstName", u."lastName", u."email", ep."departmentId", d."name" AS "departmentName", ep."designationId", g."name" AS "designationName", ep."employmentType"::text AS "employmentType" FROM "EmployeeProfile" ep JOIN "User" u ON u."id" = ep."userId" LEFT JOIN "Department" d ON d."id" = ep."departmentId" AND d."organizationId" = ep."organizationId" LEFT JOIN "Designation" g ON g."id" = ep."designationId" AND g."organizationId" = ep."organizationId" WHERE ep."organizationId" = ${access.organizationId} AND ep."deletedAt" IS NULL ORDER BY u."lastName", u."firstName" LIMIT 2000`);
    const summaries = await Promise.all(employees.map(async (employee) => ({ employee: { id: employee.id, employeeId: employee.employeeId, name: `${employee.firstName} ${employee.lastName}`, email: employee.email, department: employee.departmentName, designation: employee.designationName }, ...(await this.profile(employee, access.roleKey === 'org_admin' || access.permissions.includes('documents.sensitive.view'))).completion })));
    const groups = (field: 'department' | 'designation') => {
      const grouped = new Map<string, { group: string; employees: number; averageCompletion: number; incomplete: number }>();
      for (const row of summaries) {
        const name = row.employee[field] ?? 'Unassigned'; const item = grouped.get(name) ?? { group: name, employees: 0, averageCompletion: 0, incomplete: 0 };
        item.employees += 1; item.averageCompletion += row.overallPercent; if (row.missingMandatoryCount > 0) item.incomplete += 1; grouped.set(name, item);
      }
      return [...grouped.values()].map((item) => ({ ...item, averageCompletion: item.employees ? Math.round(item.averageCompletion / item.employees) : 100 })).sort((a, b) => a.group.localeCompare(b.group));
    };
    return {
      totalEmployees: summaries.length,
      fullyCompletedProfiles: summaries.filter((item) => item.missingMandatoryCount === 0).length,
      incompleteProfiles: summaries.filter((item) => item.missingMandatoryCount > 0).length,
      pendingVerification: summaries.reduce((sum, item) => sum + item.pendingVerificationCount, 0),
      rejectedDocuments: summaries.reduce((sum, item) => sum + item.rejectedCount, 0),
      missingMandatoryDocuments: summaries.reduce((sum, item) => sum + item.missingMandatoryCount, 0),
      departmentWise: groups('department'), designationWise: groups('designation'), employees: summaries,
      truncated: summaries.length === 2000,
    };
  }

  private async audit(db: Db, organizationId: string, userId: string, action: string, entityId: string, metadata: Record<string, unknown>) {
    await this.execute(db, Prisma.sql`INSERT INTO "AuditLog" ("id", "organizationId", "userId", "action", "entityType", "entityId", "newValues", "createdAt") VALUES (${randomUUID()}, ${organizationId}, ${userId}, ${action}, 'EmployeeDocument', ${entityId}, ${JSON.stringify(metadata)}::jsonb, NOW())`);
  }
}
