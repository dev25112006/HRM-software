export type MigrationHistoryRow = {
  migration_name: string;
  finished_at: Date | null;
  rolled_back_at: Date | null;
};

export function compareMigrationHistory(localNames: Iterable<string>, rows: MigrationHistoryRow[]) {
  const local = new Set(localNames);
  const successful = new Set(rows.filter((row) => row.finished_at && !row.rolled_back_at).map((row) => row.migration_name));
  return {
    missing: [...local].filter((name) => !successful.has(name)),
    unknown: [...successful].filter((name) => !local.has(name)),
    unresolvedFailures: rows.filter((row) => !row.finished_at && !row.rolled_back_at).length,
  };
}
