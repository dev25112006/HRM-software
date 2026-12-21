export type SanitizedDatabaseTarget = {
  host: string;
  port: string;
  database: string;
  schema: string;
};

/** Extracts only non-secret connection coordinates from a PostgreSQL URL. */
export function sanitizedDatabaseTarget(value: string | undefined): SanitizedDatabaseTarget {
  try {
    const url = new URL(value ?? '');
    if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') throw new Error('Unsupported database protocol');
    return {
      host: url.hostname || 'unknown',
      port: url.port || '5432',
      database: decodeURIComponent(url.pathname.replace(/^\/+/, '')) || 'unknown',
      schema: url.searchParams.get('schema') || 'public',
    };
  } catch {
    return { host: 'unknown', port: 'unknown', database: 'unknown', schema: 'public' };
  }
}
