const ARTWORK_PATH_RE = /^(?:\/[a-z]{2}(?:-[a-z]{2,4})?)?\/artworks\/(\d+)\/?$/i;
const LEGACY_ILLUST_PATH_RE = /^(?:\/[a-z]{2}(?:-[a-z]{2,4})?)?\/member_illust\.php$/i;
const PXIMG_IMAGE_RE = /\/(\d+)_p(\d+)[_.]/;

export function parseArtworkIdFromPath(pathname: string): string | null {
  const match = ARTWORK_PATH_RE.exec(pathname);
  return match?.[1] ?? null;
}

export function parseArtworkIdFromHref(href: string): string | null {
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

  const fromPath = parseArtworkIdFromPath(url.pathname);
  if (fromPath) return fromPath;

  if (LEGACY_ILLUST_PATH_RE.test(url.pathname)) {
    const id = url.searchParams.get('illust_id');
    if (id && /^\d+$/.test(id)) return id;
  }

  return null;
}

export function parseImageUrl(
  url: string,
): { illustId: string; page: number } | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (parsed.hostname !== 'i.pximg.net') return null;

  const match = PXIMG_IMAGE_RE.exec(parsed.pathname);
  if (!match?.[1] || match[2] === undefined) return null;

  return {
    illustId: match[1],
    page: Number(match[2]),
  };
}

export function pageThumbUrl(url: string, page: number): string {
  return url.replace(/(_p)\d+(?=[_.])/, `$1${page}`);
}
