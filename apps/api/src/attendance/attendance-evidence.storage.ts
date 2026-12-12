import { BadRequestException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { UploadedFile } from '../common/uploaded-file';
import { PrismaService } from '../prisma/prisma.service';
import { DocumentStorage } from '../documents/document-storage';

const MAX_BYTES = 5 * 1024 * 1024;
const ENCRYPTED_SIGNATURE = Buffer.from('HRMATT01');
function validImage(buffer: Buffer, mimeType: string): boolean {
  if (mimeType === 'image/jpeg') return buffer.length > 4 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff && buffer[buffer.length - 2] === 0xff && buffer[buffer.length - 1] === 0xd9;
  if (mimeType === 'image/png') return buffer.length >= 45 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && buffer.toString('ascii', 12, 16) === 'IHDR' && buffer.toString('ascii', buffer.length - 8, buffer.length - 4) === 'IEND';
  if (mimeType === 'image/webp') return buffer.length >= 16 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP' && buffer.readUInt32LE(4) + 8 === buffer.length;
  return false;
}

@Injectable()
export class AttendanceEvidenceStorage {
  constructor(private readonly prisma: PrismaService, private readonly documents?: DocumentStorage) {}

  private encryptionKey(): Buffer {
    const value = process.env.FILE_STORAGE_ENCRYPTION_KEY?.trim();
    if (!value || !/^[a-f0-9]{64}$/i.test(value)) {
      throw new Error('Encrypted attendance evidence storage is not configured');
    }
    return Buffer.from(value, 'hex');
  }

  async save(file?: UploadedFile, organizationId?: string, ownerId?: string): Promise<string> {
    if (!file?.buffer?.length) throw new BadRequestException('A camera image is required');
    if (file.size > MAX_BYTES) throw new BadRequestException('Attendance image must be 5 MB or smaller');
    if (!validImage(file.buffer, file.mimetype)) throw new BadRequestException('Upload a valid JPEG, PNG, or WebP image');
    if (this.documents) return (await this.documents.save(file, { organizationId, ownerId, category: 'attendance-evidence' })).storageKey;
    const extension = file.mimetype === 'image/jpeg' ? '.jpg' : file.mimetype === 'image/png' ? '.png' : '.webp';
    const name = `${randomUUID()}${extension}`;
    const key = this.encryptionKey();
    let payload = file.buffer;
    if (key) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const ciphertext = Buffer.concat([cipher.update(file.buffer), cipher.final()]);
      payload = Buffer.concat([ENCRYPTED_SIGNATURE, iv, cipher.getAuthTag(), ciphertext]);
    }
    await this.prisma.storedFile.create({ data: { storageKey: name, content: new Uint8Array(payload) } });
    return name;
  }

  async read(name: string): Promise<Buffer> {
    if (/^[0-9a-f-]{36}\.enc$/i.test(name) && this.documents) return this.documents.read(name);
    if (!/^[0-9a-f-]+\.(jpg|png|webp)$/i.test(name) || extname(name) !== `.${name.split('.').pop()}`) throw new NotFoundException();
    let payload: Buffer;
    try {
      const file = await this.prisma.storedFile.findUnique({ where: { storageKey: name }, select: { content: true } });
      if (!file?.content) throw new Error('Missing stored file');
      payload = Buffer.from(file.content);
    } catch {
      throw new NotFoundException('Attendance evidence not found');
    }
    // Preserve access to older local evidence while new writes are encrypted.
    if (!payload.subarray(0, ENCRYPTED_SIGNATURE.length).equals(ENCRYPTED_SIGNATURE)) return payload;
    try {
      if (payload.length < ENCRYPTED_SIGNATURE.length + 28) throw new Error('Invalid encrypted evidence');
      const ivStart = ENCRYPTED_SIGNATURE.length;
      const tagStart = ivStart + 12;
      const cipherStart = tagStart + 16;
      const key = this.encryptionKey();
      if (!key) throw new Error('Encrypted attendance evidence key is not configured');
      const decipher = createDecipheriv('aes-256-gcm', key, payload.subarray(ivStart, tagStart));
      decipher.setAuthTag(payload.subarray(tagStart, cipherStart));
      return Buffer.concat([decipher.update(payload.subarray(cipherStart)), decipher.final()]);
    } catch {
      throw new InternalServerErrorException('Private attendance evidence could not be read');
    }
  }

  async remove(name: string): Promise<void> {
    if (/^[0-9a-f-]{36}\.enc$/i.test(name) && this.documents) { await this.documents.remove(name); return; }
    try { await this.prisma.storedFile.deleteMany({ where: { storageKey: name } }); } catch { /* best-effort cleanup */ }
  }
}
