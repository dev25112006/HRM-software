import { InternalServerErrorException } from '@nestjs/common';
import { fileUploadLimitBytes } from './file-upload-limits';

describe('fileUploadLimitBytes', () => {
  const previousDefault = process.env.DOCUMENT_MAX_FILE_SIZE_MB;
  const previousOverrides = process.env.FILE_UPLOAD_LIMITS_JSON;

  afterEach(() => {
    if (previousDefault === undefined) delete process.env.DOCUMENT_MAX_FILE_SIZE_MB; else process.env.DOCUMENT_MAX_FILE_SIZE_MB = previousDefault;
    if (previousOverrides === undefined) delete process.env.FILE_UPLOAD_LIMITS_JSON; else process.env.FILE_UPLOAD_LIMITS_JSON = previousOverrides;
  });

  it('applies category overrides and retains the existing default for other categories', () => {
    process.env.DOCUMENT_MAX_FILE_SIZE_MB = '5';
    process.env.FILE_UPLOAD_LIMITS_JSON = '{"employee-documents":20,"videos":50}';
    expect(fileUploadLimitBytes('employee-documents')).toBe(20 * 1024 * 1024);
    expect(fileUploadLimitBytes('videos')).toBe(50 * 1024 * 1024);
    expect(fileUploadLimitBytes('profile-photos')).toBe(5 * 1024 * 1024);
  });

  it('fails with a clear error for invalid runtime limit JSON', () => {
    process.env.FILE_UPLOAD_LIMITS_JSON = '{bad json';
    expect(() => fileUploadLimitBytes('documents')).toThrow(InternalServerErrorException);
  });
});
