CREATE INDEX CONCURRENTLY "Vendor_global_search_name_trgm_idx" ON "Vendor" USING GIN ("vendorName" gin_trgm_ops);
