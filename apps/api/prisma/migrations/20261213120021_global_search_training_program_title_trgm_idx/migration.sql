CREATE INDEX CONCURRENTLY "TrainingProgram_global_search_title_trgm_idx" ON "TrainingProgram" USING GIN ("title" gin_trgm_ops);
