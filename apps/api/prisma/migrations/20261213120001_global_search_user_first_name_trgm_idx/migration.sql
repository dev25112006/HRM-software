CREATE INDEX CONCURRENTLY "User_global_search_first_name_trgm_idx" ON "User" USING GIN ("firstName" gin_trgm_ops);
