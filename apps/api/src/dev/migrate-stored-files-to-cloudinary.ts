import { config } from 'dotenv';
import { resolve } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { CloudinaryStorageProvider } from '../documents/cloudinary-storage.provider';
import { DocumentStorage } from '../documents/document-storage';

const repoRoot = resolve(__dirname, '..', '..', '..', '..');
config({ path: resolve(repoRoot, '.env'), override: false });

const execute = process.argv.includes('--execute');
const allowProduction = process.argv.includes('--allow-production');
const batchArgument = process.argv.find((argument) => argument.startsWith('--batch-size='));
const batchSize = batchArgument ? Number(batchArgument.slice('--batch-size='.length)) : 20;
if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new Error('--batch-size must be a whole number from 1 to 100');
if (process.env.NODE_ENV === 'production' && execute && !allowProduction) {
  throw new Error('Production migration requires --allow-production in addition to --execute.');
}
if (execute && process.env.STORAGE_PROVIDER !== 'cloudinary') {
  throw new Error('Set STORAGE_PROVIDER=cloudinary before executing the migration.');
}

const prisma = new PrismaService();
const cloudinary = new CloudinaryStorageProvider();
const storage = new DocumentStorage(prisma, undefined, cloudinary);

async function main() {
  await prisma.$connect();
  const counts = await prisma.$queryRaw<Array<{ provider: string; status: string; count: bigint }>>`
    SELECT "provider", "cloudinaryMigrationStatus" AS "status", COUNT(*)::bigint AS "count"
    FROM "StoredFile"
    GROUP BY "provider", "cloudinaryMigrationStatus"
    ORDER BY "provider", "status"
  `;
  const summary = counts.map(({ provider, status, count }) => ({ provider, status, count: Number(count) }));
  const eligible = summary.filter((row) => ['postgres', 'r2'].includes(row.provider) && ['NOT_STARTED', 'FAILED'].includes(row.status)).reduce((total, row) => total + row.count, 0);
  console.log(JSON.stringify({ mode: execute ? 'execute' : 'dry-run', batchSize, providerStatusCounts: summary, eligibleForMigration: eligible, originalsRetained: true }));
  if (!execute || eligible === 0) return;
  if (!cloudinary.isConfigured()) throw new Error('Cloudinary credentials are required to execute the migration.');

  let cursor: string | undefined;
  let processed = 0;
  let migrated = 0;
  let failed = 0;
  while (true) {
    const rows = cursor
      ? await prisma.$queryRaw<Array<{ storageKey: string }>>`SELECT "storageKey" FROM "StoredFile" WHERE "provider" IN ('postgres', 'r2') AND "cloudinaryMigrationStatus" IN ('NOT_STARTED', 'FAILED') AND "storageKey" > ${cursor} ORDER BY "storageKey" ASC LIMIT ${batchSize}`
      : await prisma.$queryRaw<Array<{ storageKey: string }>>`SELECT "storageKey" FROM "StoredFile" WHERE "provider" IN ('postgres', 'r2') AND "cloudinaryMigrationStatus" IN ('NOT_STARTED', 'FAILED') ORDER BY "storageKey" ASC LIMIT ${batchSize}`;
    if (!rows.length) break;
    for (const row of rows) {
      cursor = row.storageKey;
      processed += 1;
      try {
        await storage.migrateToCloudinary(row.storageKey);
        migrated += 1;
      } catch {
        failed += 1;
        await storage.markCloudinaryMigrationFailure(row.storageKey).catch(() => undefined);
      }
      if (processed % batchSize === 0 || processed === eligible) {
        console.log(JSON.stringify({ event: 'cloudinary.file_migration.progress', processed, eligible, migrated, failed }));
      }
    }
  }
  console.log(JSON.stringify({ event: 'cloudinary.file_migration.finished', processed, migrated, failed, originalsRetained: true }));
}

main().catch(() => {
  console.error('Cloudinary file migration stopped. Check the sanitized configuration and database/cloud storage connectivity. No local originals are automatically deleted.');
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
