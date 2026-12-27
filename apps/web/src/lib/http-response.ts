function responseMessage(body: unknown): string | undefined {
  if (!body || typeof body !== 'object' || !('message' in body)) return undefined;
  const message = (body as { message?: unknown }).message;
  if (typeof message === 'string' && message.trim()) return message;
  if (Array.isArray(message)) {
    const parts = message.filter((part): part is string => typeof part === 'string' && !!part.trim());
    if (parts.length) return parts.join(', ');
  }
  return undefined;
}

export class ApiResponseError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: unknown;

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = 'ApiResponseError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Read API JSON without allowing an HTML proxy/error page to crash callers. */
export async function readJsonResponse<T = unknown>(response: Response, fallback: string): Promise<T> {
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  const text = await response.text();
  let body: unknown;
  if (text && (contentType.includes('application/json') || contentType.includes('+json'))) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      throw new Error(`The API returned invalid JSON (status ${response.status}). Please retry or contact support.`);
    }
  } else if (text.trimStart().startsWith('{') || text.trimStart().startsWith('[')) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = undefined;
    }
  } else if (text.trimStart().startsWith('<') || (text && !contentType.includes('json'))) {
    throw new Error(`The API returned a non-JSON response (status ${response.status}). Check the API connection and retry.`);
  }

  if (!response.ok) {
    const errorBody = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    throw new ApiResponseError(
      responseMessage(body) ?? `${fallback} (status ${response.status})`,
      response.status,
      typeof errorBody.code === 'string' ? errorBody.code : undefined,
      errorBody.details,
    );
  }
  if (body === undefined) throw new Error(`The API returned an empty or invalid response (status ${response.status}).`);
  return body as T;
}
