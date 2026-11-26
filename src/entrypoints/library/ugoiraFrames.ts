import { extractUgoiraFrames } from '../../lib/library/ugoira';
import type { UgoiraMeta } from '../../lib/pixiv/ugoira';

export interface LoadedUgoiraFrame {
  url: string;
  delay: number;
}

/**
 * Fetches the ugoira frame zip, extracts frames, and creates object URLs.
 * Revokes any created URLs and rethrows if aborted midway.
 */
export async function loadUgoiraFrames(
  meta: UgoiraMeta,
  signal?: AbortSignal,
): Promise<LoadedUgoiraFrame[]> {
  signal?.throwIfAborted();

  const zipRes = await fetch(meta.src, { credentials: 'omit', signal });
  if (!zipRes.ok) {
    throw new Error(`HTTP ${zipRes.status}`);
  }

  const buffer = await zipRes.arrayBuffer();
  signal?.throwIfAborted();

  const decoded = extractUgoiraFrames(new Uint8Array(buffer), meta.frames);
  signal?.throwIfAborted();

  const loaded: LoadedUgoiraFrame[] = [];
  try {
    for (const frame of decoded) {
      signal?.throwIfAborted();
      loaded.push({
        url: URL.createObjectURL(
          new Blob([frame.bytes as BlobPart], { type: frame.mime }),
        ),
        delay: frame.delay,
      });
    }
    signal?.throwIfAborted();
    return loaded;
  } catch (err) {
    for (const f of loaded) {
      URL.revokeObjectURL(f.url);
    }
    throw err;
  }
}
