import type {
  IllustType,
  UserSnapshot,
  WorkSnapshot,
  XRestrict,
} from '../types';
import { pageThumbUrl } from './parse';

export interface PixivIllustUrls {
  mini?: string | null;
  thumb?: string | null;
  small?: string | null;
  regular?: string | null;
  original?: string | null;
}

export interface PixivIllustBody {
  illustId: string;
  illustTitle: string;
  userId: string;
  userName: string;
  tags?: { tags?: Array<{ tag: string }> } | null;
  xRestrict: number;
  aiType: number;
  illustType: number;
  pageCount: number;
  width: number;
  height: number;
  createDate: string;
  urls?: PixivIllustUrls | null;
}

interface PixivAjaxResponse<T> {
  error: boolean;
  message: string;
  body: T;
}

/**
 * Thrown only when Pixiv's ajax endpoint answers HTTP 404 with `{ error: true }`.
 * No other status or error shape counts as a deleted/gone work.
 */
export class PixivNotFoundError extends Error {
  readonly status = 404;

  constructor(message = 'HTTP 404') {
    super(message);
    this.name = 'PixivNotFoundError';
  }
}

export function isPixivNotFoundError(err: unknown): err is PixivNotFoundError {
  return err instanceof PixivNotFoundError;
}

export function toXRestrict(value: number): XRestrict {
  if (value === 1 || value === 2) return value;
  return 0;
}

export function toIllustType(value: number): IllustType {
  if (value === 1 || value === 2) return value;
  return 0;
}

export function mapWorkBody(
  body: PixivIllustBody,
  now = Date.now(),
): WorkSnapshot {
  const urls = body.urls ?? {};
  const thumbUrl = urls.small ?? urls.thumb ?? urls.mini ?? '';
  const tags = (body.tags?.tags ?? [])
    .map((entry) => entry.tag)
    .filter((tag): tag is string => typeof tag === 'string' && tag.length > 0);

  return {
    title: body.illustTitle ?? '',
    userId: String(body.userId ?? ''),
    userName: body.userName ?? '',
    tags,
    xRestrict: toXRestrict(body.xRestrict),
    aiType: Number(body.aiType ?? 0),
    illustType: toIllustType(body.illustType),
    pageCount: Number(body.pageCount ?? 0),
    width: Number(body.width ?? 0),
    height: Number(body.height ?? 0),
    createDate: body.createDate ?? '',
    thumbUrl,
    fetchedAt: now,
  };
}

export function partialWorkSnapshot(
  _illustId: string,
  now = Date.now(),
): WorkSnapshot {
  return {
    title: '',
    userId: '',
    userName: '',
    tags: [],
    xRestrict: 0,
    aiType: 0,
    illustType: 0,
    pageCount: 0,
    width: 0,
    height: 0,
    createDate: '',
    thumbUrl: '',
    fetchedAt: now,
  };
}

export async function fetchWorkSnapshot(
  illustId: string,
  fetchFn: typeof fetch = fetch,
): Promise<WorkSnapshot> {
  const url = `https://www.pixiv.net/ajax/illust/${encodeURIComponent(illustId)}`;
  const res = await fetchFn(url, { credentials: 'include' });

  let data: PixivAjaxResponse<PixivIllustBody> | null = null;
  try {
    data = (await res.json()) as PixivAjaxResponse<PixivIllustBody>;
  } catch {
    data = null;
  }

  if (!res.ok) {
    if (res.status === 404 && data?.error === true) {
      throw new PixivNotFoundError(data.message || 'HTTP 404');
    }
    throw new Error(data?.message || `HTTP ${res.status}`);
  }

  if (!data || data.error || !data.body) {
    throw new Error(data?.message || 'Pixiv API returned an error');
  }

  return mapWorkBody(data.body, Date.now());
}

export interface PixivUserBody {
  name?: string | null;
  image?: string | null;
  imageBig?: string | null;
  comment?: string | null;
  background?: { url?: string | null } | null;
}

/** Profile endpoint. `full=1` is needed for `comment`; `background` comes either way. */
export function userProfileUrl(userId: string): string {
  return `https://www.pixiv.net/ajax/user/${encodeURIComponent(userId)}?full=1`;
}

export function mapUserBody(
  body: PixivUserBody,
  now = Date.now(),
): UserSnapshot {
  const comment = body.comment ?? '';
  const backgroundUrl = body.background?.url ?? '';
  return {
    name: body.name ?? '',
    avatarUrl: body.imageBig || body.image || '',
    ...(comment ? { comment } : {}),
    ...(backgroundUrl ? { backgroundUrl } : {}),
    fetchedAt: now,
  };
}

export function partialUserSnapshot(now = Date.now()): UserSnapshot {
  return {
    name: '',
    avatarUrl: '',
    fetchedAt: now,
  };
}

export async function fetchUserSnapshot(
  userId: string,
  fetchFn: typeof fetch = fetch,
): Promise<UserSnapshot> {
  const url = userProfileUrl(userId);
  const res = await fetchFn(url, { credentials: 'include' });

  let data: PixivAjaxResponse<PixivUserBody> | null = null;
  try {
    data = (await res.json()) as PixivAjaxResponse<PixivUserBody>;
  } catch {
    data = null;
  }

  if (!res.ok) {
    if (res.status === 404 && data?.error === true) {
      throw new PixivNotFoundError(data.message || 'HTTP 404');
    }
    throw new Error(data?.message || `HTTP ${res.status}`);
  }

  if (!data || data.error || !data.body) {
    throw new Error(data?.message || 'Pixiv API returned an error');
  }

  return mapUserBody(data.body, Date.now());
}

export interface PixivWorkPageBody {
  urls?: {
    thumb_mini?: string | null;
    small?: string | null;
    regular?: string | null;
    original?: string | null;
  } | null;
  width?: number;
  height?: number;
}

export interface WorkPageInfo {
  width: number;
  height: number;
  small: string;
  /** 1200 px master image */
  regular: string;
}

export function workPagesUrl(illustId: string): string {
  return `https://www.pixiv.net/ajax/illust/${encodeURIComponent(illustId)}/pages`;
}

/** Maps the body of `/ajax/illust/{id}/pages`. */
export function parseWorkPages(body: unknown): WorkPageInfo[] {
  if (!Array.isArray(body)) {
    throw new Error('Pixiv API returned an error');
  }
  return (body as PixivWorkPageBody[]).map((entry) => ({
    width: Number(entry?.width ?? 0),
    height: Number(entry?.height ?? 0),
    small: entry?.urls?.small ?? '',
    regular: entry?.urls?.regular ?? '',
  }));
}

export async function fetchWorkPages(
  illustId: string,
  fetchFn: typeof fetch = fetch,
): Promise<WorkPageInfo[]> {
  const res = await fetchFn(workPagesUrl(illustId), { credentials: 'include' });

  let data: PixivAjaxResponse<PixivWorkPageBody[]> | null = null;
  try {
    data = (await res.json()) as PixivAjaxResponse<PixivWorkPageBody[]>;
  } catch {
    data = null;
  }

  if (!res.ok) {
    if (res.status === 404 && data?.error === true) {
      throw new PixivNotFoundError(data.message || 'HTTP 404');
    }
    throw new Error(data?.message || `HTTP ${res.status}`);
  }

  if (!data || data.error || !Array.isArray(data.body)) {
    throw new Error(data?.message || 'Pixiv API returned an error');
  }

  return parseWorkPages(data.body);
}

export function applyPageInfo(
  work: WorkSnapshot,
  page: number,
  pageInfo: WorkPageInfo | undefined,
): WorkSnapshot {
  if (pageInfo) {
    return {
      ...work,
      width: pageInfo.width || work.width,
      height: pageInfo.height || work.height,
      thumbUrl:
        pageInfo.small ||
        (work.thumbUrl ? pageThumbUrl(work.thumbUrl, page) : ''),
    };
  }
  if (page <= 0) {
    return work;
  }
  return {
    ...work,
    thumbUrl: work.thumbUrl ? pageThumbUrl(work.thumbUrl, page) : '',
  };
}
