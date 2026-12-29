CREATE INDEX CONCURRENTLY "JobOpening_global_search_title_trgm_idx" ON "JobOpening" USING GIN ("title" gin_trgm_ops);
