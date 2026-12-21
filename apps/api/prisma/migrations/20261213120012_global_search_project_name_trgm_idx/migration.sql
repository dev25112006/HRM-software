CREATE INDEX CONCURRENTLY "Project_global_search_name_trgm_idx" ON "Project" USING GIN ("name" gin_trgm_ops);
