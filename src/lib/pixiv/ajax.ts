// Shared Pixiv ajax GET helper.

/** Resolves with the parsed `body` of a Pixiv ajax response, throws on HTTP error or `error: true`. */
export type GetJson = (url: string) => Promise<unknown>;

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
    throw new Error(data?.message || `HTTP ${res.status}`);
  }

  if (!data || data.error || !data.body) {
    throw new Error(data?.message || 'Pixiv API returned an error');
  }

  return data.body;
}
