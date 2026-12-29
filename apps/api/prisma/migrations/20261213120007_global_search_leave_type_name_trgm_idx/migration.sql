CREATE INDEX CONCURRENTLY "LeaveType_global_search_name_trgm_idx" ON "LeaveType" USING GIN ("name" gin_trgm_ops);
