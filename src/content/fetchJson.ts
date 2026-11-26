import type {
  FetchJsonInTabMessage,
  FetchJsonInTabResult,
} from '../lib/messages';
import { pixivAjaxGet } from '../lib/pixiv/ajax';

/** Only GET Pixiv ajax URLs; parsed so `..` segments cannot leave /ajax/. */
function isPixivAjaxUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const url = new URL(raw);
    return (
      url.protocol === 'https:' &&
      url.host === 'www.pixiv.net' &&
      url.pathname.startsWith('/ajax/')
    );
  } catch {
    return false;
  }
}

export async function handleFetchJsonInTab(
  msg: FetchJsonInTabMessage,
  fetchFn: typeof fetch = fetch,
): Promise<FetchJsonInTabResult> {
  if (!isPixivAjaxUrl(msg.url)) {
    return { ok: false, error: 'badUrl' };
  }
  try {
    const body = await pixivAjaxGet(msg.url, fetchFn);
    return { ok: true, body };
  } catch (err) {
    return {
      ok: false,
      error: 'fetchFailed',
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
