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

  it('matches the MFA field types, nullability and defaults with the Prisma model', () => {
    const root = resolve(__dirname, '../..');
    const schema = readFileSync(resolve(root, 'prisma/schema.prisma'), 'utf8');
    const migration = readFileSync(resolve(root, 'prisma/migrations/20261224130000_user_mfa/migration.sql'), 'utf8');
    const userModel = schema.match(/model User \{([\s\S]*?)\n\}/)?.[1] ?? '';
    const challengeModel = schema.match(/model MfaLoginChallenge \{([\s\S]*?)\n\}/)?.[1] ?? '';

    expect(userModel).toMatch(/mfaSecretEncrypted\s+String\?/);
    expect(userModel).toMatch(/mfaEnabledAt\s+DateTime\?/);
    expect(userModel).toMatch(/mfaRecoveryCodeHashes\s+String\[\]\s+@default\(\[\]\)/);
    expect(migration).toMatch(/ADD COLUMN "mfaSecretEncrypted" TEXT\s*,/);
    expect(migration).toMatch(/ADD COLUMN "mfaEnabledAt" TIMESTAMP\(3\)\s*,/);
    expect(migration).toMatch(/ADD COLUMN "mfaRecoveryCodeHashes" TEXT\[\] NOT NULL DEFAULT ARRAY\[\]::TEXT\[\]/);
    expect(challengeModel).toMatch(/userId\s+String/);
    expect(migration).toContain('CREATE TABLE "MfaLoginChallenge"');
    expect(migration).toContain('"MfaLoginChallenge_userId_fkey"');
    expect(migration.charCodeAt(0)).not.toBe(0xfeff);
  });
});
