import { InternalServerErrorException } from '@nestjs/common';

type Limits = Record<string, number>;

export function fileUploadLimitBytes(category = 'documents'): number {
  const fallback = Number(process.env.DOCUMENT_MAX_FILE_SIZE_MB ?? 5);
  const defaultMb = Number.isInteger(fallback) && fallback >= 1 && fallback <= 50 ? fallback : 5;
  const raw = process.env.FILE_UPLOAD_LIMITS_JSON?.trim();
  if (!raw) return defaultMb * 1024 * 1024;
  let limits: Limits;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    limits = parsed as Limits;
    if (Object.values(limits).some((value) => !Number.isInteger(value) || value < 1 || value > 50)) throw new Error();
  } catch { throw new InternalServerErrorException('FILE_UPLOAD_LIMITS_JSON must map file categories to whole-number MB limits from 1 to 50.'); }
  return (limits[category] ?? defaultMb) * 1024 * 1024;
}
