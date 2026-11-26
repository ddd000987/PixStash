// Pixiv ugoira metadata URL and parser.

export interface UgoiraFrame {
  file: string;
  delay: number;
}

export interface UgoiraMeta {
  src: string;
  frames: UgoiraFrame[];
}

const MIN_FRAME_DELAY_MS = 20;

export function ugoiraMetaUrl(illustId: string): string {
  return `https://www.pixiv.net/ajax/illust/${encodeURIComponent(illustId)}/ugoira_meta`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseUgoiraMeta(body: unknown): UgoiraMeta {
  if (!isPlainRecord(body)) {
    throw new Error('Invalid ugoira metadata');
  }

  if (typeof body.src !== 'string') {
    throw new Error('Invalid ugoira metadata');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(body.src);
  } catch {
    throw new Error('Invalid ugoira metadata');
  }

  if (parsedUrl.protocol !== 'https:' || parsedUrl.host !== 'i.pximg.net') {
    throw new Error('Invalid ugoira metadata');
  }

  if (!Array.isArray(body.frames) || body.frames.length === 0) {
    throw new Error('Invalid ugoira metadata');
  }

  const frames: UgoiraFrame[] = [];
  for (const rawFrame of body.frames) {
    if (!isPlainRecord(rawFrame)) {
      throw new Error('Invalid ugoira metadata');
    }
    const file = rawFrame.file;
    const delay = rawFrame.delay;
    if (typeof file !== 'string' || file.length === 0) {
      throw new Error('Invalid ugoira metadata');
    }
    if (typeof delay !== 'number' || !Number.isFinite(delay)) {
      throw new Error('Invalid ugoira metadata');
    }
    frames.push({
      file,
      delay: Math.max(MIN_FRAME_DELAY_MS, Math.round(delay)),
    });
  }

  return {
    src: body.src,
    frames,
  };
}
