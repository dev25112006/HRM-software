import { BadRequestException, Injectable, InternalServerErrorException, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { UploadedFile } from '../common/uploaded-file';
import { PrismaService } from '../prisma/prisma.service';
import { R2StorageProvider } from './r2-storage.provider';
import { CloudinaryStorageProvider, CloudinaryResourceType } from './cloudinary-storage.provider';
import { fileUploadLimitBytes } from './file-upload-limits';

const SIGNATURE = Buffer.from('HRMDOC01');
const MIME_EXTENSIONS: Record<string, string> = {
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
};

export type StoredDocument = { storageKey: string; originalFilename: string; mimeType: string; fileSize: number };
export type FileMetadataInput = { organizationId?: string | null; ownerId?: string | null; category?: string };
type StoredFileRow = { content: Uint8Array | null; hasContent?: boolean; provider: string; objectKey: string | null; assetId?: string | null; resourceType?: string | null; deliveryType?: string | null; format?: string | null; organizationId?: string | null; ownerId?: string | null; category?: string | null; originalName?: string | null; mimeType?: string | null; fileSize?: number | null; cloudinaryMigrationStatus?: string; migrationSourceProvider?: string | null; migrationSourceObjectKey?: string | null; createdAt?: Date };

@Injectable()
export class DocumentStorage {
  constructor(private readonly prisma: PrismaService, @Optional() private readonly r2?: R2StorageProvider, @Optional() private readonly cloudinary?: CloudinaryStorageProvider) {}

  private encryptionKey(): Buffer {
    const value = process.env.FILE_STORAGE_ENCRYPTION_KEY?.trim();
    if (!value || !/^[a-f0-9]{64}$/i.test(value)) {
      throw new ServiceUnavailableException('Secure file storage is not configured. Contact your administrator.');
    }
    return Buffer.from(value, 'hex');
  }

  private maxBytes(category = 'documents'): number { return fileUploadLimitBytes(category); }

  maxFileSizeBytes(category = 'documents'): number { return this.maxBytes(category); }

  private async findStoredFile(storageKey: string, includeContent = true): Promise<StoredFileRow | null> {
    const rows = includeContent
      ? await this.prisma.$queryRaw<StoredFileRow[]>`SELECT "content", "provider", "objectKey", "assetId", "resourceType", "deliveryType", "format", "organizationId", "ownerId", "category", "originalName", "mimeType", "fileSize", "cloudinaryMigrationStatus", "migrationSourceProvider", "migrationSourceObjectKey", "createdAt" FROM "StoredFile" WHERE "storageKey" = ${storageKey}`
      : await this.prisma.$queryRaw<StoredFileRow[]>`SELECT NULL::bytea AS "content", ("content" IS NOT NULL) AS "hasContent", "provider", "objectKey", "assetId", "resourceType", "deliveryType", "format", "organizationId", "ownerId", "category", "originalName", "mimeType", "fileSize", "cloudinaryMigrationStatus", "migrationSourceProvider", "migrationSourceObjectKey", "createdAt" FROM "StoredFile" WHERE "storageKey" = ${storageKey}`;
    return rows[0] ?? null;
  }

  private async insertStoredFile(storageKey: string, values: Omit<StoredFileRow, 'createdAt'>): Promise<void> {
    const affected = await this.prisma.$executeRaw`INSERT INTO "StoredFile" ("storageKey", "content", "provider", "objectKey", "assetId", "resourceType", "deliveryType", "format", "organizationId", "ownerId", "category", "originalName", "mimeType", "fileSize", "cloudinaryMigrationStatus") VALUES (${storageKey}, ${values.content}, ${values.provider}, ${values.objectKey}, ${values.assetId ?? null}, ${values.resourceType ?? null}, ${values.deliveryType ?? null}, ${values.format ?? null}, ${values.organizationId ?? null}, ${values.ownerId ?? null}, ${values.category ?? null}, ${values.originalName ?? null}, ${values.mimeType ?? null}, ${values.fileSize ?? null}, ${values.cloudinaryMigrationStatus ?? 'NOT_STARTED'})`;
    if (affected !== 1) throw new InternalServerErrorException('Stored file metadata could not be saved.');
  }

  private validateContent(buffer: Buffer, mimeType: string): void {
    const valid = mimeType === 'application/pdf'
      ? buffer.length >= 12 && buffer.subarray(0, 5).toString('ascii') === '%PDF-' && buffer.includes(Buffer.from('%%EOF'))
      : mimeType === 'application/msword'
        ? buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))
        : mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          ? buffer.length >= 4 && buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
          : mimeType === 'video/mp4'
            ? buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp'
            : mimeType === 'image/jpeg'
              ? buffer.length > 4 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff && buffer[buffer.length - 2] === 0xff && buffer[buffer.length - 1] === 0xd9
              : mimeType === 'image/png'
                ? buffer.length >= 45 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && buffer.toString('ascii', 12, 16) === 'IHDR' && buffer.toString('ascii', buffer.length - 8, buffer.length - 4) === 'IEND'
                : mimeType === 'image/webp'
                  ? buffer.length >= 16 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP' && buffer.readUInt32LE(4) + 8 === buffer.length
                  : false;
    if (!valid) throw new BadRequestException('File content does not match its supported PDF, Word, image, or MP4 format');
  }

  async save(file?: UploadedFile, metadata: FileMetadataInput = {}): Promise<StoredDocument> {
    if (!file?.buffer?.length) throw new BadRequestException('Select a document to upload');
    const extension = MIME_EXTENSIONS[file.mimetype];
    if (!extension) throw new BadRequestException('Supported files are PDF, DOC, DOCX, JPG, JPEG, PNG, WebP, and MP4');
    const suppliedExtension = /\.([a-z0-9]+)$/i.exec(file.originalname.replace(/\\/g, '/'))?.[1]?.toLowerCase();
    const matchingExtensions: Record<string, string[]> = { 'application/pdf': ['pdf'], 'application/msword': ['doc'], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'], 'image/jpeg': ['jpg', 'jpeg'], 'image/png': ['png'], 'image/webp': ['webp'], 'video/mp4': ['mp4'] };
    if (!suppliedExtension || !matchingExtensions[file.mimetype]?.includes(suppliedExtension)) throw new BadRequestException('File extension does not match the supported file content type');
    const category = (metadata.category ?? 'documents').toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 50) || 'documents';
    const maxBytes = this.maxBytes(category);
    if (file.buffer.length > maxBytes) throw new BadRequestException(`File exceeds the ${Math.floor(maxBytes / 1024 / 1024)} MB size limit for this category`);
    this.validateContent(file.buffer, file.mimetype);

    const storageKey = `${randomUUID()}.enc`;
    const provider = process.env.STORAGE_PROVIDER ?? 'postgres';
    const organizationId = metadata.organizationId && /^[0-9a-f-]{36}$/i.test(metadata.organizationId) ? metadata.organizationId : null;
    const ownerId = metadata.ownerId && /^[0-9a-f-]{36}$/i.test(metadata.ownerId) ? metadata.ownerId : null;
    let objectKey: string | null = null;
    if (provider === 'cloudinary') {
      if (!this.cloudinary) throw new InternalServerErrorException('Cloudinary storage provider is unavailable.');
      const resourceType = resourceTypeForMime(file.mimetype);
      const publicId = cloudinaryPublicId(storageKey, organizationId, ownerId, category, extension, resourceType);
      const uploaded = await this.cloudinary.upload({ publicId, resourceType, data: file.buffer, organizationId, category, storageKey });
      try {
        await this.insertStoredFile(storageKey, { content: null, provider: 'cloudinary', objectKey: uploaded.publicId, assetId: uploaded.assetId, resourceType: uploaded.resourceType, deliveryType: uploaded.deliveryType, format: uploaded.format, organizationId, ownerId, category, originalName: safeFilename(file.originalname, extension), mimeType: file.mimetype, fileSize: file.buffer.length, cloudinaryMigrationStatus: 'NOT_REQUIRED' });
      } catch (error) {
        await this.cloudinary.remove(uploaded.publicId, uploaded.resourceType).catch(() => undefined);
        throw error;
      }
    } else if (provider === 'r2') {
      if (!this.r2) throw new InternalServerErrorException('Cloud file storage is unavailable. Configure the R2 storage provider on the API server.');
      const tenantPrefix = organizationId ? `organizations/${organizationId}` : ownerId ? `users/${ownerId}` : 'platform';
      objectKey = `${tenantPrefix}/${category}/${randomUUID()}`;
      await this.r2.upload(objectKey, file.buffer, file.mimetype);
      try {
        await this.insertStoredFile(storageKey, { content: null, provider: 'r2', objectKey, organizationId, ownerId, category, originalName: safeFilename(file.originalname, extension), mimeType: file.mimetype, fileSize: file.buffer.length, cloudinaryMigrationStatus: 'NOT_STARTED' });
      } catch (error) {
        await this.r2.remove(objectKey).catch(() => undefined);
        throw error;
      }
    } else if (provider === 'postgres') {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
      const ciphertext = Buffer.concat([cipher.update(file.buffer), cipher.final()]);
      const payload = Buffer.concat([SIGNATURE, iv, cipher.getAuthTag(), ciphertext]);
      await this.insertStoredFile(storageKey, { content: new Uint8Array(payload), provider: 'postgres', objectKey: null, organizationId, ownerId, category, originalName: safeFilename(file.originalname, extension), mimeType: file.mimetype, fileSize: file.buffer.length, cloudinaryMigrationStatus: 'NOT_STARTED' });
    } else {
      throw new InternalServerErrorException('STORAGE_PROVIDER must be postgres, r2, or cloudinary.');
    }

    const safeName = safeFilename(file.originalname, extension);
    return { storageKey, originalFilename: safeName, mimeType: file.mimetype, fileSize: file.buffer.length };
  }

  async read(storageKey: string): Promise<Buffer> {
    if (!/^[0-9a-f-]{36}\.enc$/i.test(storageKey)) throw new BadRequestException('Document not found');
    const file = await this.findStoredFile(storageKey);
    if (!file) throw new NotFoundException('Stored document not found');
    if (file.provider === 'r2') {
      if (!this.r2 || !file.objectKey) throw new InternalServerErrorException('Cloud file storage is not available for this document.');
      return this.r2.read(file.objectKey);
    }
    if (file.provider === 'cloudinary') {
      if (!this.cloudinary || !file.objectKey) throw new InternalServerErrorException('Cloudinary storage is not available for this document.');
      const resourceType = cloudinaryResourceType(file.resourceType);
      return this.cloudinary.read(file.objectKey, resourceType, file.format || extensionForMime(file.mimeType));
    }
    if (file.provider !== 'postgres' || !file.content) throw new InternalServerErrorException('The private document could not be read.');
    try {
      const payload = Buffer.from(file.content);
      if (payload.length < SIGNATURE.length + 28 || !payload.subarray(0, SIGNATURE.length).equals(SIGNATURE)) throw new Error('Invalid encrypted document');
      const ivStart = SIGNATURE.length;
      const tagStart = ivStart + 12;
      const cipherStart = tagStart + 16;
      const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey(), payload.subarray(ivStart, tagStart));
      decipher.setAuthTag(payload.subarray(tagStart, cipherStart));
      return Buffer.concat([decipher.update(payload.subarray(cipherStart)), decipher.final()]);
    } catch {
      throw new InternalServerErrorException('The private document could not be read');
    }
  }

  async remove(storageKey: string): Promise<void> {
    if (!/^[0-9a-f-]{36}\.enc$/i.test(storageKey)) return;
    const file = await this.findStoredFile(storageKey, false);
    if (!file) return;
    if (file.provider === 'r2' && file.objectKey) {
      if (!this.r2) throw new ServiceUnavailableException('R2 storage is unavailable for cleanup.');
      await this.r2.remove(file.objectKey);
    }
    if (file.provider === 'cloudinary' && file.objectKey) {
      if (!this.cloudinary) throw new ServiceUnavailableException('Cloudinary storage is unavailable for cleanup.');
      await this.cloudinary.remove(file.objectKey, cloudinaryResourceType(file.resourceType));
    }
    if (file.provider === 'cloudinary' && file.migrationSourceProvider === 'r2' && file.migrationSourceObjectKey) {
      if (!this.r2) throw new ServiceUnavailableException('R2 storage is unavailable for cleanup.');
      await this.r2.remove(file.migrationSourceObjectKey);
    }
    await this.prisma.$executeRaw`DELETE FROM "StoredFile" WHERE "storageKey" = ${storageKey}`;
  }

  async fileExists(storageKey: string): Promise<boolean> {
    if (!/^[0-9a-f-]{36}\.enc$/i.test(storageKey)) return false;
    const file = await this.findStoredFile(storageKey, false);
    if (!file) return false;
    if (file.provider === 'r2') return Boolean(file.objectKey && this.r2 && await this.r2.exists(file.objectKey));
    if (file.provider === 'cloudinary') return Boolean(file.objectKey && this.cloudinary && await this.cloudinary.exists(file.objectKey, cloudinaryResourceType(file.resourceType)));
    return file.hasContent ?? Boolean(file.content?.length);
  }

  async getFileMetadata(storageKey: string) {
    if (!/^[0-9a-f-]{36}\.enc$/i.test(storageKey)) return null;
    const file = await this.findStoredFile(storageKey, false);
    if (!file) return null;
    return { storageKey, provider: file.provider, assetId: file.assetId ?? null, resourceType: file.resourceType ?? null, deliveryType: file.deliveryType ?? null, format: file.format ?? null, cloudinaryMigrationStatus: file.cloudinaryMigrationStatus ?? 'NOT_STARTED', organizationId: file.organizationId ?? null, ownerId: file.ownerId ?? null, category: file.category ?? null, originalFilename: file.originalName ?? null, mimeType: file.mimeType ?? null, fileSize: file.fileSize ?? null, createdAt: file.createdAt ?? null };
  }

  async getSignedDownloadUrl(storageKey: string, expiresInSeconds = 300): Promise<string> {
    if (!/^[0-9a-f-]{36}\.enc$/i.test(storageKey)) throw new NotFoundException('Stored document not found');
    const file = await this.findStoredFile(storageKey, false);
    if (!file) throw new NotFoundException('Stored document not found');
    if (file.provider === 'r2' && file.objectKey && this.r2) return this.r2.getSignedDownloadUrl(file.objectKey, expiresInSeconds);
    if (file.provider === 'cloudinary' && file.objectKey && this.cloudinary) return this.cloudinary.signedDownloadUrl(file.objectKey, cloudinaryResourceType(file.resourceType), file.format || extensionForMime(file.mimeType), expiresInSeconds);
    throw new BadRequestException('This file uses the authenticated application download route.');
  }

  async migrateToCloudinary(storageKey: string): Promise<'migrated' | 'already-migrated'> {
    if (!this.cloudinary) throw new ServiceUnavailableException('Cloudinary migration requires the Cloudinary storage provider.');
    const existing = await this.findStoredFile(storageKey);
    if (!existing) throw new NotFoundException('Stored file not found');
    if (existing.provider === 'cloudinary') {
      if (!existing.objectKey || !existing.resourceType || !existing.fileSize || !await this.cloudinary.verify(existing.objectKey, cloudinaryResourceType(existing.resourceType), existing.fileSize)) {
        throw new ServiceUnavailableException('Existing Cloudinary asset verification failed.');
      }
      return 'already-migrated';
    }
    const data = await this.read(storageKey);
    const resourceType = resourceTypeForMime(existing.mimeType ?? '');
    const extension = extensionForMime(existing.mimeType);
    const publicId = cloudinaryPublicId(storageKey, existing.organizationId ?? null, existing.ownerId ?? null, existing.category ?? 'documents', extension, resourceType);
    const uploaded = await this.cloudinary.upload({ publicId, resourceType, data, organizationId: existing.organizationId ?? null, category: existing.category ?? 'documents', storageKey });
    if (!await this.cloudinary.verifyContent(uploaded.publicId, uploaded.resourceType, uploaded.format, data)) {
      await this.cloudinary.remove(uploaded.publicId, uploaded.resourceType).catch(() => undefined);
      throw new ServiceUnavailableException('Cloudinary did not verify the migrated asset.');
    }
    const updated = await this.prisma.$executeRaw`UPDATE "StoredFile" SET "migrationSourceProvider" = "provider", "migrationSourceObjectKey" = "objectKey", "provider" = 'cloudinary', "objectKey" = ${uploaded.publicId}, "assetId" = ${uploaded.assetId}, "resourceType" = ${uploaded.resourceType}, "deliveryType" = ${uploaded.deliveryType}, "format" = ${uploaded.format}, "cloudinaryMigrationStatus" = 'MIGRATED', "cloudinaryMigratedAt" = CURRENT_TIMESTAMP, "cloudinaryMigrationError" = NULL WHERE "storageKey" = ${storageKey} AND "provider" <> 'cloudinary'`;
    if (updated !== 1) throw new InternalServerErrorException('Cloudinary asset was verified but the stored-file reference was not updated.');
    return 'migrated';
  }

  async markCloudinaryMigrationFailure(storageKey: string): Promise<void> {
    await this.prisma.$executeRaw`UPDATE "StoredFile" SET "cloudinaryMigrationStatus" = 'FAILED', "cloudinaryMigrationError" = 'UPLOAD_OR_VERIFICATION_FAILED' WHERE "storageKey" = ${storageKey} AND "provider" <> 'cloudinary'`;
  }

  uploadFile(file: UploadedFile | undefined, metadata?: FileMetadataInput): Promise<StoredDocument> { return this.save(file, metadata); }
}

function resourceTypeForMime(mimeType: string): CloudinaryResourceType {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  return 'raw';
}

function cloudinaryResourceType(value?: string | null): CloudinaryResourceType {
  if (value === 'image' || value === 'video' || value === 'raw') return value;
  throw new InternalServerErrorException('The stored cloud file has invalid resource metadata.');
}

function extensionForMime(mimeType?: string | null): string {
  const extension = mimeType ? MIME_EXTENSIONS[mimeType] : undefined;
  if (!extension) throw new BadRequestException('The stored file has an unsupported media type.');
  return extension;
}

function cloudinaryPublicId(storageKey: string, organizationId: string | null, ownerId: string | null, category: string, extension: string, resourceType: CloudinaryResourceType): string {
  const tenantFolder = organizationId && /^[a-z0-9-]{1,80}$/i.test(organizationId) ? `organizations/${organizationId}`
    : ownerId && /^[a-z0-9-]{1,80}$/i.test(ownerId) ? `users/${ownerId}` : 'platform';
  const safeCategory = category.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 50) || 'documents';
  const stableId = storageKey.replace(/\.enc$/i, '').toLowerCase();
  return `people-pilot-hrm/${tenantFolder}/${safeCategory}/${stableId}${resourceType === 'raw' ? extension : ''}`;
}

function safeFilename(originalname: string, extension: string): string {
  const suppliedName = basename(originalname.replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (suppliedName || `employee-document${extension}`).slice(0, 180);
}
