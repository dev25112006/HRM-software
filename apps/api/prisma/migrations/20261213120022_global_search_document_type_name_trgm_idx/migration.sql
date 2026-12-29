CREATE INDEX CONCURRENTLY "DocumentType_global_search_name_trgm_idx" ON "DocumentType" USING GIN ("name" gin_trgm_ops);
