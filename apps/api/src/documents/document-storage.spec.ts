import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { DocumentStorage } from './document-storage';

describe('DocumentStorage', () => {
  let storage: DocumentStorage;
  const rows = new Map<string, Record<string, unknown>>();
  const prisma: any = {
    $executeRaw: jest.fn(async (query: TemplateStringsArray, ...values: unknown[]) => {
      const sql = query.join('');
      if (sql.includes('INSERT INTO "StoredFile"')) rows.set(String(values[0]), { storageKey: values[0], content: values[1], provider: values[2], objectKey: values[3], assetId: values[4], resourceType: values[5], deliveryType: values[6], format: values[7], organizationId: values[8], ownerId: values[9], category: values[10], originalName: values[11], mimeType: values[12], fileSize: values[13], cloudinaryMigrationStatus: values[14] });
      else if (sql.includes('DELETE FROM "StoredFile"')) rows.delete(String(values[0]));
      return 1;
    }),
    $queryRaw: jest.fn(async (_query: TemplateStringsArray, ...values: unknown[]) => {
      const row = rows.get(String(values[0]));
      return row ? [row] : [];
    }),
  };
  const previousKey = process.env.FILE_STORAGE_ENCRYPTION_KEY;
  const previousLimit = process.env.DOCUMENT_MAX_FILE_SIZE_MB;

  beforeEach(async () => {
    rows.clear();
    process.env.FILE_STORAGE_ENCRYPTION_KEY = 'a'.repeat(64);
    storage = new DocumentStorage(prisma);
  });

  afterEach(async () => {
    if (previousKey === undefined) delete process.env.FILE_STORAGE_ENCRYPTION_KEY;
    else process.env.FILE_STORAGE_ENCRYPTION_KEY = previousKey;
    if (previousLimit === undefined) delete process.env.DOCUMENT_MAX_FILE_SIZE_MB;
    else process.env.DOCUMENT_MAX_FILE_SIZE_MB = previousLimit;
  });

  it('stores encrypted bytes and reads the original document back', async () => {
    const document = Buffer.from('%PDF-1.7\n%%EOF');
    const stored = await storage.save({
      buffer: document,
      originalname: '..\\private\\passport.pdf',
      mimetype: 'application/pdf',
      size: document.length,
    });

    expect(stored.originalFilename).toBe('passport.pdf');
    expect(await storage.read(stored.storageKey)).toEqual(document);
    const encrypted = Buffer.from(rows.get(stored.storageKey)?.content as Uint8Array);
    expect(encrypted.includes(document)).toBe(false);
  });

  it('rejects content that does not match its declared MIME type', async () => {
    await expect(storage.save({ buffer: Buffer.from('not a PDF'), originalname: 'bad.pdf', mimetype: 'application/pdf', size: 9 }))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('stores PNG and JPEG image uploads as encrypted files', async () => {
    const png = Buffer.alloc(45); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png); png.write('IHDR', 12); png.write('IEND', 37);
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0xff, 0xd9]);
    const pngFile = await storage.save({ buffer: png, originalname: 'photo.png', mimetype: 'image/png', size: png.length });
    const jpgFile = await storage.save({ buffer: jpg, originalname: 'photo.jpg', mimetype: 'image/jpeg', size: jpg.length });
    expect(await storage.read(pngFile.storageKey)).toEqual(png);
    expect(await storage.read(jpgFile.storageKey)).toEqual(jpg);
  });

  it('accepts signed PDF, DOC, DOCX, WebP, and MP4 content through the existing file interface', async () => {
    const doc = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('word/document.xml')]);
    const webp = Buffer.alloc(16); webp.write('RIFF', 0); webp.writeUInt32LE(8, 4); webp.write('WEBP', 8);
    const mp4 = Buffer.alloc(12); mp4.writeUInt32BE(12, 0); mp4.write('ftyp', 4); mp4.write('isom', 8);
    const files = [
      { buffer: doc, originalname: 'offer.doc', mimetype: 'application/msword' },
      { buffer: docx, originalname: 'offer.docx', mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
      { buffer: webp, originalname: 'photo.webp', mimetype: 'image/webp' },
      { buffer: mp4, originalname: 'clip.mp4', mimetype: 'video/mp4' },
    ];
    for (const item of files) {
      await expect(storage.save({ ...item, size: item.buffer.length })).resolves.toMatchObject({ originalFilename: item.originalname, mimeType: item.mimetype });
    }
  });

  it('stores R2 objects under a trusted tenant prefix and keeps metadata in the database', async () => {
    const previousProvider = process.env.STORAGE_PROVIDER;
    process.env.STORAGE_PROVIDER = 'r2';
    const pdf = Buffer.from('%PDF-1.7\n%%EOF');
    const storedRows = new Map<string, Record<string, unknown>>();
    const cloud = {
      upload: jest.fn().mockResolvedValue(undefined),
      read: jest.fn().mockResolvedValue(pdf),
      exists: jest.fn().mockResolvedValue(true),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const cloudPrisma = {
      $executeRaw: jest.fn(async (query: TemplateStringsArray, ...values: unknown[]) => {
        const sql = query.join('');
        if (sql.includes('INSERT INTO "StoredFile"')) storedRows.set(String(values[0]), { storageKey: values[0], content: values[1], provider: values[2], objectKey: values[3], assetId: values[4], resourceType: values[5], deliveryType: values[6], format: values[7], organizationId: values[8], ownerId: values[9], category: values[10], originalName: values[11], mimeType: values[12], fileSize: values[13], cloudinaryMigrationStatus: values[14] });
        else if (sql.includes('DELETE FROM "StoredFile"')) storedRows.delete(String(values[0]));
        return 1;
      }),
      $queryRaw: jest.fn(async (_query: TemplateStringsArray, ...values: unknown[]) => { const row = storedRows.get(String(values[0])); return row ? [row] : []; }),
    } as never;
    const cloudStorage = new DocumentStorage(cloudPrisma, cloud as never);
    try {
      const file = await cloudStorage.save({ buffer: pdf, size: pdf.length, originalname: 'offer.pdf', mimetype: 'application/pdf' }, { organizationId: '4bd59a84-8204-4bb2-a30b-c6b6782e1378', ownerId: '6e0e1ad1-8bdf-458e-b5c1-0582356860aa', category: 'employee-documents' });
      expect(cloud.upload.mock.calls[0]?.[0]).toMatch(/^organizations\/4bd59a84-8204-4bb2-a30b-c6b6782e1378\/employee-documents\//);
      expect(storedRows.get(file.storageKey)).toMatchObject({ provider: 'r2', organizationId: '4bd59a84-8204-4bb2-a30b-c6b6782e1378', ownerId: '6e0e1ad1-8bdf-458e-b5c1-0582356860aa', category: 'employee-documents', content: null });
      await expect(cloudStorage.read(file.storageKey)).resolves.toEqual(pdf);
      await expect(cloudStorage.fileExists(file.storageKey)).resolves.toBe(true);
      await cloudStorage.remove(file.storageKey);
      expect(cloud.remove).toHaveBeenCalledWith(cloud.upload.mock.calls[0]?.[0]);
    } finally {
      if (previousProvider === undefined) delete process.env.STORAGE_PROVIDER; else process.env.STORAGE_PROVIDER = previousProvider;
    }
  });

  it('stores Cloudinary documents as authenticated raw assets under generated tenant folders', async () => {
    const previousProvider = process.env.STORAGE_PROVIDER;
    process.env.STORAGE_PROVIDER = 'cloudinary';
    const pdf = Buffer.from('%PDF-1.7\n%%EOF');
    const storedRows = new Map<string, Record<string, unknown>>();
    const prismaMock = {
      $executeRaw: jest.fn(async (query: TemplateStringsArray, ...values: unknown[]) => {
        if (query.join('').includes('INSERT INTO "StoredFile"')) storedRows.set(String(values[0]), { storageKey: values[0], content: values[1], provider: values[2], objectKey: values[3], assetId: values[4], resourceType: values[5], deliveryType: values[6], format: values[7], organizationId: values[8], ownerId: values[9], category: values[10], originalName: values[11], mimeType: values[12], fileSize: values[13], cloudinaryMigrationStatus: values[14] });
        return 1;
      }),
      $queryRaw: jest.fn(async (_query: TemplateStringsArray, ...values: unknown[]) => { const row = storedRows.get(String(values[0])); return row ? [row] : []; }),
    } as never;
    const cloud = {
      upload: jest.fn().mockResolvedValue({ assetId: 'asset-id', publicId: 'people-pilot-hrm/organizations/org-a/employee-documents/file.pdf', resourceType: 'raw', deliveryType: 'authenticated', format: 'pdf', bytes: pdf.length }),
      read: jest.fn().mockResolvedValue(pdf), exists: jest.fn().mockResolvedValue(true), remove: jest.fn().mockResolvedValue(undefined),
    };
    try {
      const cloudStorage = new DocumentStorage(prismaMock, undefined, cloud as never);
      const organizationId = '4bd59a84-8204-4bb2-a30b-c6b6782e1378';
      const stored = await cloudStorage.save({ buffer: pdf, size: pdf.length, originalname: 'offer.pdf', mimetype: 'application/pdf' }, { organizationId, category: 'employee-documents' });
      expect(cloud.upload).toHaveBeenCalledWith(expect.objectContaining({ resourceType: 'raw', organizationId, category: 'employee-documents', data: pdf, publicId: expect.stringMatching(new RegExp(`^people-pilot-hrm/organizations/${organizationId}/employee-documents/[0-9a-f-]+\\.pdf$`)) }));
      expect(storedRows.get(stored.storageKey)).toMatchObject({ provider: 'cloudinary', resourceType: 'raw', deliveryType: 'authenticated', organizationId, category: 'employee-documents', content: null, cloudinaryMigrationStatus: 'NOT_REQUIRED' });
      await expect(cloudStorage.read(stored.storageKey)).resolves.toEqual(pdf);
      await expect(cloudStorage.fileExists(stored.storageKey)).resolves.toBe(true);
      await cloudStorage.remove(stored.storageKey);
      expect(cloud.remove).toHaveBeenCalledWith('people-pilot-hrm/organizations/org-a/employee-documents/file.pdf', 'raw');
    } finally {
      if (previousProvider === undefined) delete process.env.STORAGE_PROVIDER; else process.env.STORAGE_PROVIDER = previousProvider;
    }
  });

  it('does not delete stored metadata when external object deletion fails', async () => {
    const storageKey = 'c3fbd000-0000-4000-8000-000000000001.enc';
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ content: null, provider: 'cloudinary', objectKey: 'private/assets/file', resourceType: 'raw', migrationSourceProvider: null, migrationSourceObjectKey: null }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    const cloudinary = { remove: jest.fn().mockRejectedValue(new Error('provider failure')) };
    const storage = new DocumentStorage(prisma as never, undefined, cloudinary as never);

    await expect(storage.remove(storageKey)).rejects.toThrow();

    expect(cloudinary.remove).toHaveBeenCalledWith('private/assets/file', 'raw');
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('rejects SVG image uploads', async () => {
    await expect(storage.save({ buffer: Buffer.from('<svg/>'), originalname: 'photo.svg', mimetype: 'image/svg+xml', size: 6 }))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a file extension that does not match the MIME type', async () => {
    const document = Buffer.from('%PDF-1.7\n%%EOF');
    await expect(storage.save({ buffer: document, originalname: 'document.png', mimetype: 'application/pdf', size: document.length }))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('enforces the configured per-file size limit', async () => {
    process.env.DOCUMENT_MAX_FILE_SIZE_MB = '1';
    const large = Buffer.alloc(1024 * 1024 + 1, 0);
    await expect(storage.save({ buffer: large, originalname: 'large.pdf', mimetype: 'application/pdf', size: large.length }))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('fails closed when encryption is not configured', async () => {
    delete process.env.FILE_STORAGE_ENCRYPTION_KEY;
    await expect(storage.save({ buffer: Buffer.from('%PDF-1.7\n%%EOF'), originalname: 'ok.pdf', mimetype: 'application/pdf', size: 13 }))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
