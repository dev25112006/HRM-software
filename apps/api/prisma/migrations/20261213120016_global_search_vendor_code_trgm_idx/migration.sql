CREATE INDEX CONCURRENTLY "Vendor_global_search_code_trgm_idx" ON "Vendor" USING GIN ("vendorCode" gin_trgm_ops);
