// Shared Pixiv ajax GET helper.

/** Resolves with the parsed `body` of a Pixiv ajax response, throws on HTTP error or `error: true`. */
export type GetJson = (url: string) => Promise<unknown>;

export class HttpError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;

  constructor(message: string, status: number, retryAfterMs: number | null = null) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * Parses an HTTP `Retry-After` header (integer seconds or HTTP-date) into a
 * delay in milliseconds from `now`, clamped to >= 0. Returns `null` when
 * missing or invalid.
 */
export function parseRetryAfter(
  header: string | null | undefined,
  now = Date.now(),
): number | null {
  if (typeof header !== 'string') return null;
  const trimmed = header.trim();
  if (!trimmed) return null;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) ? seconds * 1000 : null;
  }

  // Reject bare numeric strings (e.g. "-5", "1.5") so Date.parse cannot
  // misinterpret them as years or timestamps.
  if (/^[+-]?\d+(\.\d+)?$/.test(trimmed)) {
    return null;
  }

  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return null;
  return Math.max(0, parsed - now);
}

interface PixivAjaxEnvelope {
  error?: boolean;
  message?: string;
  body?: unknown;
}

export async function pixivAjaxGet(
  url: string,
  fetchFn: typeof fetch = fetch,
): Promise<unknown> {
  const res = await fetchFn(url, { credentials: 'include' });

  let data: PixivAjaxEnvelope | null = null;
  try {
    data = (await res.json()) as PixivAjaxEnvelope;
  } catch {
    data = null;
  }

  if (!res.ok) {
    const retryAfterHeader = res.headers?.get?.('Retry-After') ?? null;
    const retryAfterMs = parseRetryAfter(retryAfterHeader);
    throw new HttpError(
      data?.message || `HTTP ${res.status}`,
      res.status,
      retryAfterMs,
    );
  }

  if (!data || data.error || !data.body) {
    throw new Error(data?.message || 'Pixiv API returned an error');
  }

  return data.body;
}
