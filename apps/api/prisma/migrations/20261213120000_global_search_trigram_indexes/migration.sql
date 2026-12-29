-- Keep this migration to one SQL statement. Prisma sends a migration file as
-- one SQL batch, and PostgreSQL implicitly wraps multi-statement batches in a
-- transaction. The concurrent index builds therefore live in separate,
-- ordered migrations, one index per file.
-- If a concurrent build itself fails, check pg_index.indisvalid and remove
-- only that invalid index with DROP INDEX CONCURRENTLY before retrying it.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
