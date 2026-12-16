CREATE INDEX CONCURRENTLY "Project_global_search_code_trgm_idx" ON "Project" USING GIN ("code" gin_trgm_ops);
