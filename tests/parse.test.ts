import { describe, expect, it } from 'vitest';
import {
  pageThumbUrl,
  parseArtworkIdFromHref,
  parseArtworkIdFromPath,
  parseImageUrl,
} from '../src/lib/pixiv/parse';

describe('parseArtworkIdFromHref', () => {
  it('accepts relative artwork paths', () => {
    expect(parseArtworkIdFromHref('/artworks/123456')).toBe('123456');
    expect(parseArtworkIdFromHref('/en/artworks/123456')).toBe('123456');
    expect(parseArtworkIdFromHref('/zh-tw/artworks/789')).toBe('789');
  });

  it('accepts full pixiv URLs with query or hash', () => {
    expect(
      parseArtworkIdFromHref('https://www.pixiv.net/artworks/123456?x=1#top'),
    ).toBe('123456');
    expect(
      parseArtworkIdFromHref('https://www.pixiv.net/en/artworks/654321'),
    ).toBe('654321');
  });

  it('accepts legacy member_illust.php links', () => {
    expect(
      parseArtworkIdFromHref('/member_illust.php?mode=medium&illust_id=98765'),
    ).toBe('98765');
    expect(
      parseArtworkIdFromHref(
        'https://www.pixiv.net/member_illust.php?illust_id=42&mode=big',
      ),
    ).toBe('42');
    expect(
      parseArtworkIdFromHref('member_illust.php?mode=medium&illust_id=555'),
    ).toBe('555');
  });

  it('rejects non-artwork and non-pixiv URLs', () => {
    expect(parseArtworkIdFromHref('')).toBeNull();
    expect(parseArtworkIdFromHref('/users/123456')).toBeNull();
    expect(parseArtworkIdFromHref('/artworks/abc')).toBeNull();
    expect(parseArtworkIdFromHref('https://example.com/artworks/123')).toBeNull();
    expect(parseArtworkIdFromHref('javascript:void(0)')).toBeNull();
    expect(parseArtworkIdFromHref('/member_illust.php?mode=medium')).toBeNull();
    expect(
      parseArtworkIdFromHref('/member_illust.php?illust_id=abc'),
    ).toBeNull();
  });
});

describe('parseArtworkIdFromPath', () => {
  it('parses standard and localized paths', () => {
    expect(parseArtworkIdFromPath('/artworks/123')).toBe('123');
    expect(parseArtworkIdFromPath('/artworks/123/')).toBe('123');
    expect(parseArtworkIdFromPath('/en/artworks/123')).toBe('123');
    expect(parseArtworkIdFromPath('/zh-tw/artworks/123')).toBe('123');
    expect(parseArtworkIdFromPath('/zh-hant/artworks/123')).toBe('123');
  });

  it('rejects non-artwork paths', () => {
    expect(parseArtworkIdFromPath('/')).toBeNull();
    expect(parseArtworkIdFromPath('/users/123')).toBeNull();
    expect(parseArtworkIdFromPath('/artworks/123/extra')).toBeNull();
    expect(parseArtworkIdFromPath('/artworks/notanumber')).toBeNull();
  });
});

describe('parseImageUrl', () => {
  it('parses pximg master and original image URLs', () => {
    expect(
      parseImageUrl(
        'https://i.pximg.net/img-master/img/2026/01/01/00/00/00/123456_p3_master1200.jpg',
      ),
    ).toEqual({ illustId: '123456', page: 3 });

    expect(
      parseImageUrl(
        'https://i.pximg.net/img-original/img/2026/01/01/00/00/00/123456_p0.png',
      ),
    ).toEqual({ illustId: '123456', page: 0 });
  });

  it('rejects non-pximg hosts and non-matching paths', () => {
    expect(
      parseImageUrl('https://example.com/img/123456_p0_master1200.jpg'),
    ).toBeNull();
    expect(
      parseImageUrl('https://i.pximg.net/user-profile/img/avatar.png'),
    ).toBeNull();
    expect(parseImageUrl('not a url')).toBeNull();
  });
});

describe('pageThumbUrl', () => {
  it('replaces the page number in master and original URLs', () => {
    expect(
      pageThumbUrl(
        'https://i.pximg.net/c/540x540_70/img-master/img/2026/01/01/123456_p0_master1200.jpg',
        4,
      ),
    ).toBe(
      'https://i.pximg.net/c/540x540_70/img-master/img/2026/01/01/123456_p4_master1200.jpg',
    );
    expect(
      pageThumbUrl('https://i.pximg.net/img-original/img/123456_p0.png', 2),
    ).toBe('https://i.pximg.net/img-original/img/123456_p2.png');
  });
});
