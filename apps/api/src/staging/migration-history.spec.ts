import { compareMigrationHistory } from './migration-history';

describe('compareMigrationHistory', () => {
  it('accepts a complete migration history and ignores resolved rollback attempts', () => {
    const result = compareMigrationHistory(['a', 'b'], [
      { migration_name: 'a', finished_at: new Date(), rolled_back_at: null },
      { migration_name: 'b', finished_at: new Date(), rolled_back_at: null },
      { migration_name: 'b', finished_at: null, rolled_back_at: new Date() },
    ]);

    expect(result).toEqual({ missing: [], unknown: [], unresolvedFailures: 0 });
  });

  it('reports missing, unknown and unresolved migration records independently', () => {
    const result = compareMigrationHistory(['expected'], [
      { migration_name: 'removed-from-checkout', finished_at: new Date(), rolled_back_at: null },
      { migration_name: 'pending', finished_at: null, rolled_back_at: null },
    ]);

    expect(result).toEqual({ missing: ['expected'], unknown: ['removed-from-checkout'], unresolvedFailures: 1 });
  });
});
