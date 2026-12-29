'use strict';

const path = require('node:path');
const { createRequire } = require('node:module');
const { databaseFingerprint, prismaErrorCode } = require('./migration-safety.cjs');

const repoRoot = path.resolve(__dirname, '../..');
const apiRequire = createRequire(path.join(repoRoot, 'apps/api/package.json'));
const REVIEWED_MIGRATIONS = [
  '20261228180000_attendance_office_geofences',
  '20261228183000_attendance_work_locations',
  '20261228190000_payroll_maker_checker_calculator',
  '20261228200000_payroll_variable_pay_and_execution',
  '20261228203000_payroll_payment_status_lookup',
];

async function inspectMigrationTarget(prisma) {
  const identityRows = await prisma.$queryRaw`
    SELECT current_database() AS "databaseName",
           current_schema() AS "schemaName",
           current_user AS "databaseUser",
           current_setting('server_version') AS "serverVersion"
  `;
  if (!identityRows[0]) throw new Error('Database identity query returned no row.');
  const identity = {
    databaseName: String(identityRows[0].databaseName),
    schemaName: String(identityRows[0].schemaName),
    databaseUser: String(identityRows[0].databaseUser),
    serverVersion: String(identityRows[0].serverVersion),
  };
  const fingerprint = databaseFingerprint(identity);

  const ledgerRows = await prisma.$queryRaw`
    SELECT to_regclass(format('%I.%I', current_schema(), '_prisma_migrations')) IS NOT NULL AS present
  `;
  const migrationLedgerPresent = Boolean(ledgerRows[0]?.present);
  const migrations = migrationLedgerPresent ? await prisma.$queryRaw`
    SELECT migration_name AS "name",
           started_at AS "startedAt",
           finished_at AS "finishedAt",
           rolled_back_at AS "rolledBackAt",
           applied_steps_count AS "appliedStepsCount"
    FROM "_prisma_migrations"
    ORDER BY started_at, migration_name
  ` : [];

  const catalogRows = await prisma.$queryRaw`
    SELECT
      to_regclass('"Branch"') IS NOT NULL AS "branchTable",
      to_regclass('"AttendanceRecord"') IS NOT NULL AS "attendanceRecordTable",
      to_regclass('"PayrollPeriod"') IS NOT NULL AS "payrollPeriodTable",
      to_regclass('"PayrollPayment"') IS NOT NULL AS "payrollPaymentTable",
      to_regclass('"PayrollVariablePay"') IS NOT NULL AS "payrollVariablePayTable",
      to_regclass('"PayrollBankExport"') IS NOT NULL AS "payrollBankExportTable",
      to_regtype('"AttendanceWorkLocation"') IS NOT NULL AS "attendanceWorkLocationEnum",
      to_regtype('"PayrollVariablePayStatus"') IS NOT NULL AS "payrollVariablePayStatusEnum",
      to_regtype('"PayrollPaymentExecutionStatus"') IS NOT NULL AS "payrollPaymentExecutionStatusEnum",
      to_regtype('"PayrollBankExportStatus"') IS NOT NULL AS "payrollBankExportStatusEnum",
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'Branch' AND column_name = 'latitude') AS "branchLatitudeColumn",
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'Branch' AND column_name = 'longitude') AS "branchLongitudeColumn",
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'Branch' AND column_name = 'allowedRadiusMeters') AS "branchRadiusColumn",
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'AttendanceRecord' AND column_name = 'workLocation') AS "workLocationColumn",
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'PayrollPeriod' AND column_name = 'calculatedById') AS "calculatedByColumn",
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'PayrollPeriod' AND column_name = 'paymentStatus') AS "periodPaymentStatusColumn",
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'PayrollPayment' AND column_name = 'executionStatus') AS "paymentExecutionStatusColumn",
      (SELECT convalidated FROM pg_constraint WHERE conrelid = to_regclass('"Branch"') AND conname = 'Branch_attendance_geofence_valid') AS "geofenceConstraintValidated",
      (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = to_regclass('"Branch"') AND conname = 'Branch_attendance_geofence_valid') AS "geofenceConstraintDefinition",
      (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = to_regclass('"PayrollPeriod"') AND conname = 'PayrollPeriod_calculatedById_fkey') AS "calculatedByForeignKeyDefinition",
      COALESCE((SELECT array_agg(indexname ORDER BY indexname) FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'PayrollPayment'), ARRAY[]::text[]) AS "payrollPaymentIndexes"
  `;
  const schema = catalogRows[0] ?? {};

  let geofenceRows = null;
  if (schema.branchLatitudeColumn && schema.branchLongitudeColumn && schema.branchRadiusColumn) {
    const counts = await prisma.$queryRaw`
      SELECT count(*) FILTER (WHERE NOT (
               ("latitude" IS NULL AND "longitude" IS NULL AND "allowedRadiusMeters" IS NULL)
               OR ("latitude" IS NOT NULL AND "longitude" IS NOT NULL AND "allowedRadiusMeters" IS NOT NULL)
             ))::bigint AS "partialNullRows",
             count(*) FILTER (WHERE "latitude" IS NOT NULL AND "longitude" IS NOT NULL AND "allowedRadiusMeters" IS NOT NULL
               AND ("latitude" NOT BETWEEN -90 AND 90 OR "longitude" NOT BETWEEN -180 AND 180 OR "allowedRadiusMeters" NOT BETWEEN 1 AND 10000))::bigint AS "outOfRangeRows"
      FROM "Branch"
    `;
    geofenceRows = {
      partialNullRows: Number(counts[0]?.partialNullRows ?? 0),
      outOfRangeRows: Number(counts[0]?.outOfRangeRows ?? 0),
    };
  }

  const byName = new Map(migrations.map((migration) => [migration.name, migration]));
  const reviewedMigrationStatus = REVIEWED_MIGRATIONS.map((name) => {
    const migration = byName.get(name);
    if (!migration) return { name, status: 'not-in-ledger' };
    if (migration.rolledBackAt) return { name, status: 'rolled-back', startedAt: migration.startedAt, finishedAt: migration.finishedAt, appliedStepsCount: migration.appliedStepsCount };
    if (!migration.finishedAt) return { name, status: 'unfinished-or-failed', startedAt: migration.startedAt, appliedStepsCount: migration.appliedStepsCount };
    return { name, status: 'applied', startedAt: migration.startedAt, finishedAt: migration.finishedAt, appliedStepsCount: migration.appliedStepsCount };
  });

  return {
    identity,
    fingerprint,
    migrationLedgerPresent,
    migrationCount: migrations.length,
    reviewedMigrationStatus,
    schema,
    geofenceRows,
  };
}

async function main() {
  if (!process.env.DATABASE_URL?.trim()) {
    process.stderr.write('DATABASE_URL is missing. Set it securely in the trusted operator environment; this command never reads a .env file.\n');
    process.exitCode = 2;
    return;
  }

  let prisma;
  try {
    const { PrismaClient } = apiRequire('@prisma/client');
    prisma = new PrismaClient();
    const snapshot = await inspectMigrationTarget(prisma);
    process.stdout.write(`${JSON.stringify(snapshot, null, 2)}\n`);
  } catch (error) {
    const code = prismaErrorCode(error?.code ?? error?.errorCode ?? error?.message);
    process.stderr.write(`${JSON.stringify({ error: 'read_only_database_inspection_failed', prismaCode: code })}\n`);
    process.exitCode = 1;
  } finally {
    if (prisma) await prisma.$disconnect().catch(() => undefined);
  }
}

if (require.main === module) void main();

module.exports = { REVIEWED_MIGRATIONS, inspectMigrationTarget };
