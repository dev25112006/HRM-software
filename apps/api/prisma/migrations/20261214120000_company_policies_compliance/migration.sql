BEGIN;

DO $$
DECLARE enterprise_plans INTEGER;
BEGIN
  SELECT COUNT(*) INTO enterprise_plans
  FROM "SubscriptionPlan" plan
  JOIN "Product" product ON product."id" = plan."productId"
  WHERE product."slug" = 'hrm' AND plan."key" = 'enterprise';
  IF enterprise_plans <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one HRM Enterprise plan; found %.', enterprise_plans;
  END IF;
  IF EXISTS (
    SELECT 1 FROM "SubscriptionPlan" plan
    JOIN "Product" product ON product."id" = plan."productId"
    WHERE product."slug" = 'hrm' AND plan."key" = 'enterprise'
      AND jsonb_typeof(plan."entitlements"->'modules') IS DISTINCT FROM 'array'
  ) THEN
    RAISE EXCEPTION 'The HRM Enterprise module catalog is not a JSON array; refusing to overwrite it.';
  END IF;
END $$;

CREATE TYPE "PolicyStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
CREATE TYPE "PolicyFieldType" AS ENUM ('SHORT_TEXT', 'LONG_TEXT', 'NUMBER', 'DATE', 'DROPDOWN', 'MULTI_SELECT', 'CHECKBOX', 'URL', 'ATTACHMENT');

CREATE TABLE "PolicyCategory" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "name" VARCHAR(80) NOT NULL,
  "description" VARCHAR(500), "icon" VARCHAR(40) NOT NULL DEFAULT 'shield-check',
  "color" VARCHAR(24) NOT NULL DEFAULT 'orange', "isSystem" BOOLEAN NOT NULL DEFAULT false,
  "archivedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "PolicyCategory_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Policy" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "reference" VARCHAR(40) NOT NULL,
  "currentVersion" INTEGER NOT NULL DEFAULT 1, "archivedAt" TIMESTAMP(3), "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Policy_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "PolicyVersion" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "policyId" TEXT NOT NULL,
  "version" INTEGER NOT NULL, "title" VARCHAR(200) NOT NULL, "description" VARCHAR(3000),
  "content" TEXT NOT NULL, "categoryId" TEXT NOT NULL, "status" "PolicyStatus" NOT NULL DEFAULT 'DRAFT',
  "storageKey" TEXT, "documentName" VARCHAR(180), "documentMimeType" VARCHAR(120), "documentSize" INTEGER,
  "effectiveDate" DATE, "reviewDate" DATE, "publishedAt" TIMESTAMP(3), "authorId" TEXT NOT NULL,
  "acknowledgementRequired" BOOLEAN NOT NULL DEFAULT true, "acknowledgementDeadline" DATE,
  "renewAcknowledgement" BOOLEAN NOT NULL DEFAULT false, "revisionNotes" VARCHAR(2000),
  "customValues" JSONB NOT NULL DEFAULT '{}', "allEmployees" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PolicyVersion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PolicyVersion_version_positive" CHECK ("version" > 0),
  CONSTRAINT "PolicyVersion_document_metadata_consistent" CHECK (("storageKey" IS NULL AND "documentName" IS NULL AND "documentMimeType" IS NULL AND "documentSize" IS NULL) OR ("storageKey" IS NOT NULL AND "documentName" IS NOT NULL AND "documentMimeType" IN ('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document') AND "documentSize" > 0))
);
CREATE TABLE "PolicyCustomField" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "label" VARCHAR(100) NOT NULL,
  "helpText" VARCHAR(500), "type" "PolicyFieldType" NOT NULL, "required" BOOLEAN NOT NULL DEFAULT false,
  "options" JSONB NOT NULL DEFAULT '[]', "position" INTEGER NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "PolicyCustomField_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "PolicyAudienceDepartment" (
  "organizationId" TEXT NOT NULL, "policyVersionId" TEXT NOT NULL, "departmentId" TEXT NOT NULL,
  CONSTRAINT "PolicyAudienceDepartment_pkey" PRIMARY KEY ("policyVersionId","departmentId")
);
CREATE TABLE "PolicyAudienceDesignation" (
  "organizationId" TEXT NOT NULL, "policyVersionId" TEXT NOT NULL, "designationId" TEXT NOT NULL,
  CONSTRAINT "PolicyAudienceDesignation_pkey" PRIMARY KEY ("policyVersionId","designationId")
);
CREATE TABLE "PolicyAudienceEmployee" (
  "organizationId" TEXT NOT NULL, "policyVersionId" TEXT NOT NULL, "employeeProfileId" TEXT NOT NULL,
  CONSTRAINT "PolicyAudienceEmployee_pkey" PRIMARY KEY ("policyVersionId","employeeProfileId")
);
CREATE TABLE "PolicyAudienceRole" (
  "organizationId" TEXT NOT NULL, "policyVersionId" TEXT NOT NULL, "roleId" TEXT NOT NULL,
  CONSTRAINT "PolicyAudienceRole_pkey" PRIMARY KEY ("policyVersionId","roleId")
);
CREATE TABLE "PolicyAcknowledgement" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "policyVersionId" TEXT NOT NULL,
  "employeeProfileId" TEXT NOT NULL, "userId" TEXT NOT NULL, "readAt" TIMESTAMP(3), "acknowledgedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PolicyAcknowledgement_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PolicyCategory_organizationId_name_key" ON "PolicyCategory"("organizationId","name");
CREATE UNIQUE INDEX "PolicyCategory_id_organizationId_key" ON "PolicyCategory"("id","organizationId");
CREATE INDEX "PolicyCategory_organizationId_archivedAt_idx" ON "PolicyCategory"("organizationId","archivedAt");
CREATE UNIQUE INDEX "Policy_organizationId_reference_key" ON "Policy"("organizationId","reference");
CREATE UNIQUE INDEX "Policy_id_organizationId_key" ON "Policy"("id","organizationId");
CREATE INDEX "Policy_organizationId_archivedAt_deletedAt_idx" ON "Policy"("organizationId","archivedAt","deletedAt");
CREATE UNIQUE INDEX "PolicyVersion_policyId_version_key" ON "PolicyVersion"("policyId","version");
CREATE UNIQUE INDEX "PolicyVersion_id_organizationId_key" ON "PolicyVersion"("id","organizationId");
CREATE INDEX "PolicyVersion_organizationId_status_publishedAt_idx" ON "PolicyVersion"("organizationId","status","publishedAt");
CREATE INDEX "PolicyVersion_organizationId_categoryId_status_idx" ON "PolicyVersion"("organizationId","categoryId","status");
CREATE INDEX "PolicyVersion_policyId_version_idx" ON "PolicyVersion"("policyId","version");
CREATE INDEX "PolicyVersion_reviewDate_idx" ON "PolicyVersion"("reviewDate");
CREATE UNIQUE INDEX "PolicyCustomField_organizationId_label_key" ON "PolicyCustomField"("organizationId","label");
CREATE UNIQUE INDEX "PolicyCustomField_id_organizationId_key" ON "PolicyCustomField"("id","organizationId");
CREATE INDEX "PolicyCustomField_organizationId_isActive_position_idx" ON "PolicyCustomField"("organizationId","isActive","position");
CREATE INDEX "PolicyAudienceDepartment_organizationId_departmentId_idx" ON "PolicyAudienceDepartment"("organizationId","departmentId");
CREATE INDEX "PolicyAudienceDesignation_organizationId_designationId_idx" ON "PolicyAudienceDesignation"("organizationId","designationId");
CREATE INDEX "PolicyAudienceEmployee_organizationId_employeeProfileId_idx" ON "PolicyAudienceEmployee"("organizationId","employeeProfileId");
CREATE INDEX "PolicyAudienceRole_organizationId_roleId_idx" ON "PolicyAudienceRole"("organizationId","roleId");
CREATE UNIQUE INDEX "PolicyAcknowledgement_organizationId_policyVersionId_employeeProfileId_key" ON "PolicyAcknowledgement"("organizationId","policyVersionId","employeeProfileId");
CREATE INDEX "PolicyAcknowledgement_organizationId_employeeProfileId_acknowledgedAt_idx" ON "PolicyAcknowledgement"("organizationId","employeeProfileId","acknowledgedAt");
CREATE INDEX "PolicyAcknowledgement_organizationId_policyVersionId_acknowledgedAt_idx" ON "PolicyAcknowledgement"("organizationId","policyVersionId","acknowledgedAt");

ALTER TABLE "PolicyCategory" ADD CONSTRAINT "PolicyCategory_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Policy" ADD CONSTRAINT "Policy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PolicyVersion" ADD CONSTRAINT "PolicyVersion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PolicyVersion" ADD CONSTRAINT "PolicyVersion_policyId_organizationId_fkey" FOREIGN KEY ("policyId","organizationId") REFERENCES "Policy"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PolicyVersion" ADD CONSTRAINT "PolicyVersion_categoryId_organizationId_fkey" FOREIGN KEY ("categoryId","organizationId") REFERENCES "PolicyCategory"("id","organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PolicyVersion" ADD CONSTRAINT "PolicyVersion_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PolicyCustomField" ADD CONSTRAINT "PolicyCustomField_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PolicyAudienceDepartment" ADD CONSTRAINT "PolicyAudienceDepartment_version_fkey" FOREIGN KEY ("policyVersionId","organizationId") REFERENCES "PolicyVersion"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PolicyAudienceDepartment" ADD CONSTRAINT "PolicyAudienceDepartment_department_fkey" FOREIGN KEY ("departmentId","organizationId") REFERENCES "Department"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PolicyAudienceDesignation" ADD CONSTRAINT "PolicyAudienceDesignation_version_fkey" FOREIGN KEY ("policyVersionId","organizationId") REFERENCES "PolicyVersion"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PolicyAudienceDesignation" ADD CONSTRAINT "PolicyAudienceDesignation_designation_fkey" FOREIGN KEY ("designationId","organizationId") REFERENCES "Designation"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PolicyAudienceEmployee" ADD CONSTRAINT "PolicyAudienceEmployee_version_fkey" FOREIGN KEY ("policyVersionId","organizationId") REFERENCES "PolicyVersion"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PolicyAudienceEmployee" ADD CONSTRAINT "PolicyAudienceEmployee_employee_fkey" FOREIGN KEY ("employeeProfileId","organizationId") REFERENCES "EmployeeProfile"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PolicyAudienceRole" ADD CONSTRAINT "PolicyAudienceRole_version_fkey" FOREIGN KEY ("policyVersionId","organizationId") REFERENCES "PolicyVersion"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PolicyAudienceRole" ADD CONSTRAINT "PolicyAudienceRole_role_fkey" FOREIGN KEY ("roleId","organizationId") REFERENCES "Role"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PolicyAcknowledgement" ADD CONSTRAINT "PolicyAcknowledgement_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PolicyAcknowledgement" ADD CONSTRAINT "PolicyAcknowledgement_version_fkey" FOREIGN KEY ("policyVersionId","organizationId") REFERENCES "PolicyVersion"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PolicyAcknowledgement" ADD CONSTRAINT "PolicyAcknowledgement_employee_fkey" FOREIGN KEY ("employeeProfileId","organizationId") REFERENCES "EmployeeProfile"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PolicyAcknowledgement" ADD CONSTRAINT "PolicyAcknowledgement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

WITH definitions("key","name","description","module","action") AS (VALUES
 ('policies.manage','Manage company policies','Create, edit, publish, revise, archive policies and manage categories and fields','policy-compliance','manage'),
 ('policies.view','View all company policies','View policy catalog and compliance dashboards','policy-compliance','view'),
 ('policies.employee.view','View assigned policies','View policies assigned to the current employee','policy-compliance','view'),
 ('policies.acknowledge','Acknowledge assigned policies','Acknowledge published policy versions assigned to the current employee','policy-compliance','acknowledge')
)
INSERT INTO "Permission" ("id","key","name","description","module","action","createdAt")
SELECT substr(md5("key"),1,8)||'-'||substr(md5("key"),9,4)||'-'||substr(md5("key"),13,4)||'-'||substr(md5("key"),17,4)||'-'||substr(md5("key"),21,12),"key","name","description","module","action",CURRENT_TIMESTAMP FROM definitions ON CONFLICT ("key") DO NOTHING;

INSERT INTO "RolePermission" ("roleId","permissionId","createdAt")
SELECT r."id",p."id",CURRENT_TIMESTAMP FROM "Role" r JOIN "Permission" p ON p."key" IN ('policies.manage','policies.view','policies.employee.view','policies.acknowledge')
WHERE r."scope"='ORGANIZATION' AND r."organizationId" IS NOT NULL AND r."key"='org_admin' ON CONFLICT DO NOTHING;
INSERT INTO "RolePermission" ("roleId","permissionId","createdAt")
SELECT r."id",p."id",CURRENT_TIMESTAMP FROM "Role" r JOIN "Permission" p ON p."key" IN ('policies.employee.view','policies.acknowledge')
WHERE r."scope"='ORGANIZATION' AND r."organizationId" IS NOT NULL AND r."key"='employee' ON CONFLICT DO NOTHING;

-- Add the feature only to the HRM Enterprise catalog and explicit active
-- Enterprise snapshots. Professional and legacy tenants are untouched.
UPDATE "SubscriptionPlan" plan SET "entitlements"=jsonb_set(plan."entitlements",'{modules}',plan."entitlements"->'modules'||'["policy-compliance"]'::jsonb,true),"updatedAt"=CURRENT_TIMESTAMP
FROM "Product" product WHERE product."id"=plan."productId" AND product."slug"='hrm' AND plan."key"='enterprise'
AND jsonb_typeof(plan."entitlements"->'modules')='array' AND NOT (plan."entitlements"->'modules' @> '["policy-compliance"]'::jsonb);
UPDATE "TenantSubscription" sub SET "entitlements"=jsonb_set(sub."entitlements",'{modules}',sub."entitlements"->'modules'||'["policy-compliance"]'::jsonb,true),"updatedAt"=CURRENT_TIMESTAMP
FROM "SubscriptionPlan" plan JOIN "Product" product ON product."id"=plan."productId"
WHERE sub."planId"=plan."id" AND product."slug"='hrm' AND plan."key"='enterprise'
AND sub."status" IN ('ACTIVE','TRIAL','PAST_DUE','SUSPENDED')
AND jsonb_typeof(sub."entitlements"->'modules')='array' AND NOT (sub."entitlements"->'modules' @> '["policy-compliance"]'::jsonb);

COMMIT;
