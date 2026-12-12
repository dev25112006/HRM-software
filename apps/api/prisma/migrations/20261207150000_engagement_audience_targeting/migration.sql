CREATE TYPE "EngagementAudienceType" AS ENUM (
  'ALL_EMPLOYEES',
  'SPECIFIC_EMPLOYEES',
  'DEPARTMENTS',
  'DESIGNATIONS',
  'ROLES',
  'CUSTOM'
);

ALTER TABLE "EngagementPost"
  ADD COLUMN "audienceType" "EngagementAudienceType" NOT NULL DEFAULT 'ALL_EMPLOYEES';

CREATE UNIQUE INDEX "EngagementPost_id_organizationId_key"
  ON "EngagementPost"("id", "organizationId");

CREATE TABLE "EngagementAudienceMember" (
  "postId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "employeeProfileId" TEXT NOT NULL,
  CONSTRAINT "EngagementAudienceMember_pkey" PRIMARY KEY ("postId", "employeeProfileId"),
  CONSTRAINT "EngagementAudienceMember_postId_organizationId_fkey"
    FOREIGN KEY ("postId", "organizationId") REFERENCES "EngagementPost"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EngagementAudienceMember_employeeProfileId_organizationId_fkey"
    FOREIGN KEY ("employeeProfileId", "organizationId") REFERENCES "EmployeeProfile"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "EngagementAudienceMember_organizationId_employeeProfileId_idx"
  ON "EngagementAudienceMember"("organizationId", "employeeProfileId");

CREATE TABLE "EngagementAudienceDepartment" (
  "postId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "departmentId" TEXT NOT NULL,
  CONSTRAINT "EngagementAudienceDepartment_pkey" PRIMARY KEY ("postId", "departmentId"),
  CONSTRAINT "EngagementAudienceDepartment_postId_organizationId_fkey"
    FOREIGN KEY ("postId", "organizationId") REFERENCES "EngagementPost"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EngagementAudienceDepartment_departmentId_organizationId_fkey"
    FOREIGN KEY ("departmentId", "organizationId") REFERENCES "Department"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "EngagementAudienceDepartment_organizationId_departmentId_idx"
  ON "EngagementAudienceDepartment"("organizationId", "departmentId");

CREATE TABLE "EngagementAudienceDesignation" (
  "postId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "designationId" TEXT NOT NULL,
  CONSTRAINT "EngagementAudienceDesignation_pkey" PRIMARY KEY ("postId", "designationId"),
  CONSTRAINT "EngagementAudienceDesignation_postId_organizationId_fkey"
    FOREIGN KEY ("postId", "organizationId") REFERENCES "EngagementPost"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EngagementAudienceDesignation_designationId_organizationId_fkey"
    FOREIGN KEY ("designationId", "organizationId") REFERENCES "Designation"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "EngagementAudienceDesignation_organizationId_designationId_idx"
  ON "EngagementAudienceDesignation"("organizationId", "designationId");

CREATE TABLE "EngagementAudienceRole" (
  "postId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "roleId" TEXT NOT NULL,
  CONSTRAINT "EngagementAudienceRole_pkey" PRIMARY KEY ("postId", "roleId"),
  CONSTRAINT "EngagementAudienceRole_postId_organizationId_fkey"
    FOREIGN KEY ("postId", "organizationId") REFERENCES "EngagementPost"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EngagementAudienceRole_roleId_organizationId_fkey"
    FOREIGN KEY ("roleId", "organizationId") REFERENCES "Role"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "EngagementAudienceRole_organizationId_roleId_idx"
  ON "EngagementAudienceRole"("organizationId", "roleId");
