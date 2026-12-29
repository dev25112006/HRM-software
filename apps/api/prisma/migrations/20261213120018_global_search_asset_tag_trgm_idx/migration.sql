CREATE INDEX CONCURRENTLY "HrAsset_global_search_tag_trgm_idx" ON "HrAsset" USING GIN ("tagNumber" gin_trgm_ops);
