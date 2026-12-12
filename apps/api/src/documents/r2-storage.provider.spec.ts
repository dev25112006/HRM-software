import { InternalServerErrorException } from '@nestjs/common';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { R2StorageProvider } from './r2-storage.provider';

jest.mock('@aws-sdk/client-s3', () => {
  const mockSend = jest.fn();
  class MockCommand { constructor(public readonly input: Record<string, unknown>) {} }
  class MockDeleteObjectCommand extends MockCommand {}
  class MockGetObjectCommand extends MockCommand {}
  class MockHeadObjectCommand extends MockCommand {}
  class MockPutObjectCommand extends MockCommand {}
  class MockS3Client { send = mockSend; destroy = jest.fn(); }
  return { __mockSend: mockSend, S3Client: MockS3Client, DeleteObjectCommand: MockDeleteObjectCommand, GetObjectCommand: MockGetObjectCommand, HeadObjectCommand: MockHeadObjectCommand, PutObjectCommand: MockPutObjectCommand };
});
jest.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: jest.fn().mockResolvedValue('https://private.example/signed') }));

describe('R2StorageProvider', () => {
  const names = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME', 'R2_ENDPOINT', 'STORAGE_REGION'] as const;
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const mockSend = (jest.requireMock('@aws-sdk/client-s3') as { __mockSend: jest.Mock }).__mockSend;

  beforeEach(() => {
    mockSend.mockReset();
    process.env.R2_ACCOUNT_ID = 'test-account';
    process.env.R2_ACCESS_KEY_ID = 'test-access-key';
    process.env.R2_SECRET_ACCESS_KEY = 'test-secret-key';
    process.env.R2_BUCKET_NAME = 'private-files';
    process.env.R2_ENDPOINT = 'https://test-account.r2.cloudflarestorage.com';
    process.env.STORAGE_REGION = 'auto';
  });

  afterEach(() => {
    for (const name of names) {
      const value = previous[name];
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });

  it('uses private S3 commands for uploads, reads, existence checks, deletion, and signed URLs', async () => {
    mockSend
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ Body: { transformToByteArray: async () => new Uint8Array(Buffer.from('private document')) } })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({});
    const provider = new R2StorageProvider();
    const objectKey = 'organizations/4bd59a84-8204-4bb2-a30b-c6b6782e1378/employee-documents/6e0e1ad1-8bdf-458e-b5c1-0582356860aa';
    await provider.upload(objectKey, Buffer.from('private document'), 'application/pdf');
    await expect(provider.read(objectKey)).resolves.toEqual(Buffer.from('private document'));
    await expect(provider.exists(objectKey)).resolves.toBe(true);
    await expect(provider.remove(objectKey)).resolves.toBeUndefined();
    await expect(provider.getSignedDownloadUrl(objectKey)).resolves.toBe('https://private.example/signed');
    expect(mockSend.mock.calls.map(([command]) => command.constructor)).toEqual([PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand]);
    const put = mockSend.mock.calls[0]?.[0] as PutObjectCommand;
    expect(put.input).toMatchObject({ Bucket: 'private-files', Key: objectKey, ContentType: 'application/pdf' });
    expect(JSON.stringify(put.input)).not.toContain('test-secret-key');
    expect(S3Client).toBeDefined();
  });

  it('fails clearly when required R2 configuration is missing', async () => {
    delete process.env.R2_SECRET_ACCESS_KEY;
    await expect(new R2StorageProvider().upload('private/file', Buffer.from('x'), 'text/plain')).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});
