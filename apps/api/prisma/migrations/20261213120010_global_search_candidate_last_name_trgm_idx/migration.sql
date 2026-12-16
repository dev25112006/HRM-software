CREATE INDEX CONCURRENTLY "Candidate_global_search_last_name_trgm_idx" ON "Candidate" USING GIN ("lastName" gin_trgm_ops);
