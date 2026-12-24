import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('User authentication schema migration', () => {
  it('declares every MFA User field queried during login in an additive migration', () => {
    const root = resolve(__dirname, '../..');
    const schema = readFileSync(resolve(root, 'prisma/schema.prisma'), 'utf8');
    const migration = readFileSync(resolve(root, 'prisma/migrations/20261224130000_user_mfa/migration.sql'), 'utf8');
    const userModel = schema.match(/model User \{([\s\S]*?)\n\}/)?.[1] ?? '';

    for (const field of ['mfaSecretEncrypted', 'mfaEnabledAt', 'mfaRecoveryCodeHashes']) {
      expect(userModel).toMatch(new RegExp(`\\b${field}\\b`));
      expect(migration).toContain(`"${field}"`);
    }
    expect(migration).toMatch(/ALTER TABLE "User"\s+ADD COLUMN/);
    expect(migration).not.toMatch(/DROP\s+(?:TABLE|COLUMN)|TRUNCATE\s+/i);
  });
});
