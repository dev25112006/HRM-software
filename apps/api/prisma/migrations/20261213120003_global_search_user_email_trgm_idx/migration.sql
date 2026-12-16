CREATE INDEX CONCURRENTLY "User_global_search_email_trgm_idx" ON "User" USING GIN ("email" gin_trgm_ops);
