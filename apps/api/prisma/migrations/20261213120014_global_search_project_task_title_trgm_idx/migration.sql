CREATE INDEX CONCURRENTLY "ProjectTask_global_search_title_trgm_idx" ON "ProjectTask" USING GIN ("title" gin_trgm_ops);
