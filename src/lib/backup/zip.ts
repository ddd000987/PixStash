import {
  strFromU8,
  strToU8,
  unzipSync,
  Zip,
  ZipDeflate,
  ZipPassThrough,
} from 'fflate';
import { decryptBytes, isEncrypted } from './crypto';
import { parseExportFile } from './format';
import {
  ZIP_ARCHIVE_THUMBS_DIR,
  ZIP_JSON_NAME,
  ZIP_THUMBS_DIR,
  type ExportFile,
  type ParseResult,
  type ThumbEntry,
} from './types';

function mimeToExt(mime: string): string {
  const base = mime.split(';')[0]?.trim().toLowerCase() ?? '';
  switch (base) {
    case 'image/webp':
      return 'webp';
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/gif':
      return 'gif';
    default:
      return 'bin';
  }
}

function extToMime(ext: string): string {
  switch (ext.toLowerCase()) {
    case 'webp':
      return 'image/webp';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'gif':
      return 'image/gif';
    default:
      return 'application/octet-stream';
  }
}

function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

function isZipMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

/** Pretty-printed JSON blob (application/json). */
export function jsonBlob(file: ExportFile): Blob {
  return new Blob([JSON.stringify(file, null, 2)], {
    type: 'application/json',
  });
}

/** Zip with pixstash.json, thumbs/{encodeURIComponent(key)}.{ext}, and optional archive thumbs. */
export async function packZip(
  file: ExportFile,
  thumbs: Map<string, ThumbEntry>,
  archiveThumbs?: Map<string, ThumbEntry>,
): Promise<Blob> {
  // Flush chunks into Blob parts every few MB so the browser can move large
  // zips out of the JS heap.
  const FLUSH_BYTES = 8 * 1024 * 1024;
  const parts: Blob[] = [];
  let chunks: Uint8Array[] = [];
  let pendingBytes = 0;
  let zipError: Error | null = null;

  const flush = () => {
    if (chunks.length === 0) return;
    parts.push(new Blob(chunks as BlobPart[]));
    chunks = [];
    pendingBytes = 0;
  };

  const zip = new Zip((err, data) => {
    if (err) {
      zipError = err;
      return;
    }
    if (data.length > 0) {
      chunks.push(data);
      pendingBytes += data.length;
      if (pendingBytes >= FLUSH_BYTES) flush();
    }
  });

  const jsonStream = new ZipDeflate(ZIP_JSON_NAME);
  zip.add(jsonStream);
  jsonStream.push(strToU8(JSON.stringify(file, null, 2)), true);
  if (zipError) throw zipError;

  for (const [key, entry] of thumbs) {
    const ext = mimeToExt(entry.mime);
    const filename = `${ZIP_THUMBS_DIR}${encodeURIComponent(key)}.${ext}`;
    const bytes = new Uint8Array(await entry.blob.arrayBuffer());
    const thumbStream = new ZipPassThrough(filename);
    zip.add(thumbStream);
    thumbStream.push(bytes, true);
    if (zipError) throw zipError;
  }

  if (archiveThumbs) {
    for (const [illustId, entry] of archiveThumbs) {
      const ext = mimeToExt(entry.mime);
      const filename = `${ZIP_ARCHIVE_THUMBS_DIR}${encodeURIComponent(illustId)}.${ext}`;
      const bytes = new Uint8Array(await entry.blob.arrayBuffer());
      const thumbStream = new ZipPassThrough(filename);
      zip.add(thumbStream);
      thumbStream.push(bytes, true);
      if (zipError) throw zipError;
    }
  }

  zip.end();
  if (zipError) throw zipError;

  flush();
  return new Blob(parts, { type: 'application/zip' });
}

export interface ReadBackupOptions {
  password?: string;
  key?: { salt: string; key: string };
}

/** Read a picked .json, .zip, or encrypted .pixstash (detected by content, not name) and parse it. */
export async function readBackupFile(
  blob: Blob,
  opts?: ReadBackupOptions,
): Promise<ParseResult> {
  let bytes: Uint8Array = new Uint8Array(await blob.arrayBuffer());

  if (isEncrypted(bytes)) {
    const keyInput = opts?.key
      ? { salt: opts.key.salt, rawKey: opts.key.key }
      : opts?.password !== undefined
        ? { password: opts.password }
        : undefined;
    const dec = await decryptBytes(bytes, keyInput);
    if (!dec.ok) {
      return { ok: false, error: dec.error };
    }
    bytes = dec.plaintext;
  }

  if (isZipMagic(bytes)) {
    let entries: Record<string, Uint8Array>;
    try {
      entries = unzipSync(bytes);
    } catch {
      return { ok: false, error: 'invalidFile' };
    }

    const jsonBytes = entries[ZIP_JSON_NAME];
    if (!jsonBytes) {
      return { ok: false, error: 'missingJson' };
    }

    let raw: unknown;
    try {
      raw = JSON.parse(stripBom(strFromU8(jsonBytes)));
    } catch {
      return { ok: false, error: 'invalidFile' };
    }

    const thumbs = new Map<string, ThumbEntry>();
    const archiveThumbs = new Map<string, ThumbEntry>();
    for (const [path, data] of Object.entries(entries)) {
      let targetMap: Map<string, ThumbEntry>;
      let rest: string;
      if (path.startsWith(ZIP_THUMBS_DIR)) {
        targetMap = thumbs;
        rest = path.slice(ZIP_THUMBS_DIR.length);
      } else if (path.startsWith(ZIP_ARCHIVE_THUMBS_DIR)) {
        targetMap = archiveThumbs;
        rest = path.slice(ZIP_ARCHIVE_THUMBS_DIR.length);
      } else {
        continue;
      }
      if (rest.length === 0 || rest.includes('/')) continue;

      const dotIndex = rest.lastIndexOf('.');
      if (dotIndex <= 0) continue;

      const encodedKey = rest.slice(0, dotIndex);
      const ext = rest.slice(dotIndex + 1);
      let key: string;
      try {
        key = decodeURIComponent(encodedKey);
      } catch {
        continue;
      }

      const mime = extToMime(ext);
      targetMap.set(key, {
        blob: new Blob([data as BlobPart], { type: mime }),
        mime,
      });
    }

    return parseExportFile(raw, thumbs, archiveThumbs);
  }

  let raw: unknown;
  try {
    const text = stripBom(new TextDecoder('utf-8').decode(bytes));
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'invalidFile' };
  }

  return parseExportFile(raw);
}
