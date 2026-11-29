// Pure helpers for the hover preview (docs/SPEC.md section 7).

export interface Size {
  width: number;
  height: number;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type PreviewSide = 'left' | 'right' | 'over';

export interface Placement {
  side: PreviewSide;
  /** Outer box of the preview window, in viewport pixels. */
  box: Box;
  /** Size the image is drawn at inside the window. */
  image: Size;
}

export interface PlaceOptions {
  /** The hovered thumbnail, in viewport pixels. */
  anchor: Box;
  viewport: Size;
  /** Natural image size; 0 x 0 when unknown (a square is assumed). */
  natural: Size;
  /** Height of the caption bar under the image. */
  footer: number;
  /** Distance kept from the viewport edges. */
  margin?: number;
  /** Distance between the thumbnail and the window. */
  gap?: number;
  /** The image is never drawn larger than this on either side. */
  maxSide?: number;
  /** Below this usable width beside the card, the window covers the card. */
  minSide?: number;
}

const FALLBACK_NATURAL_SIZE = 480;

const IMG_PATH_RE =
  /\/img\/(\d{4}\/\d{2}\/\d{2}\/\d{2}\/\d{2}\/\d{2})\/(\d+)_p\d+[_.]/;

/**
 * The 1200 px "regular" image of `page`, built from any i.pximg.net thumbnail
 * of the same work (small, square, custom crop). Null when the URL does not
 * carry the date path.
 */
export function regularPageUrl(thumbUrl: string, page: number): string | null {
  if (!thumbUrl) return null;
  let url: URL;
  try {
    url = new URL(thumbUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'i.pximg.net') return null;
  const match = IMG_PATH_RE.exec(url.pathname);
  if (!match) return null;
  const safePage = Math.max(0, Math.floor(page));
  return `https://i.pximg.net/img-master/img/${match[1]}/${match[2]}_p${safePage}_master1200.jpg`;
}

/** Scales `natural` down (never up) to fit inside `max`. */
export function fitSize(natural: Size, max: Size): Size {
  const nw = natural.width > 0 ? natural.width : 1;
  const nh = natural.height > 0 ? natural.height : 1;
  const mw = Math.max(1, max.width);
  const mh = Math.max(1, max.height);
  const scale = Math.min(1, mw / nw, mh / nh);
  return {
    width: Math.max(1, Math.round(nw * scale)),
    height: Math.max(1, Math.round(nh * scale)),
  };
}

/** Steps through pages with wrap-around. */
export function stepPage(page: number, delta: number, count: number): number {
  if (count <= 1) return 0;
  return (((page + delta) % count) + count) % count;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Places the window beside the thumbnail, on the side with more room,
 * centred on it vertically and kept inside the viewport. When neither side
 * has `minSide` of room, the window is centred over the viewport instead.
 */
export function placePreview(opts: PlaceOptions): Placement {
  const margin = opts.margin ?? 16;
  const gap = opts.gap ?? 12;
  const maxSide = opts.maxSide ?? 1200;
  const minSide = opts.minSide ?? 240;
  const { anchor, viewport, footer } = opts;

  const natural: Size =
    opts.natural.width > 0 && opts.natural.height > 0
      ? opts.natural
      : { width: FALLBACK_NATURAL_SIZE, height: FALLBACK_NATURAL_SIZE };

  const roomLeft = anchor.left - gap - margin;
  const roomRight = viewport.width - (anchor.left + anchor.width) - gap - margin;
  const maxHeight = Math.max(1, viewport.height - margin * 2 - footer);

  let side: PreviewSide;
  let maxWidth: number;
  if (Math.max(roomLeft, roomRight) >= minSide) {
    side = roomRight >= roomLeft ? 'right' : 'left';
    maxWidth = side === 'right' ? roomRight : roomLeft;
  } else {
    side = 'over';
    maxWidth = viewport.width - margin * 2;
  }

  const image = fitSize(natural, {
    width: Math.min(maxSide, maxWidth),
    height: Math.min(maxSide, maxHeight),
  });
  const width = image.width;
  const height = image.height + footer;

  let left: number;
  let top: number;
  if (side === 'right') {
    left = anchor.left + anchor.width + gap;
    top = anchor.top + anchor.height / 2 - height / 2;
  } else if (side === 'left') {
    left = anchor.left - gap - width;
    top = anchor.top + anchor.height / 2 - height / 2;
  } else {
    left = (viewport.width - width) / 2;
    top = (viewport.height - height) / 2;
  }

  left = clamp(left, margin, viewport.width - margin - width);
  top = clamp(top, margin, viewport.height - margin - height);

  return {
    side,
    box: {
      left: Math.round(left),
      top: Math.round(top),
      width,
      height,
    },
    image,
  };
}
