import { PassThrough } from 'node:stream';
import { v2 as cloudinary } from 'cloudinary';
import { CloudinaryStorageProvider } from './cloudinary-storage.provider';

jest.mock('cloudinary', () => ({ v2: {
  config: jest.fn(),
  uploader: { upload_stream: jest.fn(), destroy: jest.fn() },
  api: { resource: jest.fn(), ping: jest.fn() },
  utils: { private_download_url: jest.fn() },
} }));

describe('CloudinaryStorageProvider', () => {
  const names = ['STORAGE_PROVIDER', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET', 'CLOUDINARY_SECURE'] as const;
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  let provider: CloudinaryStorageProvider;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.STORAGE_PROVIDER = 'cloudinary';
    process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
    process.env.CLOUDINARY_API_KEY = 'test-key';
    process.env.CLOUDINARY_API_SECRET = 'test-secret';
    process.env.CLOUDINARY_SECURE = 'true';
    provider = new CloudinaryStorageProvider();
  });

  afterAll(() => {
    for (const name of names) {
      const value = previous[name];
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });

  it('uploads authenticated assets using server-generated parameters and returns stable metadata', async () => {
    const response = { asset_id: 'asset-id', public_id: 'orgs/org-a/private/file.pdf', type: 'authenticated', resource_type: 'raw', format: 'pdf', bytes: 20 };
    (cloudinary.uploader.upload_stream as jest.Mock).mockImplementation((_options, callback) => {
      callback(null, response);
      return new PassThrough();
    });
    await expect(provider.upload({ publicId: response.public_id, resourceType: 'raw', data: Buffer.from('private'), organizationId: 'org-a', category: 'documents', storageKey: 'file-key' }))
      .resolves.toEqual({ assetId: 'asset-id', publicId: response.public_id, resourceType: 'raw', deliveryType: 'authenticated', format: 'pdf', bytes: 20 });
    expect(cloudinary.uploader.upload_stream).toHaveBeenCalledWith(expect.objectContaining({ type: 'authenticated', resource_type: 'raw', overwrite: true }), expect.any(Function));
  });

  it('generates a short-lived signed private download URL for the authenticated resource', () => {
    (cloudinary.utils.private_download_url as jest.Mock).mockReturnValue('https://private.example/download');
    expect(provider.signedDownloadUrl('org-a/file.pdf', 'raw', 'pdf', 120)).toBe('https://private.example/download');
    expect(cloudinary.utils.private_download_url).toHaveBeenCalledWith('org-a/file.pdf', 'pdf', expect.objectContaining({ type: 'authenticated', resource_type: 'raw', expires_at: expect.any(Number), attachment: true }));
    const options = (cloudinary.utils.private_download_url as jest.Mock).mock.calls[0]?.[2] as { expires_at: number };
    expect(options.expires_at).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(options.expires_at).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 121);
  });

  it('allows API development startup without optional Cloudinary credentials and fails only when storage is used', () => {
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_API_KEY;
    delete process.env.CLOUDINARY_API_SECRET;
    expect(() => provider.onModuleInit()).not.toThrow();
    expect(provider.isConfigured()).toBe(false);
    expect(() => provider.signedDownloadUrl('id', 'image', 'png')).toThrow('Cloudinary storage is not configured');
  });

  it('reports a sanitized health result without credentials', async () => {
    (cloudinary.api.ping as jest.Mock).mockResolvedValue({ status: 'ok' });
    await expect(provider.healthCheck(1500)).resolves.toBe(true);
    expect(cloudinary.api.ping).toHaveBeenCalledWith({ timeout: 1500 });
    expect(cloudinary.config).toHaveBeenCalledWith(expect.objectContaining({ cloud_name: 'test-cloud', api_key: 'test-key', api_secret: 'test-secret', secure: true }));
  });

  it('reports unhealthy when the SDK ping times out', async () => {
    (cloudinary.api.ping as jest.Mock).mockRejectedValue(new Error('request timed out'));
    await expect(provider.healthCheck(250)).resolves.toBe(false);
    expect(cloudinary.api.ping).toHaveBeenCalledWith({ timeout: 250 });
  });

  it('reports unhealthy when Cloudinary configuration is unavailable', async () => {
    delete process.env.CLOUDINARY_CLOUD_NAME;
    await expect(provider.healthCheck(250)).resolves.toBe(false);
    expect(cloudinary.api.ping).not.toHaveBeenCalled();
  });

  it('treats the SDK wrapped 404 response as an absent asset', async () => {
    (cloudinary.api.resource as jest.Mock).mockRejectedValue({ error: { http_code: 404, message: 'Resource not found' } });
    await expect(provider.exists('missing/private-file', 'raw')).resolves.toBe(false);
  });

  it('verifies migrated object bytes against the source content', async () => {
    const source = Buffer.from('verified document bytes');
    jest.spyOn(provider, 'read').mockResolvedValueOnce(Buffer.from(source)).mockResolvedValueOnce(Buffer.from('different bytes'));

    await expect(provider.verifyContent('private/file', 'raw', 'pdf', source)).resolves.toBe(true);
    await expect(provider.verifyContent('private/file', 'raw', 'pdf', source)).resolves.toBe(false);
  });
});
