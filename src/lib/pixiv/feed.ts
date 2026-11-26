// Pixiv user work lists for the following feed (docs/SPEC.md section 8).

import type { FeedWork } from '../messages';
import { toIllustType, toXRestrict } from './api';

/** Max works per /profile/illusts request and per feed check. */
export const MAX_FEED_WORKS = 48;

const NUMERIC_ID_RE = /^\d+$/;

/** Compare numeric id strings: negative when a < b. */
export function compareWorkIds(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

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

export function userWorkIdsUrl(userId: string): string {
  return `https://www.pixiv.net/ajax/user/${encodeURIComponent(userId)}/profile/all`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseUserWorkIds(body: unknown): string[] {
  if (!isPlainRecord(body)) {
    throw new Error('Unexpected response');
  }

  const idSet = new Set<string>();
  for (const field of ['illusts', 'manga'] as const) {
    const map = body[field];
    if (!isPlainRecord(map)) continue;
    for (const key of Object.keys(map)) {
      if (NUMERIC_ID_RE.test(key)) {
        idSet.add(key);
      }
    }
  }

  return Array.from(idSet).sort((a, b) => compareWorkIds(b, a));
}

export function userWorksUrl(userId: string, ids: string[]): string {
  const params = new URLSearchParams();
  for (const id of ids) {
    params.append('ids[]', id);
  }
  params.set('work_category', 'illustManga');
  params.set('is_first_page', '0');
  return `https://www.pixiv.net/ajax/user/${encodeURIComponent(userId)}/profile/illusts?${params.toString()}`;
}

export function parseUserWorks(body: unknown, now = Date.now()): FeedWork[] {
  if (!isPlainRecord(body)) return [];
  const works = body.works;
  if (!isPlainRecord(works)) return [];

  const result: FeedWork[] = [];
  for (const raw of Object.values(works)) {
    if (!isPlainRecord(raw)) continue;
    if (typeof raw.id !== 'string' || !NUMERIC_ID_RE.test(raw.id)) continue;

    const tags = Array.isArray(raw.tags)
      ? raw.tags.filter(
          (tag): tag is string => typeof tag === 'string' && tag.length > 0,
        )
      : [];

    result.push({
      illustId: raw.id,
      snapshot: {
        title: typeof raw.title === 'string' ? raw.title : '',
        userId: raw.userId != null ? String(raw.userId) : '',
        userName: typeof raw.userName === 'string' ? raw.userName : '',
        tags,
        xRestrict: toXRestrict(Number(raw.xRestrict ?? 0)),
        aiType: Number(raw.aiType ?? 0),
        illustType: toIllustType(Number(raw.illustType ?? 0)),
        pageCount: Number(raw.pageCount ?? 0),
        width: Number(raw.width ?? 0),
        height: Number(raw.height ?? 0),
        createDate: typeof raw.createDate === 'string' ? raw.createDate : '',
        thumbUrl: typeof raw.url === 'string' ? raw.url : '',
        fetchedAt: now,
      },
    });
  }

  result.sort((a, b) => compareWorkIds(b.illustId, a.illustId));
  return result;
}
