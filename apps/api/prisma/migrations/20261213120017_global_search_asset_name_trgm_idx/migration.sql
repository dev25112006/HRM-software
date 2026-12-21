CREATE INDEX CONCURRENTLY "HrAsset_global_search_name_trgm_idx" ON "HrAsset" USING GIN ("name" gin_trgm_ops);
