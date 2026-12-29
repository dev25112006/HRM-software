CREATE INDEX CONCURRENTLY "Candidate_global_search_first_name_trgm_idx" ON "Candidate" USING GIN ("firstName" gin_trgm_ops);
