export const SESSION_CACHE_TTL_MS = 15_000;

export function readFreshSessionCache<T>(
  entry: { user: T; expiresAt: number } | null,
  now = Date.now(),
): T | null {
  return entry && entry.expiresAt > now ? entry.user : null;
}
