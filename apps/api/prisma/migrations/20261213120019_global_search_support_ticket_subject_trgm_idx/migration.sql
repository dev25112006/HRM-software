CREATE INDEX CONCURRENTLY "SupportTicket_global_search_subject_trgm_idx" ON "SupportTicket" USING GIN ("subject" gin_trgm_ops);
