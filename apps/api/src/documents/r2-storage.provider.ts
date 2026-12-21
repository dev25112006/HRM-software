import { Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHash } from 'node:crypto';

type R2Config = { endpoint: string; bucket: string; accessKey: string; secretKey: string; region: string };

@Injectable()
export class R2StorageProvider {
  private client: S3Client | null = null;
  private clientConfiguration = '';

  private config(): R2Config {
    const accountId = process.env.R2_ACCOUNT_ID?.trim();
    const endpoint = process.env.R2_ENDPOINT?.trim() || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');
    const bucket = process.env.R2_BUCKET_NAME?.trim();
    const accessKey = process.env.R2_ACCESS_KEY_ID?.trim();
    const secretKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
    if (!accountId || !bucket || !accessKey || !secretKey || !endpoint) throw new InternalServerErrorException('Cloud file storage is not configured. Set STORAGE_PROVIDER and the required R2 settings on the API server.');
    try {
      const parsed = new URL(endpoint);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error();
    } catch { throw new InternalServerErrorException('The R2 endpoint must be a valid private HTTPS endpoint.'); }
    return { endpoint, bucket, accessKey, secretKey, region: process.env.STORAGE_REGION?.trim() || 'auto' };
  }

  private getClient(config: R2Config): S3Client {
    const signature = createHash('sha256').update(`${config.endpoint}\n${config.region}\n${config.accessKey}\n${config.secretKey}`).digest('hex');
    if (!this.client || this.clientConfiguration !== signature) {
      this.client?.destroy();
      this.client = new S3Client({
        region: config.region,
        endpoint: config.endpoint,
        forcePathStyle: true,
        credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
      });
      this.clientConfiguration = signature;
    }
    return this.client;
  }

  async upload(objectKey: string, data: Buffer, mimeType: string): Promise<void> {
    const config = this.config();
    try {
      await this.getClient(config).send(new PutObjectCommand({ Bucket: config.bucket, Key: objectKey, Body: data, ContentType: mimeType }));
    } catch {
      throw new InternalServerErrorException('Cloud file storage rejected the upload. Check the R2 bucket and access permissions.');
    }
  }

  async read(objectKey: string): Promise<Buffer> {
    const config = this.config();
    try {
      const response = await this.getClient(config).send(new GetObjectCommand({ Bucket: config.bucket, Key: objectKey }));
      if (!response.Body) throw new Error('Missing object body');
      return Buffer.from(await response.Body.transformToByteArray());
    } catch (error) {
      if (error && typeof error === 'object' && ('$metadata' in error) && (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) throw new NotFoundException('Stored file not found');
      throw new InternalServerErrorException('The private cloud file could not be read.');
    }
  }

  async exists(objectKey: string): Promise<boolean> {
    const config = this.config();
    try {
      await this.getClient(config).send(new HeadObjectCommand({ Bucket: config.bucket, Key: objectKey }));
      return true;
    } catch (error) {
      if (error && typeof error === 'object' && ('$metadata' in error) && (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return false;
      throw new InternalServerErrorException('Cloud file storage could not verify the uploaded file.');
    }
  }

  async remove(objectKey: string): Promise<void> {
    const config = this.config();
    try { await this.getClient(config).send(new DeleteObjectCommand({ Bucket: config.bucket, Key: objectKey })); }
    catch { throw new InternalServerErrorException('Cloud file storage could not remove the file.'); }
  }

  async getSignedDownloadUrl(objectKey: string, expiresInSeconds = 300): Promise<string> {
    const config = this.config();
    const expiresIn = Math.max(1, Math.min(3600, Math.floor(expiresInSeconds)));
    try { return await getSignedUrl(this.getClient(config), new GetObjectCommand({ Bucket: config.bucket, Key: objectKey }), { expiresIn }); }
    catch { throw new InternalServerErrorException('A private download link could not be created.'); }
  }

  async getSignedUploadUrl(objectKey: string, mimeType: string, expiresInSeconds = 300): Promise<string> {
    const config = this.config();
    const expiresIn = Math.max(1, Math.min(900, Math.floor(expiresInSeconds)));
    try { return await getSignedUrl(this.getClient(config), new PutObjectCommand({ Bucket: config.bucket, Key: objectKey, ContentType: mimeType }), { expiresIn }); }
    catch { throw new InternalServerErrorException('A private upload link could not be created.'); }
  }
}
