BEGIN;

CREATE TYPE "EmployeeLifecycleType" AS ENUM ('ONBOARDING', 'OFFBOARDING');
CREATE TYPE "EmployeeLifecycleCaseStatus" AS ENUM ('PENDING_APPROVAL', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');
CREATE TYPE "EmployeeLifecycleStageStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED');
CREATE TYPE "EmployeeLifecycleTaskStatus" AS ENUM ('TODO', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED', 'NOT_APPLICABLE');
CREATE TYPE "EmployeeLifecycleTaskKind" AS ENUM ('GENERAL', 'EMPLOYEE_PROFILE', 'DOCUMENT', 'ASSET_RETURN', 'TRAINING', 'PAYROLL', 'IT_ACCESS');
CREATE TYPE "EmployeeLifecyclePriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');
CREATE TYPE "EmployeeLifecycleApprovalStep" AS ENUM ('MANAGER', 'HR');
CREATE TYPE "EmployeeLifecycleApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "EmployeeLifecycleCase" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "employeeProfileId" TEXT NOT NULL,
  "type" "EmployeeLifecycleType" NOT NULL,
  "status" "EmployeeLifecycleCaseStatus" NOT NULL DEFAULT 'IN_PROGRESS',
  "title" TEXT NOT NULL,
  "separationType" TEXT,
  "reason" TEXT,
  "effectiveDate" DATE NOT NULL,
  "lastWorkingDate" DATE,
  "initiatedById" TEXT NOT NULL,
  "managerApproverId" TEXT,
  "cancelledById" TEXT,
  "completedById" TEXT,
  "completedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmployeeLifecycleCase_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmployeeLifecycleCase_id_organizationId_key" UNIQUE ("id", "organizationId"),
  CONSTRAINT "EmployeeLifecycleCase_organization_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleCase_employeeProfile_org_fkey" FOREIGN KEY ("employeeProfileId", "organizationId") REFERENCES "EmployeeProfile"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleCase_initiator_fkey" FOREIGN KEY ("initiatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleCase_managerApprover_fkey" FOREIGN KEY ("managerApproverId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleCase_canceller_fkey" FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleCase_completer_fkey" FOREIGN KEY ("completedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "EmployeeLifecycleCase_org_type_status_created_idx" ON "EmployeeLifecycleCase"("organizationId", "type", "status", "createdAt");
CREATE INDEX "EmployeeLifecycleCase_org_employee_type_idx" ON "EmployeeLifecycleCase"("organizationId", "employeeProfileId", "type");
CREATE INDEX "EmployeeLifecycleCase_org_effectiveDate_idx" ON "EmployeeLifecycleCase"("organizationId", "effectiveDate");
CREATE UNIQUE INDEX "EmployeeLifecycleCase_active_employee_type_key" ON "EmployeeLifecycleCase"("organizationId", "employeeProfileId", "type")
  WHERE "status" IN ('PENDING_APPROVAL', 'IN_PROGRESS');

CREATE TABLE "EmployeeLifecycleStage" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "caseId" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "sortOrder" INTEGER NOT NULL,
  "status" "EmployeeLifecycleStageStatus" NOT NULL DEFAULT 'NOT_STARTED',
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmployeeLifecycleStage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmployeeLifecycleStage_case_key" UNIQUE ("caseId", "key"),
  CONSTRAINT "EmployeeLifecycleStage_id_case_org_key" UNIQUE ("id", "caseId", "organizationId"),
  CONSTRAINT "EmployeeLifecycleStage_organization_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleStage_case_org_fkey" FOREIGN KEY ("caseId", "organizationId") REFERENCES "EmployeeLifecycleCase"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "EmployeeLifecycleStage_org_case_order_idx" ON "EmployeeLifecycleStage"("organizationId", "caseId", "sortOrder");

CREATE TABLE "EmployeeLifecycleTask" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "caseId" TEXT NOT NULL,
  "stageId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "kind" "EmployeeLifecycleTaskKind" NOT NULL DEFAULT 'GENERAL',
  "status" "EmployeeLifecycleTaskStatus" NOT NULL DEFAULT 'TODO',
  "priority" "EmployeeLifecyclePriority" NOT NULL DEFAULT 'NORMAL',
  "required" BOOLEAN NOT NULL DEFAULT TRUE,
  "dueAt" TIMESTAMP(3),
  "assignedToId" TEXT,
  "completedById" TEXT,
  "completedAt" TIMESTAMP(3),
  "relatedEntityType" TEXT,
  "relatedEntityId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmployeeLifecycleTask_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmployeeLifecycleTask_id_organizationId_key" UNIQUE ("id", "organizationId"),
  CONSTRAINT "EmployeeLifecycleTask_organization_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleTask_case_org_fkey" FOREIGN KEY ("caseId", "organizationId") REFERENCES "EmployeeLifecycleCase"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleTask_stage_case_org_fkey" FOREIGN KEY ("stageId", "caseId", "organizationId") REFERENCES "EmployeeLifecycleStage"("id", "caseId", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleTask_assignee_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleTask_completer_fkey" FOREIGN KEY ("completedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "EmployeeLifecycleTask_org_case_status_idx" ON "EmployeeLifecycleTask"("organizationId", "caseId", "status");
CREATE INDEX "EmployeeLifecycleTask_org_assignee_status_due_idx" ON "EmployeeLifecycleTask"("organizationId", "assignedToId", "status", "dueAt");
CREATE INDEX "EmployeeLifecycleTask_stage_case_org_idx" ON "EmployeeLifecycleTask"("stageId", "caseId", "organizationId");

CREATE TABLE "EmployeeLifecycleApproval" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "caseId" TEXT NOT NULL,
  "step" "EmployeeLifecycleApprovalStep" NOT NULL,
  "status" "EmployeeLifecycleApprovalStatus" NOT NULL DEFAULT 'PENDING',
  "assignedToId" TEXT,
  "decidedById" TEXT,
  "comment" TEXT,
  "decidedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmployeeLifecycleApproval_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmployeeLifecycleApproval_case_step_key" UNIQUE ("caseId", "step"),
  CONSTRAINT "EmployeeLifecycleApproval_organization_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleApproval_case_org_fkey" FOREIGN KEY ("caseId", "organizationId") REFERENCES "EmployeeLifecycleCase"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleApproval_assignee_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleApproval_decider_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "EmployeeLifecycleApproval_org_assignee_status_idx" ON "EmployeeLifecycleApproval"("organizationId", "assignedToId", "status");

CREATE TABLE "EmployeeLifecycleEvent" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "caseId" TEXT NOT NULL,
  "actorId" TEXT,
  "action" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmployeeLifecycleEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmployeeLifecycleEvent_organization_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleEvent_case_org_fkey" FOREIGN KEY ("caseId", "organizationId") REFERENCES "EmployeeLifecycleCase"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleEvent_actor_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "EmployeeLifecycleEvent_org_case_created_idx" ON "EmployeeLifecycleEvent"("organizationId", "caseId", "createdAt");

CREATE TABLE "EmployeeLifecycleTaskComment" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmployeeLifecycleTaskComment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmployeeLifecycleTaskComment_organization_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleTaskComment_task_org_fkey" FOREIGN KEY ("taskId", "organizationId") REFERENCES "EmployeeLifecycleTask"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleTaskComment_author_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "EmployeeLifecycleTaskComment_org_task_created_idx" ON "EmployeeLifecycleTaskComment"("organizationId", "taskId", "createdAt");

CREATE TABLE "EmployeeLifecycleAttachment" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "storageKey" TEXT NOT NULL,
  "filename" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "fileSize" INTEGER NOT NULL,
  "uploadedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmployeeLifecycleAttachment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmployeeLifecycleAttachment_storageKey_key" UNIQUE ("storageKey"),
  CONSTRAINT "EmployeeLifecycleAttachment_organization_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleAttachment_task_org_fkey" FOREIGN KEY ("taskId", "organizationId") REFERENCES "EmployeeLifecycleTask"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleAttachment_uploader_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "EmployeeLifecycleAttachment_org_task_created_idx" ON "EmployeeLifecycleAttachment"("organizationId", "taskId", "createdAt");

CREATE TABLE "EmployeeLifecycleTemplate" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "type" "EmployeeLifecycleType" NOT NULL,
  "description" TEXT,
  "definition" JSONB NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmployeeLifecycleTemplate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmployeeLifecycleTemplate_id_organizationId_key" UNIQUE ("id", "organizationId"),
  CONSTRAINT "EmployeeLifecycleTemplate_organization_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeLifecycleTemplate_creator_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "EmployeeLifecycleTemplate_org_type_active_idx" ON "EmployeeLifecycleTemplate"("organizationId", "type", "isActive");

WITH definitions("key", "name", "description", "module", "action") AS (
  VALUES
    ('lifecycle.view', 'View employee lifecycle', 'View organization onboarding and offboarding cases', 'lifecycle', 'view'),
    ('lifecycle.manage', 'Manage employee lifecycle', 'Create, update, and complete onboarding and offboarding cases', 'lifecycle', 'manage'),
    ('lifecycle.tasks.manage', 'Manage lifecycle tasks', 'Assign, update, and complete employee lifecycle tasks', 'lifecycle', 'tasks.manage'),
    ('lifecycle.templates.manage', 'Manage lifecycle templates', 'Create and manage onboarding and offboarding templates', 'lifecycle', 'templates.manage'),
    ('lifecycle.offboarding.initiate', 'Initiate offboarding', 'Start organization offboarding cases', 'lifecycle', 'offboarding.initiate'),
    ('lifecycle.approve.manager', 'Approve manager lifecycle steps', 'Approve offboarding as the assigned reporting manager', 'lifecycle', 'approve.manager'),
    ('lifecycle.approve.hr', 'Approve HR lifecycle steps', 'Approve offboarding as HR', 'lifecycle', 'approve.hr'),
    ('lifecycle.self', 'View and update own lifecycle tasks', 'View own onboarding or offboarding tasks and submit resignation requests', 'lifecycle', 'self')
)
INSERT INTO "Permission" ("id", "key", "name", "description", "module", "action", "createdAt")
SELECT
  substr(md5("key"), 1, 8) || '-' || substr(md5("key"), 9, 4) || '-' ||
  substr(md5("key"), 13, 4) || '-' || substr(md5("key"), 17, 4) || '-' ||
  substr(md5("key"), 21, 12),
  "key", "name", "description", "module", "action", CURRENT_TIMESTAMP
FROM definitions
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId", "createdAt")
SELECT r."id", p."id", CURRENT_TIMESTAMP
FROM "Role" r
JOIN "Permission" p ON (
  r."key" = 'org_admin' AND p."key" IN (
    'lifecycle.view', 'lifecycle.manage', 'lifecycle.tasks.manage',
    'lifecycle.templates.manage', 'lifecycle.offboarding.initiate',
    'lifecycle.approve.manager', 'lifecycle.approve.hr', 'lifecycle.self'
  )
) OR (
  r."key" = 'hr_manager' AND p."key" IN (
    'lifecycle.view', 'lifecycle.manage', 'lifecycle.tasks.manage',
    'lifecycle.templates.manage', 'lifecycle.offboarding.initiate',
    'lifecycle.approve.manager', 'lifecycle.approve.hr', 'lifecycle.self'
  )
) OR (
  r."key" = 'employee' AND p."key" = 'lifecycle.self'
)
WHERE r."scope" = 'ORGANIZATION' AND r."organizationId" IS NOT NULL
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

COMMIT;
