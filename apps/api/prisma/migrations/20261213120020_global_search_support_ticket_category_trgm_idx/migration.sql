CREATE INDEX CONCURRENTLY "SupportTicket_global_search_category_trgm_idx" ON "SupportTicket" USING GIN ("category" gin_trgm_ops);
