import type { IllustType, WorkSnapshot, XRestrict } from '../types';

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

function toXRestrict(value: number): XRestrict {
  if (value === 1 || value === 2) return value;
  return 0;
}

function toIllustType(value: number): IllustType {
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
    throw new Error(data?.message || `HTTP ${res.status}`);
  }

  if (!data || data.error || !data.body) {
    throw new Error(data?.message || 'Pixiv API returned an error');
  }

  return mapWorkBody(data.body, Date.now());
}
