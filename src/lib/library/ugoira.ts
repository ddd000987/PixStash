// Pure ugoira zip frame extraction.

import { unzipSync } from 'fflate';
import type { UgoiraFrame } from '../pixiv/ugoira';

export interface DecodedFrame {
  file: string;
  mime: string;
  delay: number;
  bytes: Uint8Array;
}

function mimeForFilename(file: string): string {
  const dot = file.lastIndexOf('.');
  if (dot < 0) return 'image/jpeg';
  switch (file.slice(dot + 1).toLowerCase()) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    default:
      return 'image/jpeg';
  }
}

export function extractUgoiraFrames(
  zip: Uint8Array,
  frames: readonly UgoiraFrame[],
): DecodedFrame[] {
  const entries = unzipSync(zip);
  const decoded: DecodedFrame[] = [];

  for (const frame of frames) {
    if (!Object.prototype.hasOwnProperty.call(entries, frame.file)) {
      throw new Error(`Missing ugoira frame: ${frame.file}`);
    }
    const bytes = entries[frame.file]!;
    decoded.push({
      file: frame.file,
      mime: mimeForFilename(frame.file),
      delay: frame.delay,
      bytes,
    });
  }

  return decoded;
}
