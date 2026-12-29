import { Injectable, InternalServerErrorException, Logger, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { createHash, timingSafeEqual } from 'node:crypto';

export type CloudinaryResourceType = 'image' | 'video' | 'raw';
export type CloudinaryUpload = {
  assetId: string;
  publicId: string;
  resourceType: CloudinaryResourceType;
  deliveryType: 'authenticated';
  format: string;
  bytes: number;
};

type CloudinarySettings = { cloudName: string; apiKey: string; apiSecret: string; secure: boolean };

@Injectable()
export class CloudinaryStorageProvider implements OnModuleInit {
  private readonly logger = new Logger(CloudinaryStorageProvider.name);
  private configuredSettings = '';

  onModuleInit() {
    if ((process.env.STORAGE_PROVIDER ?? 'postgres') === 'cloudinary') {
      // Cloudinary remains optional in local development. Validate when the
      // provider is selected and credentials are present; production env
      // validation requires the full set before Nest starts.
      this.configureIfAvailable();
    }
  }

  isConfigured(): boolean {
    return Boolean(process.env.CLOUDINARY_CLOUD_NAME?.trim()
      && process.env.CLOUDINARY_API_KEY?.trim()
      && process.env.CLOUDINARY_API_SECRET?.trim());
  }

  private settings(): CloudinarySettings {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
    const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
    if (!cloudName || !apiKey || !apiSecret) {
      throw new ServiceUnavailableException('Cloudinary storage is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET on the API server.');
    }
    return { cloudName, apiKey, apiSecret, secure: process.env.CLOUDINARY_SECURE !== 'false' };
  }

  private configureIfAvailable(): boolean {
    if (!this.isConfigured()) return false;
    const settings = this.settings();
    const signature = `${settings.cloudName}:${settings.apiKey}:${settings.apiSecret}:${settings.secure}`;
    if (signature !== this.configuredSettings) {
      cloudinary.config({ cloud_name: settings.cloudName, api_key: settings.apiKey, api_secret: settings.apiSecret, secure: settings.secure });
      this.configuredSettings = signature;
    }
    return true;
  }

  private ensureConfigured(): void {
    if (!this.configureIfAvailable()) this.settings();
  }

  async upload(input: {
    publicId: string;
    resourceType: CloudinaryResourceType;
    data: Buffer;
    organizationId: string | null;
    category: string;
    storageKey: string;
  }): Promise<CloudinaryUpload> {
    this.ensureConfigured();
    try {
      const result = await new Promise<UploadApiResponse>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream({
          public_id: input.publicId,
          resource_type: input.resourceType,
          type: 'authenticated',
          overwrite: true,
          unique_filename: false,
          use_filename: false,
          invalidate: true,
          context: `organization_id=${input.organizationId ?? 'platform'}|module=${input.category}|storage_key=${input.storageKey}`,
        }, (error, response) => error || !response ? reject(error ?? new Error('Cloudinary returned an empty upload response')) : resolve(response));
        stream.on('error', reject);
        stream.end(input.data);
      });
      if (!result.asset_id || !result.public_id || result.type !== 'authenticated' || result.resource_type !== input.resourceType) {
        throw new Error('Cloudinary returned unexpected asset metadata');
      }
      return { assetId: result.asset_id, publicId: result.public_id, resourceType: result.resource_type, deliveryType: 'authenticated', format: result.format, bytes: result.bytes };
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'cloudinary.upload.failed', resourceType: input.resourceType, ...cloudinaryErrorDetails(error) }));
      throw new ServiceUnavailableException('Cloudinary could not store the uploaded file. Check the configured Cloudinary account and storage permissions.');
    }
  }

  async read(publicId: string, resourceType: CloudinaryResourceType, format: string): Promise<Buffer> {
    this.ensureConfigured();
    try {
      const url = cloudinary.utils.private_download_url(publicId, format, {
        resource_type: resourceType,
        type: 'authenticated',
        expires_at: Math.floor(Date.now() / 1000) + 60,
      });
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error('Cloudinary download failed');
      const bytes = Buffer.from(await response.arrayBuffer());
      if (!bytes.length) throw new Error('Cloudinary returned an empty file');
      return bytes;
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'cloudinary.read.failed', resourceType, ...cloudinaryErrorDetails(error) }));
      throw new InternalServerErrorException('The private cloud file could not be read.');
    }
  }

  signedDownloadUrl(publicId: string, resourceType: CloudinaryResourceType, format: string, expiresInSeconds = 300): string {
    this.ensureConfigured();
    return cloudinary.utils.private_download_url(publicId, format, {
      resource_type: resourceType,
      type: 'authenticated',
      expires_at: Math.floor(Date.now() / 1000) + Math.max(30, Math.min(900, Math.floor(expiresInSeconds))),
      attachment: true,
    });
  }

  async exists(publicId: string, resourceType: CloudinaryResourceType): Promise<boolean> {
    this.ensureConfigured();
    try {
      await cloudinary.api.resource(publicId, { resource_type: resourceType, type: 'authenticated' });
      return true;
    } catch (error) {
      if (cloudinaryErrorDetails(error).httpStatus === 404) return false;
      this.logger.warn(JSON.stringify({ event: 'cloudinary.exists.failed', resourceType, ...cloudinaryErrorDetails(error) }));
      throw new ServiceUnavailableException('Cloudinary could not verify the stored file.');
    }
  }

  async remove(publicId: string, resourceType: CloudinaryResourceType): Promise<void> {
    this.ensureConfigured();
    try {
      const result = await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, type: 'authenticated', invalidate: true });
      if (result.result !== 'ok' && result.result !== 'not found') throw new Error('Cloudinary delete was not confirmed');
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'cloudinary.delete.failed', resourceType, ...cloudinaryErrorDetails(error) }));
      throw new InternalServerErrorException('Cloudinary could not remove the stored file.');
    }
  }

  async verify(publicId: string, resourceType: CloudinaryResourceType, expectedBytes: number): Promise<boolean> {
    this.ensureConfigured();
    try {
      const resource = await cloudinary.api.resource(publicId, { resource_type: resourceType, type: 'authenticated' });
      return resource.type === 'authenticated' && resource.resource_type === resourceType && resource.bytes === expectedBytes;
    } catch {
      return false;
    }
  }

  async verifyContent(publicId: string, resourceType: CloudinaryResourceType, format: string, expected: Buffer): Promise<boolean> {
    if (!expected.length) return false;
    try {
      const downloaded = await this.read(publicId, resourceType, format);
      if (downloaded.length !== expected.length) return false;
      return timingSafeEqual(createHash('sha256').update(downloaded).digest(), createHash('sha256').update(expected).digest());
    } catch {
      return false;
    }
  }

  async healthCheck(timeoutMs: number): Promise<boolean> {
    if (!this.isConfigured()) return false;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return false;
    try {
      this.ensureConfigured();
      await cloudinary.api.ping({ timeout: timeoutMs });
      return true;
    }
    catch { return false; }
  }
}

function cloudinaryErrorDetails(error: unknown): { errorType: string; httpStatus?: number; errorCode?: string } {
  if (!error || typeof error !== 'object') return { errorType: typeof error };
  const outer = error as { name?: unknown; code?: unknown; http_code?: unknown; statusCode?: unknown; error?: unknown };
  const inner = outer.error && typeof outer.error === 'object'
    ? outer.error as { name?: unknown; code?: unknown; http_code?: unknown; statusCode?: unknown }
    : undefined;
  const status = [inner?.http_code, inner?.statusCode, outer.http_code, outer.statusCode].find((value) => typeof value === 'number');
  const code = [inner?.code, outer.code].find((value) => typeof value === 'string');
  const name = [outer.name, inner?.name].find((value) => typeof value === 'string');
  return {
    errorType: typeof name === 'string' ? name : 'CloudinaryError',
    ...(typeof status === 'number' ? { httpStatus: status } : {}),
    ...(typeof code === 'string' ? { errorCode: code } : {}),
  };
}
