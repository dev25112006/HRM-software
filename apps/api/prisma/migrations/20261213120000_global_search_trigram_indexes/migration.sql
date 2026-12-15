-- This migration intentionally is not wrapped in a transaction: CREATE INDEX
-- CONCURRENTLY cannot run inside one and avoids blocking writes during builds.
-- If a concurrent build fails, inspect pg_index.indisvalid, drop only that
-- invalid index with DROP INDEX CONCURRENTLY, then retry the pending migration.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX CONCURRENTLY IF NOT EXISTS "User_global_search_first_name_trgm_idx" ON "User" USING GIN ("firstName" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "User_global_search_last_name_trgm_idx" ON "User" USING GIN ("lastName" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "User_global_search_email_trgm_idx" ON "User" USING GIN ("email" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "EmployeeProfile_global_search_id_trgm_idx" ON "EmployeeProfile" USING GIN ("employeeId" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Department_global_search_name_trgm_idx" ON "Department" USING GIN ("name" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Designation_global_search_name_trgm_idx" ON "Designation" USING GIN ("name" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "LeaveType_global_search_name_trgm_idx" ON "LeaveType" USING GIN ("name" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "JobOpening_global_search_title_trgm_idx" ON "JobOpening" USING GIN ("title" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Candidate_global_search_first_name_trgm_idx" ON "Candidate" USING GIN ("firstName" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Candidate_global_search_last_name_trgm_idx" ON "Candidate" USING GIN ("lastName" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Candidate_global_search_email_trgm_idx" ON "Candidate" USING GIN ("email" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Project_global_search_name_trgm_idx" ON "Project" USING GIN ("name" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Project_global_search_code_trgm_idx" ON "Project" USING GIN ("code" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ProjectTask_global_search_title_trgm_idx" ON "ProjectTask" USING GIN ("title" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Vendor_global_search_name_trgm_idx" ON "Vendor" USING GIN ("vendorName" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Vendor_global_search_code_trgm_idx" ON "Vendor" USING GIN ("vendorCode" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "HrAsset_global_search_name_trgm_idx" ON "HrAsset" USING GIN ("name" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "HrAsset_global_search_tag_trgm_idx" ON "HrAsset" USING GIN ("tagNumber" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "SupportTicket_global_search_subject_trgm_idx" ON "SupportTicket" USING GIN ("subject" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "SupportTicket_global_search_category_trgm_idx" ON "SupportTicket" USING GIN ("category" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "TrainingProgram_global_search_title_trgm_idx" ON "TrainingProgram" USING GIN ("title" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "DocumentType_global_search_name_trgm_idx" ON "DocumentType" USING GIN ("name" gin_trgm_ops);
