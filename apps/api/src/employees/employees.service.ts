import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
  Optional,
  Logger,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { Prisma } from "@prisma/client";
import { performance } from "node:perf_hooks";
import { CreateEmployeeDto } from "./dto/create-employee.dto";
import { UpdateEmployeeDto } from "./dto/update-employee.dto";
import { UpdateStatusDto } from "./dto/update-status.dto";
import { UpdateOwnProfileDto } from "./dto/update-own-profile.dto";
import { QueryEmployeesDto } from "./dto/query-employees.dto";
import { JwtPayload, hashPassword } from "../auth/crypto";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { parseEmployeeFile } from "./csv-import";
import { UploadedFile } from "../common/uploaded-file";
import { PlanEntitlementService } from "../services/plan-entitlement.service";
import { randomTokenBase64Url, sha256 } from "../auth/crypto";
import { DocumentStorage } from "../documents/document-storage";
import {
  EmployeeProfileDetailsDto,
  CreateBranchDto,
  CreateDesignationDto,
  UpdateBranchDto,
} from "./dto/employee-profile-details.dto";
import { CreateEmployeeProfileOptionDto } from "./dto/employee-profile-option.dto";
import { CommerceService } from "../commerce/commerce.service";
import { EmailService } from "../email/email.service";
import { buildEmployeeDataQualityReport } from "./employee-data-quality";
import { employeeDateValidationIssue, normalizeEmployeeEmail } from "./employee-validation";

type EmployeeProfileDetailsData = Omit<
  Prisma.EmployeeProfileDetailsUncheckedCreateInput,
  "id" | "organizationId" | "employeeProfileId" | "createdAt" | "updatedAt"
>;

type EmployeeCreatePhase =
  | "organization_lock_acquisition"
  | "identity_membership_checks"
  | "billable_user_and_employee_entitlement_checks"
  | "organization_relation_validation"
  | "employee_id_generation"
  | "user_membership_invitation_provisioning"
  | "employee_profile_and_related_records"
  | "audit_log_creation"
  | "organization_details_and_email_outbox_enqueue";

type EmployeeCreateDiagnostics = {
  currentPhase: EmployeeCreatePhase | "transaction_acquisition";
  currentPhaseDurationMs: number;
  completedPhaseTimingsMs: Partial<Record<EmployeeCreatePhase, number>>;
  provisioningOperationTimingsMs: Partial<
    Record<EmployeeCreateProvisioningOperation, number>
  >;
  currentProvisioningOperation: EmployeeCreateProvisioningOperation | null;
  currentProvisioningOperationDurationMs: number;
  profileOperationTimingsMs: Partial<
    Record<EmployeeCreateProfileOperation, number>
  >;
  currentProfileOperation: EmployeeCreateProfileOperation | null;
  currentProfileOperationDurationMs: number;
  totalTransactionCallbackDurationMs: number | null;
  organizationLockAcquired: boolean;
};

type EmployeeCreateProvisioningOperation =
  | "employee_role_lookup"
  | "user_creation"
  | "existing_user_reuse"
  | "membership_creation"
  | "existing_membership_reuse"
  | "invitation_creation";

type EmployeeCreateProfileOperation =
  "employee_profile_create_with_nested_details_and_initial_history";

@Injectable()
export class EmployeesService {
  private readonly logger = new Logger(EmployeesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly planEntitlements: PlanEntitlementService,
    @Optional() private readonly documentStorage?: DocumentStorage,
    @Optional() private readonly commerce?: CommerceService,
    @Optional() private readonly email?: EmailService,
  ) {}

  private getOrgId(user: JwtPayload): string {
    if (!user.orgId) throw new ForbiddenException("No organization context");
    return user.orgId;
  }

  private async getEmployeeAccessScope(
    user: JwtPayload,
    organizationId: string,
  ): Promise<{ userId?: string; profileIds?: string[] }> {
    if (user.role === "employee") return { userId: user.sub };
    const role = user.role?.toLowerCase() ?? "";
    if (
      !role.includes("manager") ||
      role === "hr_manager" ||
      role === "org_admin"
    )
      return {};

    const manager = await this.prisma.employeeProfile.findFirst({
      where: { userId: user.sub, organizationId, deletedAt: null },
      select: { id: true },
    });
    if (!manager) return { profileIds: [] };
    const visited = new Set([manager.id]);
    let frontier = [manager.id];
    while (frontier.length > 0) {
      const reports = await this.prisma.employeeProfile.findMany({
        where: { organizationId, deletedAt: null, managerId: { in: frontier } },
        select: { id: true },
      });
      frontier = reports
        .map((report) => report.id)
        .filter((id) => !visited.has(id));
      frontier.forEach((id) => visited.add(id));
    }
    return { profileIds: [...visited] };
  }

  private getScopeWhere(scope: {
    userId?: string;
    profileIds?: string[];
  }): Prisma.EmployeeProfileWhereInput {
    if (scope.userId) return { userId: scope.userId };
    if (scope.profileIds) return { id: { in: scope.profileIds } };
    return {};
  }

  private async assertEmployeeInScope(
    user: JwtPayload,
    organizationId: string,
    employeeProfileId: string,
    scope?: { userId?: string; profileIds?: string[] },
  ) {
    const accessScope =
      scope ?? (await this.getEmployeeAccessScope(user, organizationId));
    if (
      accessScope.profileIds &&
      !accessScope.profileIds.includes(employeeProfileId)
    ) {
      throw new NotFoundException("Employee not found");
    }
    return accessScope;
  }

  private profileDetailsData(
    details: EmployeeProfileDetailsDto | undefined,
    personalEmail: string | null | undefined,
  ): EmployeeProfileDetailsData {
    const text = (value: string | null | undefined) =>
      value === undefined ? undefined : value?.trim() || null;
    const date = (value: string | null | undefined) =>
      value === undefined ? undefined : value ? new Date(value) : null;
    const emergencyContactEmail = text(details?.emergencyContactEmail);
    return {
      personalEmail:
        personalEmail === undefined
          ? undefined
          : personalEmail?.trim().toLowerCase() || null,
      alternatePhone: text(details?.alternatePhone),
      maritalStatus: text(details?.maritalStatus),
      bloodGroup: text(details?.bloodGroup),
      currentAddress: text(details?.currentAddress),
      permanentAddress: text(details?.permanentAddress),
      city: text(details?.city),
      state: text(details?.state),
      country: text(details?.country),
      postalCode: text(details?.postalCode),
      emergencyContactName: text(details?.emergencyContactName),
      emergencyContactRelationship: text(details?.emergencyContactRelationship),
      emergencyContactPhone: text(details?.emergencyContactPhone),
      emergencyContactEmail:
        emergencyContactEmail === undefined
          ? undefined
          : (emergencyContactEmail?.toLowerCase() ?? null),
      probationEndDate: date(details?.probationEndDate),
      confirmationDate: date(details?.confirmationDate),
      workLocation: text(details?.workLocation),
      businessUnit: text(details?.businessUnit),
      team: text(details?.team),
      costCenter: text(details?.costCenter),
      employeeCategory: text(details?.employeeCategory),
      noticePeriodDays: details?.noticePeriodDays,
      contractStartDate: date(details?.contractStartDate),
      contractEndDate: date(details?.contractEndDate),
      exitDate: date(details?.exitDate),
      exitReason: text(details?.exitReason),
    };
  }

  private photoStorage(): DocumentStorage {
    if (!this.documentStorage)
      throw new BadRequestException(
        "Secure profile photo storage is unavailable",
      );
    return this.documentStorage;
  }

  async uploadProfilePhoto(
    user: JwtPayload,
    employeeId: string,
    file?: UploadedFile,
  ) {
    const storage = this.photoStorage();
    const organizationId = this.getOrgId(user);
    const scope = await this.assertEmployeeInScope(
      user,
      organizationId,
      employeeId,
    );
    if (!file?.buffer?.length)
      throw new BadRequestException("Select a PNG or JPG profile image");
    const extension = /\.([a-z0-9]+)$/i
      .exec(file.originalname)?.[1]
      ?.toLowerCase();
    if (
      !["image/png", "image/jpeg"].includes(file.mimetype) ||
      !["png", "jpg", "jpeg"].includes(extension ?? "") ||
      (file.mimetype === "image/png" && extension !== "png") ||
      (file.mimetype === "image/jpeg" &&
        !["jpg", "jpeg"].includes(extension ?? ""))
    )
      throw new BadRequestException(
        "Profile images must be PNG or JPG/JPEG files with a matching extension",
      );
    const employee = await this.prisma.employeeProfile.findFirst({
      where: {
        id: employeeId,
        organizationId,
        deletedAt: null,
        ...(scope.userId ? { userId: scope.userId } : {}),
      },
      select: { id: true, userId: true, user: { select: { avatarUrl: true } } },
    });
    if (!employee) throw new NotFoundException("Employee not found");
    const stored = await storage.save(file, {
      organizationId,
      ownerId: employee.id,
      category: "profile-photos",
    });
    const reference = `profile-photo:${file.mimetype}:${stored.storageKey}`;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: employee.userId },
          data: { avatarUrl: reference },
        });
        await tx.auditLog.create({
          data: {
            organizationId,
            userId: user.sub,
            action: "employee.profile_photo.upload",
            entityType: "EmployeeProfile",
            entityId: employee.id,
            newValues: { mimeType: file.mimetype, size: file.buffer.length },
          },
        });
      });
    } catch (error) {
      await storage.remove(stored.storageKey);
      throw error;
    }
    if (employee.user.avatarUrl?.startsWith("profile-photo:")) {
      await storage
        .remove(employee.user.avatarUrl.split(":").at(-1)!)
        .catch(() => undefined);
    }
    return { success: true, avatarUrl: reference };
  }

  async removeProfilePhoto(user: JwtPayload, employeeId: string) {
    const storage = this.photoStorage();
    const organizationId = this.getOrgId(user);
    const scope = await this.assertEmployeeInScope(
      user,
      organizationId,
      employeeId,
    );
    const employee = await this.prisma.employeeProfile.findFirst({
      where: {
        id: employeeId,
        organizationId,
        deletedAt: null,
        ...(scope.userId ? { userId: scope.userId } : {}),
      },
      select: { id: true, userId: true, user: { select: { avatarUrl: true } } },
    });
    if (!employee) throw new NotFoundException("Employee not found");
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: employee.userId },
        data: { avatarUrl: null },
      });
      await tx.auditLog.create({
        data: {
          organizationId,
          userId: user.sub,
          action: "employee.profile_photo.remove",
          entityType: "EmployeeProfile",
          entityId: employee.id,
        },
      });
    });
    if (employee.user.avatarUrl?.startsWith("profile-photo:"))
      await storage.remove(employee.user.avatarUrl.split(":").at(-1)!);
    return { success: true };
  }

  async importCsv(user: JwtPayload, file?: UploadedFile) {
    return this.processImport(user, file, true);
  }

  async previewImport(user: JwtPayload, file?: UploadedFile) {
    return this.processImport(user, file, false);
  }

  private async processImport(
    user: JwtPayload,
    file: UploadedFile | undefined,
    execute: boolean,
  ) {
    const rows = parseEmployeeFile(file);
    const orgId = this.getOrgId(user);
    const seenEmails = new Set<string>();
    const seenEmployeeIds = new Set<string>();
    const results: {
      row: number;
      email?: string;
      status: "valid" | "created" | "duplicate" | "failed";
      reason?: string;
      employeeId?: string;
      accountProvisioning?: string;
      invitationDelivery?: string;
    }[] = [];
    for (let index = 0; index < rows.length; index += 1) {
      const raw = rows[index]!;
      const row = Object.fromEntries(
        Object.entries(raw).map(([key, value]) => [key, value.trim()]),
      ) as Record<string, string>;
      row.workEmail = (row.workEmail ?? "").toLowerCase();
      if (row.personalEmail)
        row.personalEmail = row.personalEmail.toLowerCase();
      const invalidDate = ["hireDate", "dateOfBirth"].find(
        (key) => row[key] && !this.isCalendarDate(row[key]!),
      );
      if (invalidDate) {
        results.push({
          row: index + 2,
          email: row.workEmail,
          status: "failed",
          reason: `${invalidDate} must use a valid YYYY-MM-DD date`,
        });
        continue;
      }
      if (row.phone) {
        const digits = row.phone.replace(/\D/g, "");
        if (
          !/^\+?[\d\s().-]+$/.test(row.phone) ||
          digits.length < 7 ||
          digits.length > 15
        ) {
          results.push({
            row: index + 2,
            email: row.workEmail,
            status: "failed",
            reason:
              "phone must contain 7 to 15 digits and use a supported phone format",
          });
          continue;
        }
        row.phone = `${row.phone.startsWith("+") ? "+" : ""}${digits}`;
      }
      const emailKey = row.workEmail?.toLowerCase();
      if (emailKey && seenEmails.has(emailKey)) {
        results.push({
          row: index + 2,
          email: row.workEmail,
          status: "duplicate",
          reason: "Duplicate work email in this file",
        });
        continue;
      }
      if (emailKey) seenEmails.add(emailKey);
      if (row.employeeId && seenEmployeeIds.has(row.employeeId)) {
        results.push({
          row: index + 2,
          email: row.workEmail,
          status: "duplicate",
          reason: "Duplicate employee ID in this file",
        });
        continue;
      }
      if (row.employeeId) seenEmployeeIds.add(row.employeeId);
      const required = new Set([
        "firstName",
        "lastName",
        "workEmail",
        "hireDate",
        "employmentType",
      ]);
      const dtoInput = Object.fromEntries(
        Object.entries(row).filter(
          ([key, value]) => required.has(key) || value !== "",
        ),
      );
      const dto = plainToInstance(CreateEmployeeDto, dtoInput);
      const validationErrors = await validate(dto, {
        whitelist: true,
        forbidNonWhitelisted: true,
      });
      if (validationErrors.length) {
        const messages = validationErrors.flatMap((item) =>
          Object.values(item.constraints ?? {}),
        );
        results.push({
          row: index + 2,
          email: row.workEmail,
          status: "failed",
          reason: messages.join("; ") || "Invalid row",
        });
        continue;
      }
      const existingUser = await this.prisma.user.findFirst({
        where: { email: { equals: dto.workEmail, mode: "insensitive" } },
        select: { id: true },
      });
      if (existingUser) {
        const existingEmployee = await this.prisma.employeeProfile.findFirst({
          where: { organizationId: orgId, userId: existingUser.id },
          select: { id: true },
        });
        if (existingEmployee) {
          results.push({
            row: index + 2,
            email: row.workEmail,
            status: "duplicate",
            reason: "Employee account already exists in this organization",
          });
          continue;
        }
      }
      if (row.employeeId) {
        const existingEmployee = await this.prisma.employeeProfile.findFirst({
          where: { organizationId: orgId, employeeId: row.employeeId },
          select: { id: true },
        });
        if (existingEmployee) {
          results.push({
            row: index + 2,
            email: row.workEmail,
            status: "duplicate",
            reason: "Employee ID already exists in this organization",
          });
          continue;
        }
      }
      try {
        await this.requireDepartmentWhenConfigured(this.prisma, orgId, dto.departmentId);
        await this.validateRelations(this.prisma, orgId, {
          branchId: dto.branchId,
          departmentId: dto.departmentId,
          designationId: dto.designationId,
          managerId: dto.managerId,
        });
        if (!execute) {
          results.push({
            row: index + 2,
            email: row.workEmail,
            status: "valid",
          });
          continue;
        }
        const created = await this.create(user, dto);
        results.push({
          row: index + 2,
          email: row.workEmail,
          status: "created",
          employeeId: created.employeeId,
          accountProvisioning: created.accountProvisioning,
          invitationDelivery: created.invitation.delivery,
        });
      } catch (error) {
        const cause = error as {
          response?: { message?: string | string[] };
          message?: string;
        };
        const reason =
          cause.response?.message ?? cause.message ?? "Import failed";
        const text = Array.isArray(reason) ? reason.join("; ") : reason;
        results.push({
          row: index + 2,
          email: row.workEmail,
          status: /already in use|already exists/i.test(text)
            ? "duplicate"
            : "failed",
          reason: text,
        });
      }
    }
    const created = results.filter((row) => row.status === "created").length;
    const duplicate = results.filter(
      (row) => row.status === "duplicate",
    ).length;
    const failed = results.filter((row) => row.status === "failed").length;
    const accountsCreated = results.filter(
      (row) =>
        row.status === "created" && row.accountProvisioning === "CREATED",
    ).length;
    const existingAccountsLinked = results.filter(
      (row) =>
        row.status === "created" &&
        row.accountProvisioning === "LINKED_EXISTING",
    ).length;
    const invitationsSent = results.filter(
      (row) => row.status === "created" && row.invitationDelivery === "SENT",
    ).length;
    const invitationsQueued = results.filter(
      (row) => row.status === "created" && row.invitationDelivery === "QUEUED",
    ).length;
    const invitationsFailed = results.filter(
      (row) => row.status === "created" && row.invitationDelivery === "FAILED",
    ).length;
    const invitationsDisabled = results.filter(
      (row) =>
        row.status === "created" && row.invitationDelivery === "DISABLED",
    ).length;
    if (execute)
      await this.prisma.auditLog.create({
        data: {
          userId: user.sub,
          organizationId: orgId,
          action: "employee.csv_import",
          entityType: "EmployeeImport",
          entityId: "batch",
          newValues: { rows: rows.length, created, duplicate, failed },
        },
      });
    return {
      total: rows.length,
      valid: results.filter((row) => row.status === "valid").length,
      created,
      duplicate,
      failed,
      accountsCreated,
      existingAccountsLinked,
      invitationsQueued,
      invitationsSent,
      invitationsFailed,
      invitationsDisabled,
      employeesRequiringCorrection:
        failed + invitationsFailed + invitationsDisabled,
      preview: !execute,
      invitations: execute ? "queued_for_delivery" : undefined,
      results,
    };
  }

  private isCalendarDate(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split("-").map(Number) as [
      number,
      number,
      number,
    ];
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }

  private async requireDepartmentWhenConfigured(
    client: PrismaService | Prisma.TransactionClient,
    organizationId: string,
    departmentId?: string | null,
  ): Promise<void> {
    const configuredDepartments = await client.department.count({
      where: { organizationId, deletedAt: null, isActive: true },
    });
    if (configuredDepartments > 0 && !departmentId) {
      throw new BadRequestException(
        "Select a department before creating or saving this employee. This organization has departments configured.",
      );
    }
  }

  private async validateRelations(
    client: PrismaService | Prisma.TransactionClient,
    orgId: string,
    data: {
      branchId?: string | null;
      departmentId?: string | null;
      designationId?: string | null;
      managerId?: string | null;
    },
    currentEmployeeId?: string,
  ) {
    let branch: { id: string; name: string } | null = null;
    let department: { id: string; name: string } | null = null;
    let designation: { id: string; name: string } | null = null;
    if (data.branchId) {
      branch = await client.branch.findFirst({
        where: { id: data.branchId, organizationId: orgId, deletedAt: null },
        select: { id: true, name: true },
      });
      if (!branch)
        throw new BadRequestException("Branch not found in organization");
    }
    if (data.departmentId) {
      const dept = await client.department.findFirst({
        where: {
          id: data.departmentId,
          organizationId: orgId,
          deletedAt: null,
        },
        select: { id: true, name: true, isActive: true },
      });
      if (!dept)
        throw new BadRequestException("Department not found in organization");
      if (dept.isActive === false && currentEmployeeId) {
        const current = await client.employeeProfile.findFirst({
          where: { id: currentEmployeeId, organizationId: orgId, deletedAt: null },
          select: { departmentId: true },
        });
        if (current?.departmentId !== data.departmentId) throw new BadRequestException('Archived departments cannot receive new employee assignments');
      } else if (dept.isActive === false) {
        throw new BadRequestException('Archived departments cannot receive new employee assignments');
      }
      department = dept;
    }
    if (data.designationId) {
      const des = await client.designation.findFirst({
        where: {
          id: data.designationId,
          organizationId: orgId,
          deletedAt: null,
        },
        select: { id: true, name: true },
      });
      if (!des)
        throw new BadRequestException("Designation not found in organization");
      designation = des;
    }
    if (data.managerId) {
      if (currentEmployeeId && data.managerId === currentEmployeeId) {
        throw new BadRequestException("Employee cannot be their own manager");
      }
      const mgr = await client.employeeProfile.findFirst({
        where: {
          id: data.managerId,
          organizationId: orgId,
          deletedAt: null,
          employmentStatus: "ACTIVE",
        },
        select: { id: true },
      });
      if (!mgr)
        throw new BadRequestException(
          "Active reporting manager not found in organization",
        );
    }
    return { branch, department, designation };
  }

  private async lockEmployeeForHistoryChange(
    tx: Prisma.TransactionClient,
    orgId: string,
    employeeId: string,
    includeArchived = false,
  ) {
    const employees = includeArchived
      ? await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "EmployeeProfile"
          WHERE "id" = ${employeeId} AND "organizationId" = ${orgId}
          FOR UPDATE
        `
      : await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "EmployeeProfile"
          WHERE "id" = ${employeeId} AND "organizationId" = ${orgId}
            AND "deletedAt" IS NULL
          FOR UPDATE
        `;
    if (employees.length === 0)
      throw new NotFoundException("Employee not found");
  }

  private async getNextHistoryEffectiveFrom(
    tx: Prisma.TransactionClient,
    previousRecord: { effectiveFrom: Date } | null,
  ): Promise<Date> {
    const [databaseClock] = await tx.$queryRaw<{ now: Date }[]>`
      SELECT clock_timestamp() AS "now"
    `;
    const now = databaseClock?.now;
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
      throw new Error("Unable to determine employment history effective date");
    }

    if (!previousRecord) return now;
    const previousEffectiveFrom = previousRecord.effectiveFrom.getTime();
    const currentTime = now.getTime();
    if (previousEffectiveFrom > currentTime) {
      throw new ConflictException(
        "Cannot record an employment change because the current employment history is future-dated",
      );
    }

    // EmploymentRecord timestamps have millisecond precision in PostgreSQL.
    return new Date(Math.max(currentTime, previousEffectiveFrom + 1));
  }

  async findAll(user: JwtPayload, query: QueryEmployeesDto) {
    const orgId = this.getOrgId(user);
    if (query.archived && !user.permissions?.includes("employees.deactivate")) {
      throw new ForbiddenException("You do not have permission to view archived employee records");
    }
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const skip = (page - 1) * pageSize;

    const where: Prisma.EmployeeProfileWhereInput = {
      organizationId: orgId,
      deletedAt: query.archived ? { not: null } : null,
      ...this.getScopeWhere(await this.getEmployeeAccessScope(user, orgId)),
    };

    if (query.status) where.employmentStatus = query.status;
    if (query.departmentId) where.departmentId = query.departmentId;
    else if (query.unassignedDepartment) where.departmentId = null;
    if (query.branchId) where.branchId = query.branchId;
    if (query.designationId) where.designationId = query.designationId;

    if (query.search) {
      const s = query.search.trim();
      where.OR = [
        { employeeId: { contains: s, mode: "insensitive" } },
        { user: { firstName: { contains: s, mode: "insensitive" } } },
        { user: { lastName: { contains: s, mode: "insensitive" } } },
        { user: { email: { contains: s, mode: "insensitive" } } },
        { department: { name: { contains: s, mode: "insensitive" } } },
        { designation: { name: { contains: s, mode: "insensitive" } } },
        { branch: { name: { contains: s, mode: "insensitive" } } },
      ];
    }

    const direction = query.sortDir ?? "asc";
    const orderBy: Prisma.EmployeeProfileOrderByWithRelationInput[] = (() => {
      switch (query.sortBy) {
        case "name": return [{ user: { firstName: direction } }, { user: { lastName: direction } }, { id: "asc" }];
        case "employeeId": return [{ employeeId: direction }, { id: "asc" }];
        case "email": return [{ user: { email: direction } }, { id: "asc" }];
        case "department": return [{ department: { name: direction } }, { id: "asc" }];
        case "designation": return [{ designation: { name: direction } }, { id: "asc" }];
        case "branch": return [{ branch: { name: direction } }, { id: "asc" }];
        case "hireDate": return [{ hireDate: direction }, { id: "asc" }];
        case "status": return [{ employmentStatus: direction }, { id: "asc" }];
        default: return [{ createdAt: "desc" }, { id: "asc" }];
      }
    })();

    const [items, total] = await this.prisma.$transaction([
      this.prisma.employeeProfile.findMany({
        where,
        skip,
        take: pageSize,
        orderBy,
        select: {
          id: true,
          employeeId: true,
          userId: true,
          branchId: true,
          departmentId: true,
          designationId: true,
          hireDate: true,
          employmentType: true,
          employmentStatus: true,
          managerId: true,
          createdAt: true,
          updatedAt: true,
          user: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              phone: true,
              avatarUrl: true,
            },
          },
          department: { select: { id: true, name: true } },
          designation: { select: { id: true, name: true } },
          branch: { select: { id: true, name: true } },
          manager: {
            select: {
              id: true,
              employeeId: true,
              user: { select: { firstName: true, lastName: true } },
            },
          },
        },
      }),
      this.prisma.employeeProfile.count({ where }),
    ]);

    return {
      data: items,
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  async findMe(user: JwtPayload) {
    const orgId = this.getOrgId(user);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const employee = await this.prisma.employeeProfile.findFirst({
      where: { userId: user.sub, organizationId: orgId, deletedAt: null },
      select: {
        id: true,
        employeeId: true,
        hireDate: true,
        employmentType: true,
        employmentStatus: true,
        dateOfBirth: true,
        gender: true,
        nationality: true,
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true, city: true } },
        manager: {
          select: {
            employeeId: true,
            user: { select: { firstName: true, lastName: true } },
          },
        },
        profileDetails: true,
        organization: { select: { id: true, name: true } },
        shiftAssignments: {
          where: {
            effectiveFrom: { lte: today },
            OR: [{ effectiveTo: null }, { effectiveTo: { gte: today } }],
          },
          orderBy: { effectiveFrom: "desc" },
          take: 1,
          select: { shift: { select: { id: true, name: true } } },
        },
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            avatarUrl: true,
          },
        },
      },
    });
    if (!employee)
      throw new NotFoundException("Your employee profile was not found");
    const { shiftAssignments, ...profile } = employee;
    return { ...profile, workShift: shiftAssignments?.[0]?.shift ?? null };
  }

  async updateMe(user: JwtPayload, dto: UpdateOwnProfileDto) {
    const orgId = this.getOrgId(user);
    await this.prisma.$transaction(async (tx) => {
      const employee = await tx.employeeProfile.findFirst({
        where: { userId: user.sub, organizationId: orgId, deletedAt: null },
        select: {
          id: true,
          userId: true,
          dateOfBirth: true,
          gender: true,
          nationality: true,
        },
      });
      if (!employee)
        throw new NotFoundException("Your employee profile was not found");
      const userData: Prisma.UserUpdateInput = {
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
      };
      if (
        dto.firstName !== undefined ||
        dto.lastName !== undefined ||
        dto.phone !== undefined
      ) {
        await tx.user.update({
          where: { id: employee.userId },
          data: userData,
        });
      }
      const profileData: Prisma.EmployeeProfileUpdateInput = {
        dateOfBirth:
          dto.dateOfBirth === undefined
            ? undefined
            : dto.dateOfBirth === null
              ? null
              : new Date(dto.dateOfBirth),
        gender: dto.gender,
        nationality: dto.nationality,
      };
      if (
        dto.dateOfBirth !== undefined ||
        dto.gender !== undefined ||
        dto.nationality !== undefined
      ) {
        await tx.employeeProfile.update({
          where: { id: employee.id },
          data: profileData,
        });
      }
      await tx.auditLog.create({
        data: {
          userId: user.sub,
          organizationId: orgId,
          action: "employee.self_profile.update",
          entityType: "EmployeeProfile",
          entityId: employee.id,
          newValues: { changedFields: Object.keys(dto) },
        },
      });
    });
    return this.findMe(user);
  }

  async findOne(user: JwtPayload, id: string) {
    const orgId = this.getOrgId(user);
    const scope = await this.assertEmployeeInScope(user, orgId, id);
    const employee = await this.prisma.employeeProfile.findFirst({
      where: {
        id,
        organizationId: orgId,
        deletedAt: null,
        ...(scope.userId ? { userId: scope.userId } : {}),
      },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            avatarUrl: true,
          },
        },
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
        manager: {
          select: {
            id: true,
            employeeId: true,
            user: { select: { firstName: true, lastName: true } },
          },
        },
      },
    });
    if (!employee) throw new NotFoundException("Employee not found");
    return employee;
  }

  async findProfile(user: JwtPayload, id: string) {
    const organizationId = this.getOrgId(user);
    const scope = await this.assertEmployeeInScope(user, organizationId, id);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const employee = await this.prisma.employeeProfile.findFirst({
      where: {
        id,
        organizationId,
        deletedAt: null,
        ...(scope.userId ? { userId: scope.userId } : {}),
      },
      include: {
        organization: { select: { id: true, name: true } },
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            avatarUrl: true,
            memberships: {
              where: { organizationId, isActive: true },
              take: 1,
              select: { role: { select: { key: true, name: true } } },
            },
          },
        },
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true, city: true, country: true } },
        manager: {
          select: {
            id: true,
            employeeId: true,
            user: { select: { firstName: true, lastName: true } },
          },
        },
        profileDetails: true,
        shiftAssignments: {
          where: {
            effectiveFrom: { lte: today },
            OR: [{ effectiveTo: null }, { effectiveTo: { gte: today } }],
          },
          orderBy: { effectiveFrom: "desc" },
          take: 1,
          select: {
            id: true,
            effectiveFrom: true,
            effectiveTo: true,
            shift: { select: { id: true, name: true } },
          },
        },
      },
    });
    if (!employee) throw new NotFoundException("Employee not found");
    const membership = employee.user.memberships[0];
    return {
      ...employee,
      user: {
        id: employee.user.id,
        firstName: employee.user.firstName,
        lastName: employee.user.lastName,
        email: employee.user.email,
        phone: employee.user.phone,
        avatarUrl: employee.user.avatarUrl,
      },
      employeeRole: membership?.role?.name ?? membership?.role?.key ?? null,
      workShift: employee.shiftAssignments[0]?.shift ?? null,
    };
  }

  async getStats(user: JwtPayload) {
    const orgId = this.getOrgId(user);
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const employeeScope = user.role === "employee" ? { userId: user.sub } : {};

    const [total, active, onLeave, newJoiners] = await this.prisma.$transaction(
      [
        this.prisma.employeeProfile.count({
          where: { organizationId: orgId, deletedAt: null, ...employeeScope },
        }),
        this.prisma.employeeProfile.count({
          where: {
            organizationId: orgId,
            deletedAt: null,
            employmentStatus: "ACTIVE",
            ...employeeScope,
          },
        }),
        this.prisma.employeeProfile.count({
          where: {
            organizationId: orgId,
            deletedAt: null,
            employmentStatus: "LEAVE_WITHOUT_PAY",
            ...employeeScope,
          },
        }),
        this.prisma.employeeProfile.count({
          where: {
            organizationId: orgId,
            deletedAt: null,
            hireDate: { gte: thirtyDaysAgo },
            ...employeeScope,
          },
        }),
      ],
    );

    return { total, active, onLeave, newJoiners };
  }

  async getDataQualityReport(user: JwtPayload) {
    const organizationId = this.getOrgId(user);
    return this.prisma.$transaction(async (tx) => {
      const [profiles, assignments] = await Promise.all([
        tx.employeeProfile.findMany({
          where: { organizationId },
          select: {
            id: true,
            employeeId: true,
            hireDate: true,
            employmentStatus: true,
            deletedAt: true,
            departmentId: true,
            department: { select: { id: true, organizationId: true } },
            managerId: true,
            profileDetails: { select: { exitDate: true } },
            user: { select: { email: true, phone: true } },
          },
        }),
        tx.employeeSalaryAssignment.findMany({
          where: { organizationId },
          select: {
            id: true,
            organizationId: true,
            employeeProfileId: true,
            effectiveFrom: true,
            effectiveTo: true,
            salaryStructureId: true,
            salaryStructure: { select: { id: true, organizationId: true } },
          },
        }),
      ]);
      return buildEmployeeDataQualityReport(organizationId, profiles, assignments);
    });
  }

  async create(user: JwtPayload, dto: CreateEmployeeDto, requestId?: string) {
    if (Boolean(dto.initialPassword) !== Boolean(dto.confirmPassword) || (dto.initialPassword && dto.initialPassword !== dto.confirmPassword)) throw new BadRequestException('PASSWORDS_DO_NOT_MATCH');
    const orgId = this.getOrgId(user);
    const email = normalizeEmployeeEmail(dto.workEmail);
    const dateIssue = employeeDateValidationIssue({ hireDate: dto.hireDate, dateOfBirth: dto.dateOfBirth, exitDate: dto.profileDetails?.exitDate, contractStartDate: dto.profileDetails?.contractStartDate, contractEndDate: dto.profileDetails?.contractEndDate });
    if (dateIssue) throw new BadRequestException({ code: dateIssue, message: 'Employee dates must be valid and chronologically consistent.' });
    const transactionInvocationStartedAt = performance.now();
    const diagnostics: EmployeeCreateDiagnostics = {
      currentPhase: "transaction_acquisition",
      currentPhaseDurationMs: 0,
      completedPhaseTimingsMs: {},
      provisioningOperationTimingsMs: {},
      currentProvisioningOperation: null,
      currentProvisioningOperationDurationMs: 0,
      profileOperationTimingsMs: {},
      currentProfileOperation: null,
      currentProfileOperationDurationMs: 0,
      totalTransactionCallbackDurationMs: null,
      organizationLockAcquired: false,
    };
    const safeRequestId =
      typeof requestId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        requestId,
      )
        ? requestId
        : undefined;
    let emailQueueDiagnostics: { organizationId: string; employeeId: string; accountAccess: "QUEUED" | "DISABLED"; accountAccessNotificationId?: string; welcome: "QUEUED" | "DISABLED"; welcomeNotificationId?: string } | undefined;
    const runPhase = async <T>(
      phase: EmployeeCreatePhase,
      operation: () => Promise<T>,
    ): Promise<T> => {
      diagnostics.currentPhase = phase;
      const startedAt = performance.now();
      try {
        const result = await operation();
        const durationMs =
          Math.round((performance.now() - startedAt) * 100) / 100;
        diagnostics.completedPhaseTimingsMs[phase] = durationMs;
        diagnostics.currentPhaseDurationMs = durationMs;
        return result;
      } catch (error) {
        diagnostics.currentPhaseDurationMs =
          Math.round((performance.now() - startedAt) * 100) / 100;
        throw error;
      }
    };
    const runProvisioningOperation = async <T>(
      operationName: EmployeeCreateProvisioningOperation,
      operation: () => Promise<T>,
    ): Promise<T> => {
      diagnostics.currentProvisioningOperation = operationName;
      const startedAt = performance.now();
      try {
        const result = await operation();
        const durationMs =
          Math.round((performance.now() - startedAt) * 100) / 100;
        diagnostics.provisioningOperationTimingsMs[operationName] = durationMs;
        diagnostics.currentProvisioningOperation = null;
        diagnostics.currentProvisioningOperationDurationMs = 0;
        return result;
      } catch (error) {
        diagnostics.currentProvisioningOperationDurationMs =
          Math.round((performance.now() - startedAt) * 100) / 100;
        throw error;
      }
    };
    const recordProvisioningReuse = (
      operationName: "existing_user_reuse" | "existing_membership_reuse",
    ) => {
      diagnostics.provisioningOperationTimingsMs[operationName] = 0;
      diagnostics.currentProvisioningOperation = null;
      diagnostics.currentProvisioningOperationDurationMs = 0;
    };
    const runProfileOperation = async <T>(
      operationName: EmployeeCreateProfileOperation,
      operation: () => Promise<T>,
    ): Promise<T> => {
      diagnostics.currentProfileOperation = operationName;
      const startedAt = performance.now();
      try {
        const result = await operation();
        diagnostics.profileOperationTimingsMs[operationName] =
          Math.round((performance.now() - startedAt) * 100) / 100;
        diagnostics.currentProfileOperation = null;
        diagnostics.currentProfileOperationDurationMs = 0;
        return result;
      } catch (error) {
        diagnostics.currentProfileOperationDurationMs =
          Math.round((performance.now() - startedAt) * 100) / 100;
        throw error;
      }
    };
    const emitDiagnostics = (status: "succeeded" | "failed") => {
      const totalTransactionDurationMs =
        Math.round((performance.now() - transactionInvocationStartedAt) * 100) /
        100;
      const currentPhaseDurationMs =
        diagnostics.totalTransactionCallbackDurationMs === null &&
        diagnostics.currentPhase === "transaction_acquisition"
          ? totalTransactionDurationMs
          : diagnostics.currentPhaseDurationMs;
      try {
        const event = JSON.stringify({
          event: "employee.create.transaction_diagnostics",
          ...(safeRequestId ? { requestId: safeRequestId } : {}),
          status,
          ...(emailQueueDiagnostics ? { emailQueue: emailQueueDiagnostics } : {}),
          currentPhase: diagnostics.currentPhase,
          currentPhaseDurationMs,
          currentProvisioningOperation:
            diagnostics.currentProvisioningOperation,
          currentProvisioningOperationDurationMs:
            diagnostics.currentProvisioningOperationDurationMs,
          provisioningOperationTimingsMs:
            diagnostics.provisioningOperationTimingsMs,
          currentProfileOperation: diagnostics.currentProfileOperation,
          currentProfileOperationDurationMs:
            diagnostics.currentProfileOperationDurationMs,
          profileOperationTimingsMs: diagnostics.profileOperationTimingsMs,
          totalTransactionCallbackDurationMs:
            diagnostics.totalTransactionCallbackDurationMs,
          totalTransactionDurationMs,
          organizationLockAcquired: diagnostics.organizationLockAcquired,
          completedPhaseTimingsMs: diagnostics.completedPhaseTimingsMs,
        });
        if (status === "failed") this.logger.error(event);
        else this.logger.log(event);
      } catch {
        // Diagnostics must never change employee creation or replace its error.
      }
    };

    try {
      const provisioned = await this.prisma.$transaction(
        async (tx) => {
          const callbackStartedAt = performance.now();
          try {
            let organizationContext: {
              id: string;
              settings: Prisma.JsonValue;
              name: string;
              email: string | null;
              deletedAt: Date | null;
            } | null = null;
            // Serialize employee creation per organization so concurrent requests
            // cannot both pass a quota check at the same time.
            await runPhase("organization_lock_acquisition", async () => {
              const organizations = await tx.$queryRaw<
                {
                  id: string;
                  settings: Prisma.JsonValue;
                  name: string;
                  email: string | null;
                  deletedAt: Date | null;
                }[]
              >`
              SELECT "id", "settings", "name", "email", "deletedAt"
              FROM "Organization"
              WHERE "id" = ${orgId}
              FOR UPDATE
            `;
              organizationContext = organizations[0] ?? null;
              diagnostics.organizationLockAcquired = true;
            });

            const { existingUser, existingMembership } = await runPhase(
              "identity_membership_checks",
              async () => {
                const foundUser = await tx.user.findFirst({
                  where: {
                    email: { equals: email, mode: "insensitive" },
                    deletedAt: null,
                  },
                  select: {
                    id: true,
                    isActive: true,
                    emailVerified: true,
                    passwordHash: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                    phone: true,
                    avatarUrl: true,
                  },
                });
                if (foundUser) {
                  const alreadyLinked = await tx.employeeProfile.findFirst({
                    where: {
                      userId: foundUser.id,
                      organizationId: orgId,
                      deletedAt: null,
                    },
                    select: { id: true },
                  });
                  if (alreadyLinked)
                    throw new ConflictException(
                      "An employee record is already linked to this account in this organization",
                    );
                }
                if (
                  foundUser &&
                  (!foundUser.isActive ||
                    !foundUser.emailVerified ||
                    !foundUser.passwordHash)
                ) {
                  throw new ConflictException(
                    "An account with this email is pending activation or inactive. Resolve its existing account invitation before creating another employee record.",
                  );
                }
                const membership = foundUser
                  ? await tx.organizationMembership.findUnique({
                      where: {
                        userId_organizationId: {
                          userId: foundUser.id,
                          organizationId: orgId,
                        },
                      },
                      select: { id: true, role: { select: { key: true } } },
                    })
                  : null;
                if (membership && membership.role?.key !== "employee") {
                  throw new ConflictException(
                    "This account already has a different organization role and cannot be linked as an employee.",
                  );
                }
                return {
                  existingUser: foundUser,
                  existingMembership: membership,
                };
              },
            );

            await runPhase(
              "billable_user_and_employee_entitlement_checks",
              async () => {
                await this.planEntitlements.enforceEmployeeCreationEntitlements(
                  tx,
                  orgId,
                  Boolean(existingMembership),
                );
              },
            );

            const validatedRelations = await runPhase(
              "organization_relation_validation",
              async () => {
                await this.requireDepartmentWhenConfigured(tx, orgId, dto.departmentId);
                return this.validateRelations(tx, orgId, {
                  branchId: dto.branchId,
                  departmentId: dto.departmentId,
                  designationId: dto.designationId,
                  managerId: dto.managerId,
                });
              },
            );

            const employeeId = await runPhase(
              "employee_id_generation",
              async () => {
                // Preserve explicitly supplied employee IDs (for imports and admin entry).
                // The organization row lock keeps the uniqueness check and insert atomic.
                const suppliedId = dto.employeeId?.trim();
                const settings =
                  organizationContext?.deletedAt === null
                    ? organizationContext.settings
                    : {};
                const id =
                  suppliedId ||
                  (await this.generateEmployeeId(orgId, tx, settings));
                // The generator already checks its candidate while the organization
                // lock is held. Keep the explicit duplicate check for caller-supplied IDs.
                if (suppliedId) {
                  const existing = await tx.employeeProfile.findFirst({
                    where: { organizationId: orgId, employeeId: id },
                  });
                  if (existing)
                    throw new BadRequestException("Employee ID already exists");
                }
                return id;
              },
            );

            const { createdUser, invitation, rawActivationToken } =
              await runPhase(
                "user_membership_invitation_provisioning",
                async () => {
                  diagnostics.currentProvisioningOperation = null;
                  const employeeRole = await runProvisioningOperation(
                    "employee_role_lookup",
                    () =>
                      tx.role.findFirst({
                        where: {
                          organizationId: orgId,
                          key: "employee",
                          scope: "ORGANIZATION",
                        },
                        select: { id: true },
                      }),
                  );
                  if (!employeeRole)
                    throw new ConflictException(
                      "The employee role is not configured for this organization",
                    );
                  let provisionedUser: {
                    id: string;
                    firstName: string;
                    lastName: string;
                    email: string;
                    phone: string | null;
                    avatarUrl: string | null;
                  };
                  if (existingUser) {
                    recordProvisioningReuse("existing_user_reuse");
                    provisionedUser = existingUser;
                  } else {
                    provisionedUser = await runProvisioningOperation(
                      "user_creation",
                      () =>
                        tx.user.create({
                          data: {
                            email,
                            firstName: dto.firstName,
                            lastName: dto.lastName,
                            phone: dto.phone,
                            isActive: Boolean(dto.initialPassword),
                            emailVerified: Boolean(dto.initialPassword),
                            passwordHash: dto.initialPassword ? hashPassword(dto.initialPassword) : null,
                          },
                          select: {
                            id: true,
                            firstName: true,
                            lastName: true,
                            email: true,
                            phone: true,
                            avatarUrl: true,
                          },
                        }),
                    );
                  }
                  if (!existingMembership)
                    await runProvisioningOperation("membership_creation", () =>
                      tx.organizationMembership.create({
                        data: {
                          userId: provisionedUser.id,
                          organizationId: orgId,
                          roleId: employeeRole.id,
                          isActive: true,
                          invitedById: user.sub,
                          invitedAt: new Date(),
                        },
                      }),
                    );
                  else recordProvisioningReuse("existing_membership_reuse");
                  const activationToken = existingUser || dto.initialPassword ? null : randomTokenBase64Url();
                  const createdInvitation = activationToken
                    ? await runProvisioningOperation(
                        "invitation_creation",
                        () =>
                          tx.organizationInvitation.create({
                            data: {
                              organizationId: orgId,
                              email,
                              roleId: employeeRole.id,
                              tokenHash: sha256(activationToken),
                              expiresAt: new Date(
                                Date.now() + 30 * 24 * 60 * 60 * 1000,
                              ),
                              invitedById: user.sub,
                              status: "PENDING",
                            },
                            select: { id: true, expiresAt: true },
                          }),
                      )
                    : null;
                  if (!activationToken)
                    diagnostics.provisioningOperationTimingsMs.invitation_creation = 0;
                  diagnostics.currentProvisioningOperation = null;
                  return {
                    createdUser: provisionedUser,
                    invitation: createdInvitation,
                    rawActivationToken: activationToken,
                  };
                },
              );

            const profile = await runPhase(
              "employee_profile_and_related_records",
              async () => {
                const createdProfile = await runProfileOperation(
                  "employee_profile_create_with_nested_details_and_initial_history",
                  () =>
                    tx.employeeProfile.create({
                      data: {
                        userId: createdUser.id,
                        organizationId: orgId,
                        employeeId,
                        branchId: dto.branchId,
                        departmentId: dto.departmentId,
                        designationId: dto.designationId,
                        hireDate: new Date(dto.hireDate),
                        employmentType: dto.employmentType,
                        employmentStatus: dto.employmentStatus ?? "ACTIVE",
                        managerId: dto.managerId,
                        dateOfBirth: dto.dateOfBirth
                          ? new Date(dto.dateOfBirth)
                          : null,
                        gender: dto.gender,
                        nationality: dto.nationality,
                        profileDetails: {
                          create: this.profileDetailsData(
                            dto.profileDetails,
                            dto.personalEmail,
                          ),
                        },
                        employmentRecords: {
                          create: {
                            effectiveFrom: new Date(dto.hireDate),
                            departmentId: dto.departmentId,
                            branchId: dto.branchId,
                            designationId: dto.designationId,
                            employmentType: dto.employmentType,
                            employmentStatus: dto.employmentStatus ?? "ACTIVE",
                            changedById: user.sub,
                            reason: "Initial hire",
                          },
                        },
                      },
                    }),
                );
                return {
                  ...createdProfile,
                  user: {
                    id: createdUser.id,
                    firstName: createdUser.firstName,
                    lastName: createdUser.lastName,
                    email: createdUser.email,
                    phone: createdUser.phone,
                    avatarUrl: createdUser.avatarUrl,
                  },
                  department: validatedRelations.department,
                  designation: validatedRelations.designation,
                  branch: validatedRelations.branch,
                };
              },
            );

            await runPhase("audit_log_creation", () =>
              tx.auditLog
                .create({
                  data: {
                    userId: user.sub,
                    organizationId: orgId,
                    action: "employee.create",
                    entityType: "EmployeeProfile",
                    entityId: profile.id,
                    newValues: {
                      employeeId,
                      email,
                      status: invitation
                        ? "invitation_pending"
                        : "existing_account_linked",
                    },
                  },
                })
                .then(() => undefined),
            );

            const { invitationEmailQueued, welcomeEmailQueued, invitationEmailNotificationId, welcomeEmailNotificationId, organizationName } = await runPhase(
              "organization_details_and_email_outbox_enqueue",
              async () => {
                let invitationEmailQueued = false;
                let welcomeEmailQueued = false;
                let invitationEmailNotificationId: string | undefined;
                let welcomeEmailNotificationId: string | undefined;
                if (this.email) {
                  const appUrl = process.env.APP_URL?.trim() || process.env.PUBLIC_APP_URL?.trim();
                  if (!appUrl && process.env.NODE_ENV === 'production') {
                    throw new ServiceUnavailableException('APP_URL or PUBLIC_APP_URL must be configured before employee invitations can be queued');
                  }
                  const activationUrl = rawActivationToken
                    ? new URL(`/activate#token=${encodeURIComponent(rawActivationToken)}`, appUrl || 'http://localhost:3000').toString()
                    : undefined;
                  const emailData = {
                    companyName: organizationContext?.name ?? "your workspace",
                    supportEmail: organizationContext?.email ?? "",
                    employeeName: `${dto.firstName} ${dto.lastName}`,
                    employeeId,
                    loginEmail: email,
                    loginUrl: new URL('/login', appUrl || 'http://localhost:3000').toString(),
                  };
                  const invitationEmail = await this.email.enqueue(tx, {
                    organizationId: orgId,
                    organizationSettings:
                      organizationContext?.deletedAt === null
                        ? organizationContext.settings
                        : undefined,
                    recipient: email,
                    category: "ACCOUNT_ACCESS",
                    templateKey: "account_access",
                    idempotencyKey: `employee-invitation:${invitation?.id ?? profile.id}`,
                    relatedEntityType: invitation ? "OrganizationInvitation" : "EmployeeProfile",
                    relatedEntityId: invitation?.id ?? profile.id,
                    data: { ...emailData, ...(activationUrl ? { activationUrl, expiry: '30 days' } : {}) },
                  });
                  invitationEmailQueued = Boolean(invitationEmail);
                  invitationEmailNotificationId = invitationEmail?.id;
                  const welcomeEmail = await this.email.enqueue(tx, {
                    organizationId: orgId,
                    organizationSettings:
                      organizationContext?.deletedAt === null
                        ? organizationContext.settings
                        : undefined,
                    recipient: email,
                    category: "EMPLOYEE_WELCOME",
                    templateKey: "employee_welcome",
                    idempotencyKey: `employee-welcome:${invitation?.id ?? profile.id}`,
                    relatedEntityType: invitation ? "OrganizationInvitation" : "EmployeeProfile",
                    relatedEntityId: invitation?.id ?? profile.id,
                    data: emailData,
                  });
                  welcomeEmailQueued = Boolean(welcomeEmail);
                  welcomeEmailNotificationId = welcomeEmail?.id;
                }
                return {
                  invitationEmailQueued,
                  welcomeEmailQueued,
                  invitationEmailNotificationId,
                  welcomeEmailNotificationId,
                  organizationName:
                    organizationContext?.name ?? "your workspace",
                };
              },
            );
            return { profile, invitation, invitationEmailQueued, welcomeEmailQueued, invitationEmailNotificationId, welcomeEmailNotificationId, organizationName };
          } finally {
            diagnostics.totalTransactionCallbackDurationMs =
              Math.round((performance.now() - callbackStartedAt) * 100) / 100;
          }
        },
        {
          maxWait: 10_000,
          timeout: 15_000,
        },
      );
      emailQueueDiagnostics = {
        organizationId: orgId,
        employeeId: provisioned.profile.employeeId,
        accountAccess: provisioned.invitationEmailQueued ? "QUEUED" : "DISABLED",
        ...(provisioned.invitationEmailNotificationId ? { accountAccessNotificationId: provisioned.invitationEmailNotificationId } : {}),
        welcome: provisioned.welcomeEmailQueued ? "QUEUED" : "DISABLED",
        ...(provisioned.welcomeEmailNotificationId ? { welcomeNotificationId: provisioned.welcomeEmailNotificationId } : {}),
      };
      const emailQueueStatus = {
        accountAccess: provisioned.invitationEmailQueued ? "QUEUED" : "DISABLED",
        welcome: provisioned.welcomeEmailQueued ? "QUEUED" : "DISABLED",
      };
      const result = !provisioned.invitation
        ? {
            ...provisioned.profile,
            accountProvisioning: "LINKED_EXISTING",
            invitation: {
              status: "NOT_REQUIRED",
              delivery: "EXISTING_ACCOUNT_LINKED",
            },
            emailQueueStatus,
          }
        : {
            ...provisioned.profile,
            accountProvisioning: "CREATED",
            invitation: {
              id: provisioned.invitation.id,
              status: "PENDING",
              expiresAt: provisioned.invitation.expiresAt,
              delivery: provisioned.invitationEmailQueued && provisioned.welcomeEmailQueued
                ? "QUEUED"
                : provisioned.invitationEmailQueued || provisioned.welcomeEmailQueued
                  ? "PARTIAL"
                  : this.email
                  ? "DISABLED"
                  : "FAILED",
            },
            emailQueueStatus,
          };
      emitDiagnostics("succeeded");
      return result;
    } catch (error) {
      emitDiagnostics("failed");
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        const target = Array.isArray(error.meta?.target)
          ? error.meta.target.join(",")
          : String(error.meta?.target ?? "");
        if (/email/i.test(target))
          throw new ConflictException("Email already in use");
        if (/employeeId/i.test(target))
          throw new ConflictException("Employee ID already exists");
        throw new ConflictException(
          "Employee record conflicts with an existing value",
        );
      }
      throw error;
    }
  }

  private async generateEmployeeId(
    orgId: string,
    client: PrismaService | Prisma.TransactionClient,
    organizationSettings: Prisma.JsonValue,
  ): Promise<string> {
    const settings =
      organizationSettings &&
      typeof organizationSettings === "object" &&
      !Array.isArray(organizationSettings)
        ? (organizationSettings as Record<string, unknown>)
        : {};
    const prefixes =
      settings.recordPrefixes &&
      typeof settings.recordPrefixes === "object" &&
      !Array.isArray(settings.recordPrefixes)
        ? (settings.recordPrefixes as Record<string, unknown>)
        : {};
    const configuredPrefix =
      typeof prefixes.employee === "string" ? prefixes.employee : "EMP-";
    const prefix = /^[A-Za-z0-9-]{1,16}$/.test(configuredPrefix)
      ? configuredPrefix
      : "EMP-";
    const count = await client.employeeProfile.count({
      where: { organizationId: orgId },
    });
    let sequence = count + 1;
    while (true) {
      const candidate = `${prefix}${String(sequence).padStart(4, "0")}`;
      const existing = await client.employeeProfile.findFirst({
        where: { organizationId: orgId, employeeId: candidate },
        select: { id: true },
      });
      if (!existing) return candidate;
      sequence += 1;
    }
  }

  async update(user: JwtPayload, id: string, dto: UpdateEmployeeDto) {
    const orgId = this.getOrgId(user);
    const scope = await this.assertEmployeeInScope(user, orgId, id);
    return this.prisma.$transaction(async (tx) => {
      await this.lockEmployeeForHistoryChange(tx, orgId, id);
      const existing = await tx.employeeProfile.findFirst({
        where: {
          id,
          organizationId: orgId,
          deletedAt: null,
          ...(scope.userId ? { userId: scope.userId } : {}),
        },
        include: { user: true, profileDetails: true },
      });
      if (!existing) throw new NotFoundException("Employee not found");

      const dateIssue = employeeDateValidationIssue({
        hireDate: dto.hireDate ?? existing.hireDate,
        dateOfBirth: dto.dateOfBirth === undefined ? existing.dateOfBirth : dto.dateOfBirth,
        exitDate: dto.profileDetails?.exitDate === undefined ? existing.profileDetails?.exitDate : dto.profileDetails.exitDate,
        contractStartDate: dto.profileDetails?.contractStartDate === undefined ? existing.profileDetails?.contractStartDate : dto.profileDetails.contractStartDate,
        contractEndDate: dto.profileDetails?.contractEndDate === undefined ? existing.profileDetails?.contractEndDate : dto.profileDetails.contractEndDate,
      });
      if (dateIssue) throw new BadRequestException({ code: dateIssue, message: 'Employee dates must be valid and chronologically consistent.' });

      if (dto.departmentId !== undefined) {
        await this.requireDepartmentWhenConfigured(tx, orgId, dto.departmentId);
      } else if (!existing.departmentId) {
        await this.requireDepartmentWhenConfigured(tx, orgId, existing.departmentId);
      }

      await this.validateRelations(
        tx,
        orgId,
        {
          branchId: dto.branchId,
          departmentId: dto.departmentId,
          designationId: dto.designationId,
          managerId: dto.managerId,
        },
        id,
      );

      if (dto.workEmail !== undefined) {
        const normalizedEmail = normalizeEmployeeEmail(dto.workEmail);
        const existingUser = await tx.user.findFirst({
          where: { email: { equals: normalizedEmail, mode: 'insensitive' }, NOT: { id: existing.userId } },
        });
        if (existingUser) throw new BadRequestException("Email already in use");
      }

      const historyChanged =
        (dto.departmentId !== undefined &&
          dto.departmentId !== existing.departmentId) ||
        (dto.branchId !== undefined && dto.branchId !== existing.branchId) ||
        (dto.designationId !== undefined &&
          dto.designationId !== existing.designationId) ||
        (dto.employmentType !== undefined &&
          dto.employmentType !== existing.employmentType) ||
        (dto.employmentStatus !== undefined &&
          dto.employmentStatus !== existing.employmentStatus);

      let previousRecord: { id: string; effectiveFrom: Date } | null = null;
      let effectiveFrom: Date | undefined;
      if (historyChanged) {
        previousRecord = await tx.employmentRecord.findFirst({
          where: {
            employeeProfileId: id,
            organizationId: orgId,
            effectiveTo: null,
          },
          orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
          select: { id: true, effectiveFrom: true },
        });
        effectiveFrom = await this.getNextHistoryEffectiveFrom(
          tx,
          previousRecord,
        );
      }

      const userData: {
        firstName?: string;
        lastName?: string;
        email?: string;
        phone?: string | null;
      } = {};
      if (dto.firstName !== undefined) userData.firstName = dto.firstName;
      if (dto.lastName !== undefined) userData.lastName = dto.lastName;
      if (dto.workEmail !== undefined)
        userData.email = normalizeEmployeeEmail(dto.workEmail);
      if (dto.phone !== undefined) userData.phone = dto.phone;

      if (Object.keys(userData).length > 0) {
        const membershipCount = await tx.organizationMembership.count({
          where: { userId: existing.userId },
        });
        if (membershipCount > 1) {
          throw new ForbiddenException(
            "Cannot update shared account identity from an organization profile",
          );
        }
        await tx.user.update({
          where: { id: existing.userId },
          data: userData,
        });
      }

      const profile = await tx.employeeProfile.update({
        where: { id },
        data: {
          branchId: dto.branchId === undefined ? undefined : dto.branchId,
          departmentId:
            dto.departmentId === undefined ? undefined : dto.departmentId,
          designationId:
            dto.designationId === undefined ? undefined : dto.designationId,
          hireDate: dto.hireDate ? new Date(dto.hireDate) : undefined,
          employmentType: dto.employmentType,
          employmentStatus: dto.employmentStatus,
          managerId: dto.managerId === undefined ? undefined : dto.managerId,
          dateOfBirth:
            dto.dateOfBirth === undefined
              ? undefined
              : dto.dateOfBirth
                ? new Date(dto.dateOfBirth)
                : null,
          gender: dto.gender === undefined ? undefined : dto.gender,
          nationality:
            dto.nationality === undefined ? undefined : dto.nationality,
        },
        include: {
          user: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              phone: true,
              avatarUrl: true,
            },
          },
          department: { select: { id: true, name: true } },
          designation: { select: { id: true, name: true } },
          branch: { select: { id: true, name: true } },
          manager: {
            select: {
              id: true,
              employeeId: true,
              user: { select: { firstName: true, lastName: true } },
            },
          },
        },
      });

      const profileDetailsData = this.profileDetailsData(
        dto.profileDetails,
        dto.personalEmail,
      );
      const changedProfileDetails = Object.entries(profileDetailsData)
        .filter(([, value]) => value !== undefined)
        .map(([field]) => field);
      let profileDetails = await tx.employeeProfileDetails.findUnique({
        where: {
          employeeProfileId_organizationId: {
            employeeProfileId: id,
            organizationId: orgId,
          },
        },
      });
      if (changedProfileDetails.length > 0) {
        profileDetails = await tx.employeeProfileDetails.upsert({
          where: {
            employeeProfileId_organizationId: {
              employeeProfileId: id,
              organizationId: orgId,
            },
          },
          create: {
            ...profileDetailsData,
            organizationId: orgId,
            employeeProfileId: id,
          },
          update: profileDetailsData,
        });
        await tx.auditLog.create({
          data: {
            userId: user.sub,
            organizationId: orgId,
            action: "employee.profile_details.update",
            entityType: "EmployeeProfileDetails",
            entityId: profileDetails.id,
            newValues: { changedFields: changedProfileDetails },
          },
        });
      }

      if (historyChanged) {
        if (!effectiveFrom) {
          throw new Error(
            "Employment history effective date was not generated",
          );
        }
        if (previousRecord) {
          await tx.employmentRecord.update({
            where: { id: previousRecord.id },
            data: { effectiveTo: effectiveFrom },
          });
        }

        await tx.employmentRecord.create({
          data: {
            employeeProfileId: profile.id,
            organizationId: orgId,
            effectiveFrom,
            departmentId:
              dto.departmentId === undefined
                ? existing.departmentId
                : dto.departmentId,
            branchId:
              dto.branchId === undefined ? existing.branchId : dto.branchId,
            designationId:
              dto.designationId === undefined
                ? existing.designationId
                : dto.designationId,
            employmentType: dto.employmentType ?? existing.employmentType,
            employmentStatus: dto.employmentStatus ?? existing.employmentStatus,
            changedById: user.sub,
            reason: "Profile update",
          },
        });
      }

      return { ...profile, profileDetails };
    });
  }

  async updateStatus(user: JwtPayload, id: string, dto: UpdateStatusDto) {
    const orgId = this.getOrgId(user);
    const scope = await this.assertEmployeeInScope(user, orgId, id);
    return this.prisma.$transaction(async (tx) => {
      await this.lockEmployeeForHistoryChange(tx, orgId, id);
      const existing = await tx.employeeProfile.findFirst({
        where: {
          id,
          organizationId: orgId,
          deletedAt: null,
          ...(scope.userId ? { userId: scope.userId } : {}),
        },
      });
      if (!existing) throw new NotFoundException("Employee not found");

      const statusChanged = dto.status !== existing.employmentStatus;
      if (statusChanged && dto.status === "INACTIVE" && (dto.reason?.trim().length ?? 0) < 3) {
        throw new BadRequestException("A reason of at least 3 characters is required to deactivate an employee");
      }
      let previousRecord: { id: string; effectiveFrom: Date } | null = null;
      let effectiveFrom: Date | undefined;
      if (statusChanged) {
        previousRecord = await tx.employmentRecord.findFirst({
          where: {
            employeeProfileId: id,
            organizationId: orgId,
            effectiveTo: null,
          },
          orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
          select: { id: true, effectiveFrom: true },
        });
        effectiveFrom = await this.getNextHistoryEffectiveFrom(
          tx,
          previousRecord,
        );
      }

      const profile = await tx.employeeProfile.update({
        where: { id },
        data: { employmentStatus: dto.status },
        include: {
          user: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              phone: true,
              avatarUrl: true,
            },
          },
          department: { select: { id: true, name: true } },
          designation: { select: { id: true, name: true } },
          branch: { select: { id: true, name: true } },
        },
      });

      if (statusChanged) {
        if (!effectiveFrom) {
          throw new Error(
            "Employment history effective date was not generated",
          );
        }
        if (previousRecord) {
          await tx.employmentRecord.update({
            where: { id: previousRecord.id },
            data: { effectiveTo: effectiveFrom },
          });
        }

        await tx.employmentRecord.create({
          data: {
            employeeProfileId: id,
            organizationId: orgId,
            effectiveFrom,
            departmentId: existing.departmentId,
            branchId: existing.branchId,
            designationId: existing.designationId,
            employmentType: existing.employmentType,
            employmentStatus: dto.status,
            changedById: user.sub,
            reason: dto.reason?.trim() || "Status change",
          },
        });
        await tx.auditLog.create({
          data: {
            userId: user.sub,
            organizationId: orgId,
            action: dto.status === "INACTIVE" ? "employee.deactivate" : "employee.status.change",
            entityType: "EmployeeProfile",
            entityId: id,
            oldValues: { employmentStatus: existing.employmentStatus } as Prisma.InputJsonValue,
            newValues: { employmentStatus: dto.status, reason: dto.reason?.trim() || null } as Prisma.InputJsonValue,
          },
        });
      }

      return profile;
    });
  }

  async archive(user: JwtPayload, id: string, reason: string) {
    const organizationId = this.getOrgId(user);
    const scope = await this.assertEmployeeInScope(user, organizationId, id);
    const cleanReason = reason?.normalize("NFKC").trim();
    if (!cleanReason || cleanReason.length < 3 || cleanReason.length > 500) {
      throw new BadRequestException("An archive reason between 3 and 500 characters is required");
    }
    return this.prisma.$transaction(async (tx) => {
      await this.lockEmployeeForHistoryChange(tx, organizationId, id, true);
      const employee = await tx.employeeProfile.findFirst({
        where: { id, organizationId, ...(scope.userId ? { userId: scope.userId } : {}) },
        select: { id: true, userId: true, employeeId: true, employmentStatus: true, deletedAt: true },
      });
      if (!employee) throw new NotFoundException("Employee not found");
      if (employee.deletedAt) return { changed: false, archived: true, deletedAt: employee.deletedAt };
      if (!["INACTIVE", "TERMINATED", "RESIGNED", "RETIRED"].includes(employee.employmentStatus)) {
        throw new ConflictException("Deactivate or end the employee's employment before archiving the record");
      }
      const memberships = await tx.organizationMembership.findMany({
        where: { organizationId, userId: employee.userId, isActive: true },
        select: { id: true },
      });
      if (memberships.length > 0) throw new ConflictException("Disable this employee's organization sign-in access before archiving the record");

      const deletedAt = new Date();
      const result = await tx.employeeProfile.updateMany({
        where: { id, organizationId, deletedAt: null },
        data: { deletedAt },
      });
      if (result.count !== 1) throw new ConflictException("Employee record changed concurrently. Refresh and retry.");
      await tx.auditLog.create({
        data: {
          userId: user.sub,
          organizationId,
          action: "employee.archive",
          entityType: "EmployeeProfile",
          entityId: id,
          oldValues: { employeeId: employee.employeeId, employmentStatus: employee.employmentStatus } as Prisma.InputJsonValue,
          newValues: { deletedAt: deletedAt.toISOString(), reason: cleanReason } as Prisma.InputJsonValue,
        },
      });
      return { changed: true, archived: true, deletedAt };
    });
  }

  async restore(user: JwtPayload, id: string) {
    const organizationId = this.getOrgId(user);
    const scope = await this.assertEmployeeInScope(user, organizationId, id);
    return this.prisma.$transaction(async (tx) => {
      await this.lockEmployeeForHistoryChange(tx, organizationId, id, true);
      const employee = await tx.employeeProfile.findFirst({
        where: { id, organizationId, ...(scope.userId ? { userId: scope.userId } : {}) },
        select: { id: true, userId: true, employeeId: true, employmentStatus: true, deletedAt: true },
      });
      if (!employee) throw new NotFoundException("Employee not found");
      if (!employee.deletedAt) return { changed: false, archived: false, employmentStatus: employee.employmentStatus };
      const result = await tx.employeeProfile.updateMany({
        where: { id, organizationId, deletedAt: employee.deletedAt },
        data: { deletedAt: null },
      });
      if (result.count !== 1) throw new ConflictException("Employee archive changed concurrently. Refresh and retry.");
      await tx.auditLog.create({
        data: {
          userId: user.sub,
          organizationId,
          action: "employee.restore",
          entityType: "EmployeeProfile",
          entityId: id,
          oldValues: { deletedAt: employee.deletedAt.toISOString() } as Prisma.InputJsonValue,
          newValues: { employmentStatus: employee.employmentStatus, accountAccessReactivated: false } as Prisma.InputJsonValue,
        },
      });
      return { changed: true, archived: false, employmentStatus: employee.employmentStatus };
    });
  }

  async deletePermanently(user: JwtPayload, id: string): Promise<{ deleted: true; fileCleanupPending: number }> {
    const organizationId = this.getOrgId(user);
    if (user.role !== "org_admin" && !user.permissions?.includes("employees.delete")) {
      throw new ForbiddenException("Permanent employee deletion requires employees.delete permission");
    }

    const storageKeys: string[] = [];
    try {
      await this.prisma.$transaction(async (tx) => {
      // Serialize employee deletion with other organization lifecycle operations.
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;
      const employee = await tx.employeeProfile.findFirst({
        where: { id, organizationId },
        select: {
          id: true,
          userId: true,
          user: { select: { avatarUrl: true } },
          documents: { select: { versions: { select: { storageKey: true } } } },
        },
      });
      if (!employee) throw new NotFoundException("Employee not found in this organization");
      if (employee.userId === user.sub) throw new ConflictException("You cannot permanently delete your own employee account");

      const userMembership = await tx.organizationMembership.findUnique({
        where: { userId_organizationId: { userId: employee.userId, organizationId } },
        select: { isActive: true, role: { select: { key: true } } },
      });
      if (userMembership?.isActive && userMembership.role?.key === "org_admin") {
        const otherActiveAdmins = await tx.organizationMembership.count({
          where: { organizationId, isActive: true, userId: { not: employee.userId }, role: { key: "org_admin" } },
        });
        if (otherActiveAdmins === 0) throw new ConflictException("The last active organization administrator cannot be deleted");
      }

      const payrollCount = await tx.payrollRecord.count({ where: { organizationId, employeeProfileId: id } });
      if (payrollCount > 0) {
        throw new ConflictException("This employee has payroll records subject to financial and statutory retention. Archive the employee instead; retained payroll data must remain linked to its profile.");
      }

      const [otherProfiles, otherMemberships] = await Promise.all([
        tx.employeeProfile.count({ where: { userId: employee.userId, id: { not: id } } }),
        tx.organizationMembership.count({ where: { userId: employee.userId, organizationId: { not: organizationId } } }),
      ]);
      if (otherProfiles || otherMemberships) {
        throw new ConflictException("This login is shared with another employee profile or organization and cannot be deleted safely");
      }

      storageKeys.push(...employee.documents.flatMap((document) => document.versions.map((version) => version.storageKey)));
      if (employee.user.avatarUrl?.startsWith("profile-photo:")) storageKeys.push(employee.user.avatarUrl.split(":").at(-1)!);

      // Profile cascades remove its organization-scoped HR records. Restrict relations
      // (including statutory data and records owned by other employees) abort atomically.
      await tx.employeeProfile.delete({ where: { id } });
      await tx.organizationMembership.deleteMany({ where: { userId: employee.userId, organizationId } });
      await tx.user.delete({ where: { id: employee.userId } });
      await tx.auditLog.create({
        data: {
          organizationId,
          userId: user.sub,
          action: "employee.permanently_delete",
          entityType: "EmployeeProfile",
          entityId: id,
          newValues: { deleted: true },
        },
      });
      }, { maxWait: 10_000, timeout: 30_000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
        throw new ConflictException("This employee has HRM records that cannot be safely removed. Archive the employee while retained or dependent records remain.");
      }
      throw error;
    }

    let fileCleanupPending = 0;
    if (this.documentStorage) {
      for (const storageKey of storageKeys) {
        let lastError: unknown;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            await this.documentStorage.remove(storageKey);
            lastError = undefined;
            break;
          } catch (error) {
            lastError = error;
          }
        }
        if (lastError) {
          fileCleanupPending += 1;
          this.logger.error("Employee deletion file cleanup remains pending in stored file metadata", lastError instanceof Error ? lastError.stack : undefined);
        }
      }
    } else {
      fileCleanupPending = storageKeys.length;
    }
    return { deleted: true, fileCleanupPending };
  }

  async listDepartments(user: JwtPayload) {
    if (user.role === 'employee') throw new ForbiddenException('Employee accounts cannot access the department directory');
    const orgId = this.getOrgId(user);
    return this.prisma.department.findMany({
      where: { organizationId: orgId, deletedAt: null, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    });
  }

  async listProfileOptions(user: JwtPayload) {
    const organizationId = this.getOrgId(user);
    return this.prisma.employeeProfileOption.findMany({
      where: { organizationId },
      orderBy: [{ category: "asc" }, { value: "asc" }],
      select: { id: true, category: true, value: true },
    });
  }

  async createProfileOption(
    user: JwtPayload,
    dto: CreateEmployeeProfileOptionDto,
  ) {
    const organizationId = this.getOrgId(user);
    const value = dto.value.normalize("NFKC").trim().replace(/\s+/g, " ");
    const normalizedValue = value.toLocaleLowerCase("en-US");
    if (!value) throw new BadRequestException("Option value cannot be empty");
    try {
      return await this.prisma.$transaction(async (tx) => {
        const option = await tx.employeeProfileOption.create({
          data: {
            organizationId,
            category: dto.category,
            value,
            normalizedValue,
            createdById: user.sub,
          },
          select: { id: true, category: true, value: true },
        });
        await tx.auditLog.create({
          data: {
            userId: user.sub,
            organizationId,
            action: "employee.profile_option.create",
            entityType: "EmployeeProfileOption",
            entityId: option.id,
            newValues: { category: option.category, value: option.value },
          },
        });
        return option;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException("An option with this value already exists");
      }
      throw error;
    }
  }

  async listBranches(user: JwtPayload) {
    const orgId = this.getOrgId(user);
    return this.prisma.branch.findMany({
      where: { organizationId: orgId, deletedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    });
  }

  async listBranchDetails(user: JwtPayload) {
    const organizationId = this.getOrgId(user);
    return this.prisma.branch.findMany({ where: { organizationId, deletedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true, address: true, city: true, country: true, phone: true, email: true, isActive: true, latitude: true, longitude: true, allowedRadiusMeters: true } });
  }

  async listDesignations(user: JwtPayload) {
    const orgId = this.getOrgId(user);
    return this.prisma.designation.findMany({
      where: { organizationId: orgId, deletedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    });
  }

  async createBranch(user: JwtPayload, dto: CreateBranchDto) {
    const organizationId = this.getOrgId(user);
    const name = dto.name.normalize("NFKC").trim().replace(/\s+/g, " ");
    const geofenceValues = [dto.latitude, dto.longitude, dto.allowedRadiusMeters];
    if (geofenceValues.some((value) => value !== undefined && value !== null) && geofenceValues.some((value) => value === undefined || value === null))
      throw new BadRequestException('Attendance geofence requires latitude, longitude, and an allowed radius together.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;
      const existing = await tx.branch.findFirst({
        where: {
          organizationId,
          deletedAt: null,
          name: { equals: name, mode: "insensitive" },
        },
        select: { id: true },
      });
      if (existing)
        throw new ConflictException("A branch with this name already exists");
      const branch = await tx.branch.create({
        data: {
          organizationId,
          name,
          address: dto.address?.trim() || null,
          latitude: dto.latitude ?? null,
          longitude: dto.longitude ?? null,
          allowedRadiusMeters: dto.allowedRadiusMeters ?? null,
          city: dto.city?.trim() || null,
          country: dto.country?.trim() || null,
          phone: dto.phone?.trim() || null,
          email: dto.email?.trim().toLowerCase() || null,
        },
        select: { id: true, name: true, address: true, city: true, country: true, phone: true, email: true, latitude: true, longitude: true, allowedRadiusMeters: true },
      });
      await tx.auditLog.create({
        data: {
          userId: user.sub,
          organizationId,
          action: "employee.branch.create",
          entityType: "Branch",
          entityId: branch.id,
          newValues: { name: branch.name },
        },
      });
      return branch;
    });
  }

  async updateBranch(user: JwtPayload, id: string, dto: UpdateBranchDto) {
    const organizationId = this.getOrgId(user);
    const current = await this.prisma.branch.findFirst({ where: { id, organizationId, deletedAt: null }, select: { id: true, latitude: true, longitude: true, allowedRadiusMeters: true } });
    if (!current) throw new NotFoundException('Location not found in this organization');
    const geofenceValues = [dto.latitude === undefined ? current.latitude : dto.latitude, dto.longitude === undefined ? current.longitude : dto.longitude, dto.allowedRadiusMeters === undefined ? current.allowedRadiusMeters : dto.allowedRadiusMeters];
    if (geofenceValues.some((value) => value !== null && value !== undefined) && geofenceValues.some((value) => value === null || value === undefined))
      throw new BadRequestException('Attendance geofence requires latitude, longitude, and an allowed radius together.');
    const name = dto.name?.normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (name) {
      const duplicate = await this.prisma.branch.findFirst({ where: { organizationId, deletedAt: null, id: { not: id }, name: { equals: name, mode: 'insensitive' } }, select: { id: true } });
      if (duplicate) throw new ConflictException('A location with this name already exists');
    }
    const updated = await this.prisma.branch.update({ where: { id }, data: {
      name: name || undefined,
      address: dto.address === undefined ? undefined : dto.address?.trim() || null,
      latitude: dto.latitude,
      longitude: dto.longitude,
      allowedRadiusMeters: dto.allowedRadiusMeters,
      city: dto.city === undefined ? undefined : dto.city?.trim() || null,
      country: dto.country === undefined ? undefined : dto.country?.trim() || null,
      phone: dto.phone === undefined ? undefined : dto.phone?.trim() || null,
      email: dto.email === undefined ? undefined : dto.email?.trim().toLowerCase() || null,
      isActive: dto.isActive,
    }, select: { id: true, name: true, address: true, city: true, country: true, phone: true, email: true, isActive: true, latitude: true, longitude: true, allowedRadiusMeters: true } });
    await this.prisma.auditLog.create({ data: { userId: user.sub, organizationId, action: 'employee.branch.update', entityType: 'Branch', entityId: id, newValues: { changedFields: Object.keys(dto).sort() } } });
    return updated;
  }

  async createDesignation(user: JwtPayload, dto: CreateDesignationDto) {
    const organizationId = this.getOrgId(user);
    const name = dto.name.normalize("NFKC").trim().replace(/\s+/g, " ");
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;
      if (dto.departmentId) {
        const department = await tx.department.findFirst({
          where: { id: dto.departmentId, organizationId, deletedAt: null },
          select: { id: true },
        });
        if (!department)
          throw new BadRequestException("Department not found in organization");
      }
      const existing = await tx.designation.findFirst({
        where: {
          organizationId,
          deletedAt: null,
          departmentId: dto.departmentId ?? null,
          name: { equals: name, mode: "insensitive" },
        },
        select: { id: true },
      });
      if (existing)
        throw new ConflictException(
          "A designation with this name already exists in this department",
        );
      const designation = await tx.designation.create({
        data: { organizationId, departmentId: dto.departmentId ?? null, name },
        select: { id: true, name: true, departmentId: true },
      });
      await tx.auditLog.create({
        data: {
          userId: user.sub,
          organizationId,
          action: "employee.designation.create",
          entityType: "Designation",
          entityId: designation.id,
          newValues: {
            name: designation.name,
            departmentId: designation.departmentId,
          },
        },
      });
      return designation;
    });
  }
}
