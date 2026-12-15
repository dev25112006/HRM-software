BEGIN;

CREATE TYPE "ProjectPriority" AS ENUM ('LOW','MEDIUM','HIGH','CRITICAL');
CREATE TYPE "ProjectStatus" AS ENUM ('PLANNING','ACTIVE','ON_HOLD','COMPLETED','CANCELLED');
CREATE TYPE "ProjectTaskPriority" AS ENUM ('LOW','MEDIUM','HIGH','CRITICAL');
CREATE TYPE "ProjectTaskStatus" AS ENUM ('TODO','IN_PROGRESS','IN_REVIEW','BLOCKED','COMPLETED');
CREATE TABLE "Project" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "code" TEXT NOT NULL, "name" TEXT NOT NULL,
  "description" TEXT, "managerId" TEXT, "startDate" DATE, "deadline" DATE,
  "priority" "ProjectPriority" NOT NULL DEFAULT 'MEDIUM', "status" "ProjectStatus" NOT NULL DEFAULT 'PLANNING',
  "category" TEXT, "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], "color" TEXT, "archivedAt" TIMESTAMP(3),
  "createdById" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Project_pkey" PRIMARY KEY("id"), CONSTRAINT "Project_organizationId_fkey" FOREIGN KEY("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Project_managerId_fkey" FOREIGN KEY("managerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Project_id_organizationId_key" ON "Project"("id","organizationId");
CREATE UNIQUE INDEX "Project_organizationId_code_key" ON "Project"("organizationId","code");
CREATE INDEX "Project_organizationId_status_deadline_idx" ON "Project"("organizationId","status","deadline");
CREATE TABLE "ProjectMember"("id" TEXT NOT NULL,"organizationId" TEXT NOT NULL,"projectId" TEXT NOT NULL,"userId" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "ProjectMember_pkey" PRIMARY KEY("id"),CONSTRAINT "ProjectMember_projectId_organizationId_fkey" FOREIGN KEY("projectId","organizationId") REFERENCES "Project"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE,CONSTRAINT "ProjectMember_userId_fkey" FOREIGN KEY("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE);
ALTER TABLE "ProjectMember" ADD CONSTRAINT "ProjectMember_organizationId_fkey" FOREIGN KEY("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE UNIQUE INDEX "ProjectMember_projectId_userId_key" ON "ProjectMember"("projectId","userId");
CREATE INDEX "ProjectMember_organizationId_userId_idx" ON "ProjectMember"("organizationId","userId");
CREATE TABLE "ProjectTask"("id" TEXT NOT NULL,"organizationId" TEXT NOT NULL,"projectId" TEXT NOT NULL,"title" TEXT NOT NULL,"description" TEXT,"priority" "ProjectTaskPriority" NOT NULL DEFAULT 'MEDIUM',"status" "ProjectTaskStatus" NOT NULL DEFAULT 'TODO',"startDate" DATE,"dueDate" DATE,"estimatedHours" DECIMAL(8,2),"labels" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],"createdById" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,CONSTRAINT "ProjectTask_pkey" PRIMARY KEY("id"),CONSTRAINT "ProjectTask_projectId_organizationId_fkey" FOREIGN KEY("projectId","organizationId") REFERENCES "Project"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE,CONSTRAINT "ProjectTask_creatorId_fkey" FOREIGN KEY("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE);
CREATE UNIQUE INDEX "ProjectTask_id_organizationId_key" ON "ProjectTask"("id","organizationId");
CREATE INDEX "ProjectTask_organizationId_projectId_status_dueDate_idx" ON "ProjectTask"("organizationId","projectId","status","dueDate");
CREATE INDEX "ProjectTask_organizationId_createdAt_idx" ON "ProjectTask"("organizationId","createdAt");
CREATE TABLE "ProjectTaskAssignee"("id" TEXT NOT NULL,"organizationId" TEXT NOT NULL,"taskId" TEXT NOT NULL,"userId" TEXT NOT NULL,CONSTRAINT "ProjectTaskAssignee_pkey" PRIMARY KEY("id"),CONSTRAINT "ProjectTaskAssignee_taskId_organizationId_fkey" FOREIGN KEY("taskId","organizationId") REFERENCES "ProjectTask"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE,CONSTRAINT "ProjectTaskAssignee_userId_fkey" FOREIGN KEY("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE);
ALTER TABLE "ProjectTaskAssignee" ADD CONSTRAINT "ProjectTaskAssignee_organizationId_fkey" FOREIGN KEY("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE UNIQUE INDEX "ProjectTaskAssignee_taskId_userId_key" ON "ProjectTaskAssignee"("taskId","userId");
CREATE INDEX "ProjectTaskAssignee_organizationId_userId_idx" ON "ProjectTaskAssignee"("organizationId","userId");
CREATE TABLE "ProjectTaskComment"("id" TEXT NOT NULL,"organizationId" TEXT NOT NULL,"taskId" TEXT NOT NULL,"authorId" TEXT NOT NULL,"body" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "ProjectTaskComment_pkey" PRIMARY KEY("id"),CONSTRAINT "ProjectTaskComment_taskId_organizationId_fkey" FOREIGN KEY("taskId","organizationId") REFERENCES "ProjectTask"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE,CONSTRAINT "ProjectTaskComment_authorId_fkey" FOREIGN KEY("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE);
ALTER TABLE "ProjectTaskComment" ADD CONSTRAINT "ProjectTaskComment_organizationId_fkey" FOREIGN KEY("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "ProjectTaskComment_organizationId_taskId_createdAt_idx" ON "ProjectTaskComment"("organizationId","taskId","createdAt");

-- Tenant participation must refer to a user who has a membership in the same
-- organization. User.id alone is global and cannot enforce tenant boundaries.
ALTER TABLE "Project" ADD CONSTRAINT "Project_managerId_organizationId_membership_fkey"
  FOREIGN KEY ("managerId", "organizationId") REFERENCES "OrganizationMembership"("userId", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectMember" ADD CONSTRAINT "ProjectMember_userId_organizationId_membership_fkey"
  FOREIGN KEY ("userId", "organizationId") REFERENCES "OrganizationMembership"("userId", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectTaskAssignee" ADD CONSTRAINT "ProjectTaskAssignee_userId_organizationId_membership_fkey"
  FOREIGN KEY ("userId", "organizationId") REFERENCES "OrganizationMembership"("userId", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Permission.id has no database-side default in existing deployments; Prisma
-- generates UUIDs in the application. Supply IDs explicitly for this SQL seed.
INSERT INTO "Permission"("id","key","name","description","module","action") VALUES
(gen_random_uuid()::text,'projects.view','View projects and tasks','View projects and assigned tasks','projects','view'),
(gen_random_uuid()::text,'projects.manage','Manage projects and tasks','Create and manage organization projects and tasks','projects','manage') ON CONFLICT("key") DO NOTHING;
INSERT INTO "RolePermission"("roleId","permissionId","createdAt") SELECT r."id",p."id",CURRENT_TIMESTAMP FROM "Role" r JOIN "Permission" p ON p."key" IN ('projects.view','projects.manage') WHERE r."scope"='ORGANIZATION' AND r."organizationId" IS NOT NULL AND r."key" IN ('org_admin','hr_manager') ON CONFLICT("roleId","permissionId") DO NOTHING;
INSERT INTO "RolePermission"("roleId","permissionId","createdAt") SELECT r."id",p."id",CURRENT_TIMESTAMP FROM "Role" r JOIN "Permission" p ON p."key"='projects.view' WHERE r."scope"='ORGANIZATION' AND r."organizationId" IS NOT NULL AND r."key"='employee' ON CONFLICT("roleId","permissionId") DO NOTHING;

COMMIT;
