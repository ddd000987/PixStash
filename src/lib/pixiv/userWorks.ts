// Author works as listed on Pixiv's user page (docs/SPEC.md section 7.3).

import {
  parseBookmarkWorkSnapshot,
  type PixivBookmarkWorkRaw,
} from '../bookmarkArchive';
import type { WorkSnapshot } from '../types';

/** Works per page, as on Pixiv's user page. */
export const AUTHOR_PAGE_SIZE = 48;

/** Most ids Pixiv accepts in one `profile/illusts` request. */
export const AUTHOR_WORKS_MAX_IDS = 100;

export type AuthorTab = 'all' | 'illust' | 'manga';

export interface AuthorWorkIds {
  /** Illustrations and ugoira, newest first. */
  illustIds: string[];
  /** Manga, newest first. */
  mangaIds: string[];
}

export function userProfileAllUrl(userId: string): string {
  return `https://www.pixiv.net/ajax/user/${encodeURIComponent(userId)}/profile/all?lang=en`;
}

export function userWorksUrl(userId: string, ids: readonly string[]): string {
  const idParams = ids.map((id) => `ids[]=${encodeURIComponent(id)}`).join('&');
  return (
    `https://www.pixiv.net/ajax/user/${encodeURIComponent(userId)}/profile/illusts` +
    `?${idParams}&work_category=illustManga&is_first_page=0&lang=en`
  );
}

function compareIdDesc(a: string, b: string): number {
  if (a.length !== b.length) return b.length - a.length;
  return a < b ? 1 : a > b ? -1 : 0;
}

/** Keys of an id map (`{ "123": null }`); Pixiv sends `[]` when empty. */
function idsOf(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.keys(value)
    .filter((id) => /^\d+$/.test(id))
    .sort(compareIdDesc);
}

/** One request for the newest works with thumbnails (used by the author card). */
export function userProfileTopUrl(userId: string): string {
  return `https://www.pixiv.net/ajax/user/${encodeURIComponent(userId)}/profile/top?lang=en`;
}

/**
 * Maps the body of `/ajax/user/{id}/profile/top`: `illusts` and `manga` are
 * maps of id → work (same shape as bookmark list works; `[]` when empty).
 * Returns the newest `limit` unmasked works of both, newest first by id.
 */
export function parseUserProfileTop(
  body: unknown,
  limit: number,
  now = Date.now(),
): { id: string; snapshot: WorkSnapshot }[] {
  if (!body || typeof body !== 'object') {
    throw new Error('Invalid Pixiv profile response');
  }
  const rec = body as { illusts?: unknown; manga?: unknown };
  const byId = new Map<string, WorkSnapshot>();
  for (const group of [rec.illusts, rec.manga]) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) continue;
    for (const [key, raw] of Object.entries(group as Record<string, unknown>)) {
      if (!raw || typeof raw !== 'object') continue;
      const work = raw as PixivBookmarkWorkRaw;
      const id =
        work.id !== undefined && work.id !== null ? String(work.id) : key;
      if (!/^\d+$/.test(id) || work.isMasked === true || byId.has(id)) continue;
      byId.set(id, parseBookmarkWorkSnapshot(work, now));
    }
  }
  return [...byId.keys()]
    .sort(compareIdDesc)
    .slice(0, Math.max(0, limit))
    .map((id) => ({ id, snapshot: byId.get(id)! }));
}

/** Maps the body of `/ajax/user/{id}/profile/all`. */
export function parseUserProfileAll(body: unknown): AuthorWorkIds {
  if (!body || typeof body !== 'object') {
    throw new Error('Invalid Pixiv profile response');
  }
  const rec = body as { illusts?: unknown; manga?: unknown };
  return { illustIds: idsOf(rec.illusts), mangaIds: idsOf(rec.manga) };
}

/** Maps the body of `/ajax/user/{id}/profile/illusts` to snapshots by illust id. */
export function parseUserWorks(
  body: unknown,
  now = Date.now(),
): Record<string, WorkSnapshot> {
  if (!body || typeof body !== 'object') {
    throw new Error('Invalid Pixiv works response');
  }
  const works = (body as { works?: unknown }).works;
  const out: Record<string, WorkSnapshot> = {};
  if (!works || typeof works !== 'object') return out;
  for (const [key, raw] of Object.entries(works as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') continue;
    const work = raw as PixivBookmarkWorkRaw;
    const id = work.id !== undefined && work.id !== null ? String(work.id) : key;
    if (!/^\d+$/.test(id) || work.isMasked === true) continue;
    out[id] = parseBookmarkWorkSnapshot(work, now);
  }
  return out;
}

/** Ids shown in a tab, newest first. */
export function authorTabIds(ids: AuthorWorkIds, tab: AuthorTab): string[] {
  if (tab === 'illust') return ids.illustIds;
  if (tab === 'manga') return ids.mangaIds;
  return [...ids.illustIds, ...ids.mangaIds].sort(compareIdDesc);
}

export function authorPageCount(total: number): number {
  return Math.max(1, Math.ceil(total / AUTHOR_PAGE_SIZE));
}

/** Ids of a 1-based page. */
export function authorPageIds(ids: readonly string[], page: number): string[] {
  const start = (page - 1) * AUTHOR_PAGE_SIZE;
  return ids.slice(start, start + AUTHOR_PAGE_SIZE);
}

/**
 * Page buttons for a pager: the first and last page, and the pages around the
 * current one, with `null` for a gap.
 */
export function pagerItems(
  current: number,
  total: number,
  around = 2,
): (number | null)[] {
  const out: (number | null)[] = [];
  let last = 0;
  for (let p = 1; p <= total; p += 1) {
    if (p === 1 || p === total || Math.abs(p - current) <= around) {
      if (last && p - last > 1) out.push(p - last === 2 ? last + 1 : null);
      out.push(p);
      last = p;
    }
  }
  return out;
}
