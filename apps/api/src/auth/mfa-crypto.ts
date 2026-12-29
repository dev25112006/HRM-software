import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { sha256 } from './crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const encodeBase32 = (bytes: Buffer): string => {
  let bits = 0; let value = 0; let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { output += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) output += ALPHABET[(value << (5 - bits)) & 31];
  return output;
};
const decodeBase32 = (value: string): Buffer => {
  let bits = 0; let current = 0; const output: number[] = [];
  for (const char of value.replace(/=+$/g, '').toUpperCase()) {
    const digit = ALPHABET.indexOf(char);
    if (digit < 0) throw new Error('Invalid TOTP secret');
    current = (current << 5) | digit; bits += 5;
    if (bits >= 8) { output.push((current >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(output);
};

export function createTotpSecret(): string { return encodeBase32(randomBytes(20)); }

export function createOtpAuthUri(secret: string, email: string): string {
  const label = encodeURIComponent(`PeoplePilot:${email}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=PeoplePilot&algorithm=SHA1&digits=6&period=30`;
}

export function totpAt(secret: string, timestamp = Date.now()): string {
  const counter = Math.floor(timestamp / 30_000);
  const buffer = Buffer.alloc(8); buffer.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', decodeBase32(secret)).update(buffer).digest();
  const offset = digest[digest.length - 1]! & 15;
  const value = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return value.toString().padStart(6, '0');
}

export function verifyTotp(secret: string, code: string, now = Date.now()): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  const submitted = Buffer.from(code);
  for (const drift of [-1, 0, 1]) {
    const expected = Buffer.from(totpAt(secret, now + drift * 30_000));
    if (timingSafeEqual(submitted, expected)) return true;
  }
  return false;
}

export function recoveryCode(): string {
  const raw = randomBytes(10).toString('hex').toUpperCase();
  return `${raw.slice(0, 5)}-${raw.slice(5, 10)}-${raw.slice(10, 15)}-${raw.slice(15)}`;
}
export const recoveryCodeHash = (code: string): string => sha256(code.replace(/-/g, '').toUpperCase());

function encryptionKey(): Buffer {
  const raw = process.env.FILE_STORAGE_ENCRYPTION_KEY;
  if (!raw || !/^[a-fA-F0-9]{64}$/.test(raw)) throw new ServiceUnavailableException('MFA secret encryption is not configured');
  return createHmac('sha256', Buffer.from(raw, 'hex')).update('peoplepilot-auth-mfa-secret:v1').digest();
}

export function encryptTotpSecret(secret: string): string {
  const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return `v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${ciphertext.toString('base64')}`;
}

export function decryptTotpSecret(value: string): string {
  try {
    const [version, iv, tag, ciphertext] = value.split(':');
    if (version !== 'v1' || !iv || !tag || !ciphertext) throw new Error('Invalid envelope');
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    throw new ServiceUnavailableException('MFA secret could not be decrypted');
  }
}
