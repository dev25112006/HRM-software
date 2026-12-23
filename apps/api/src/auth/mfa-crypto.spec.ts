import { createOtpAuthUri, createTotpSecret, decryptTotpSecret, encryptTotpSecret, recoveryCode, recoveryCodeHash, totpAt, verifyTotp } from './mfa-crypto';

describe('MFA cryptography', () => {
  const oldKey = process.env.FILE_STORAGE_ENCRYPTION_KEY;
  beforeAll(() => { process.env.FILE_STORAGE_ENCRYPTION_KEY = 'a'.repeat(64); });
  afterAll(() => { if (oldKey === undefined) delete process.env.FILE_STORAGE_ENCRYPTION_KEY; else process.env.FILE_STORAGE_ENCRYPTION_KEY = oldKey; });

  it('creates a standards compatible TOTP secret and URI', () => {
    const secret = createTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(createOtpAuthUri(secret, 'user@example.test')).toContain('issuer=PeoplePilot');
    const code = totpAt(secret, 1_700_000_000_000);
    expect(verifyTotp(secret, code, 1_700_000_000_000)).toBe(true);
    expect(verifyTotp(secret, '000000', 1_700_000_000_000)).toBe(code === '000000');
  });

  it('encrypts TOTP secrets and creates high entropy one use recovery hashes', () => {
    const secret = createTotpSecret();
    const encrypted = encryptTotpSecret(secret);
    expect(encrypted).not.toContain(secret);
    expect(decryptTotpSecret(encrypted)).toBe(secret);
    const code = recoveryCode();
    expect(code).toMatch(/^[A-F0-9]{5}(?:-[A-F0-9]{5}){3}$/);
    expect(recoveryCodeHash(code)).toBe(recoveryCodeHash(code.toLowerCase()));
    expect(recoveryCodeHash(code)).not.toContain(code.replace(/-/g, ''));
  });
});
