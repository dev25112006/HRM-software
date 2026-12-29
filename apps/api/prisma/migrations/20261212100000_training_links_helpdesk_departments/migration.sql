ALTER TABLE "TrainingProgram"
  ADD COLUMN "category" TEXT NOT NULL DEFAULT 'General',
  ADD COLUMN "videoUrl" TEXT;

ALTER TABLE "SupportTicket"
  ADD COLUMN "departmentId" TEXT;

ALTER TABLE "SupportTicket"
  ADD CONSTRAINT "SupportTicket_departmentId_organizationId_fkey"
  FOREIGN KEY ("departmentId", "organizationId")
  REFERENCES "Department"("id", "organizationId")
  ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE INDEX "SupportTicket_organizationId_departmentId_status_updatedAt_idx"
  ON "SupportTicket"("organizationId", "departmentId", "status", "updatedAt");
