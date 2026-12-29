CREATE INDEX CONCURRENTLY "User_global_search_last_name_trgm_idx" ON "User" USING GIN ("lastName" gin_trgm_ops);
