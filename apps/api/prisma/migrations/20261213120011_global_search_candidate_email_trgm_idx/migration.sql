CREATE INDEX CONCURRENTLY "Candidate_global_search_email_trgm_idx" ON "Candidate" USING GIN ("email" gin_trgm_ops);
