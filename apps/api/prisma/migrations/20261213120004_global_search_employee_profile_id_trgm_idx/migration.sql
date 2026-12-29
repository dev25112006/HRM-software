CREATE INDEX CONCURRENTLY "EmployeeProfile_global_search_id_trgm_idx" ON "EmployeeProfile" USING GIN ("employeeId" gin_trgm_ops);
