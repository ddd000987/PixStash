const ARTWORK_PATH_RE = /^(?:\/[a-z]{2}(?:-[a-z]{2,4})?)?\/artworks\/(\d+)\/?$/i;
const USER_PATH_RE = /^(?:\/[a-z]{2}(?:-[a-z]{2,4})?)?\/users\/(\d+)(?:\/|$)/i;
const LEGACY_ILLUST_PATH_RE = /^(?:\/[a-z]{2}(?:-[a-z]{2,4})?)?\/member_illust\.php$/i;
const PXIMG_DATE_PATH_RE = /\/img\/\d{4}\/\d{2}\/\d{2}\/\d{2}\/\d{2}\/\d{2}\//;
const PXIMG_FILENAME_RE =
  /^(\d+)(?:_p(\d+))?(?:_ugoira\d+)?(?:_(?:master|square|custom)\d+)?\.(?:jpe?g|png|gif|webp)$/i;

function parsePixivUrl(href: string): URL | null {
  if (!href) return null;
  let url: URL;
  try {
    url = new URL(href, 'https://www.pixiv.net');
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.hostname !== 'www.pixiv.net' && url.hostname !== 'pixiv.net') {
    return null;
  }
  return url;
}

export function parseArtworkIdFromPath(pathname: string): string | null {
  const match = ARTWORK_PATH_RE.exec(pathname);
  return match?.[1] ?? null;
}

export function parseArtworkIdFromHref(href: string): string | null {
  const url = parsePixivUrl(href);
  if (!url) return null;

  const fromPath = parseArtworkIdFromPath(url.pathname);
  if (fromPath) return fromPath;

  if (LEGACY_ILLUST_PATH_RE.test(url.pathname)) {
    const id = url.searchParams.get('illust_id');
    if (id && /^\d+$/.test(id)) return id;
  }

  return null;
}

export function parseUserIdFromPath(pathname: string): string | null {
  const match = USER_PATH_RE.exec(pathname);
  return match?.[1] ?? null;
}

export function parseUserIdFromHref(href: string): string | null {
  const url = parsePixivUrl(href);
  if (!url) return null;
  return parseUserIdFromPath(url.pathname);
}

export interface ParsedImageUrl {
  illustId: string;
  page: number;
  pageless: boolean;
}

export function parseImageUrl(url: string): ParsedImageUrl | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (parsed.hostname !== 'i.pximg.net') return null;
  if (parsed.pathname.includes('/user-profile/')) return null;
  if (!PXIMG_DATE_PATH_RE.test(parsed.pathname)) return null;

  const lastSlash = parsed.pathname.lastIndexOf('/');
  const filename = lastSlash >= 0 ? parsed.pathname.slice(lastSlash + 1) : '';
  const match = PXIMG_FILENAME_RE.exec(filename);
  if (!match?.[1]) return null;

  const pageless = match[2] === undefined;
  return {
    illustId: match[1],
    page: pageless ? 0 : Number(match[2]),
    pageless,
  };
}

export function pageThumbUrl(url: string, page: number): string {
  return url.replace(/(_p)\d+(?=[_.])/, `$1${page}`);
}
