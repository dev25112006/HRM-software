CREATE INDEX CONCURRENTLY "Department_global_search_name_trgm_idx" ON "Department" USING GIN ("name" gin_trgm_ops);
