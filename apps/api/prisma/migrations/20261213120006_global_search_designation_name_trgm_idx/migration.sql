CREATE INDEX CONCURRENTLY "Designation_global_search_name_trgm_idx" ON "Designation" USING GIN ("name" gin_trgm_ops);
