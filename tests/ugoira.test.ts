import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { extractUgoiraFrames } from '../src/lib/library/ugoira';
import { parseUgoiraMeta, ugoiraMetaUrl } from '../src/lib/pixiv/ugoira';

describe('ugoiraMetaUrl', () => {
  it('builds the Pixiv ugoira_meta ajax URL', () => {
    expect(ugoiraMetaUrl('12345678')).toBe(
      'https://www.pixiv.net/ajax/illust/12345678/ugoira_meta',
    );
  });

  it('encodes special characters in the illustId', () => {
    expect(ugoiraMetaUrl('12/34')).toBe(
      'https://www.pixiv.net/ajax/illust/12%2F34/ugoira_meta',
    );
  });
});

describe('parseUgoiraMeta', () => {
  it('parses a valid Pixiv ugoira_meta body using src', () => {
    const meta = parseUgoiraMeta({
      src: 'https://i.pximg.net/img-zip-ugoira/img/2024/01/01/00/00/00/12345_ugoira600x600.zip',
      originalSrc:
        'https://i.pximg.net/img-zip-ugoira/img/2024/01/01/00/00/00/12345_ugoira1920x1080.zip',
      mime_type: 'image/jpeg',
      frames: [
        { file: '000000.jpg', delay: 100 },
        { file: '000001.jpg', delay: 67.6 },
      ],
    });

    expect(meta).toEqual({
      src: 'https://i.pximg.net/img-zip-ugoira/img/2024/01/01/00/00/00/12345_ugoira600x600.zip',
      frames: [
        { file: '000000.jpg', delay: 100 },
        { file: '000001.jpg', delay: 68 },
      ],
    });
  });

  it('rejects non-pximg or non-https src URLs', () => {
    expect(() =>
      parseUgoiraMeta({
        src: 'https://evil.example.com/ugoira.zip',
        frames: [{ file: '000000.jpg', delay: 50 }],
      }),
    ).toThrow('Invalid ugoira metadata');

    expect(() =>
      parseUgoiraMeta({
        src: 'http://i.pximg.net/ugoira.zip',
        frames: [{ file: '000000.jpg', delay: 50 }],
      }),
    ).toThrow('Invalid ugoira metadata');
  });

  it('rejects empty frames arrays', () => {
    expect(() =>
      parseUgoiraMeta({
        src: 'https://i.pximg.net/ugoira.zip',
        frames: [],
      }),
    ).toThrow('Invalid ugoira metadata');
  });

  it('clamps frame delays to at least 20 ms and rounds', () => {
    const meta = parseUgoiraMeta({
      src: 'https://i.pximg.net/ugoira.zip',
      frames: [
        { file: '000000.jpg', delay: 0 },
        { file: '000001.jpg', delay: -15 },
        { file: '000002.jpg', delay: 19.4 },
        { file: '000003.jpg', delay: 33.4 },
      ],
    });

    expect(meta.frames).toEqual([
      { file: '000000.jpg', delay: 20 },
      { file: '000001.jpg', delay: 20 },
      { file: '000002.jpg', delay: 20 },
      { file: '000003.jpg', delay: 33 },
    ]);
  });
});

describe('extractUgoiraFrames', () => {
  it('extracts frames in metadata order with inferred mime types', () => {
    const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const zip = zipSync({
      '000001.png': pngBytes,
      '000000.jpg': jpgBytes,
    });

    const decoded = extractUgoiraFrames(zip, [
      { file: '000000.jpg', delay: 50 },
      { file: '000001.png', delay: 120 },
    ]);

    expect(decoded).toHaveLength(2);
    expect(decoded[0]).toEqual({
      file: '000000.jpg',
      mime: 'image/jpeg',
      delay: 50,
      bytes: jpgBytes,
    });
    expect(decoded[1]).toEqual({
      file: '000001.png',
      mime: 'image/png',
      delay: 120,
      bytes: pngBytes,
    });
  });

  it('throws when a frame file is missing from the zip', () => {
    const zip = zipSync({
      '000000.jpg': new Uint8Array([1, 2, 3]),
    });

    expect(() =>
      extractUgoiraFrames(zip, [
        { file: '000000.jpg', delay: 50 },
        { file: '000001.png', delay: 50 },
      ]),
    ).toThrow('Missing ugoira frame: 000001.png');
  });
});
