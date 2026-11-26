import { describe, expect, it } from 'vitest';
import {
  mergeAllNewWorks,
  parseFeedDragData,
  parseUserIdInput,
  sortFollowsForFeed,
} from '../src/lib/library/feed';
import { buildMembershipIndex, DEFAULT_FILTERS, queryItems } from '../src/lib/library/query';
import type { FeedWork, NewItem } from '../src/lib/messages';
import type { Follow, WorkItem, WorkSnapshot } from '../src/lib/types';

function makeSnapshot(overrides: Partial<WorkSnapshot> = {}): WorkSnapshot {
  return {
    title: 'Art',
    userId: '100',
    userName: 'Artist',
    tags: [],
    xRestrict: 0,
    aiType: 1,
    illustType: 0,
    pageCount: 1,
    width: 100,
    height: 100,
    createDate: '2026-01-01T00:00:00Z',
    thumbUrl: 'https://i.pximg.net/thumb.jpg',
    fetchedAt: 1,
    ...overrides,
  };
}

function makeFollow(userId: string, name: string): Follow {
  return {
    userId,
    snapshot: { name, avatarUrl: '', fetchedAt: 1 },
    followedAt: 1,
  };
}

describe('parseUserIdInput', () => {
  it('accepts numeric user IDs', () => {
    expect(parseUserIdInput('12345')).toBe('12345');
    expect(parseUserIdInput('  987654321  ')).toBe('987654321');
  });

  it('accepts Pixiv user profile URLs', () => {
    expect(parseUserIdInput('https://www.pixiv.net/users/12345')).toBe('12345');
    expect(parseUserIdInput('https://www.pixiv.net/en/users/12345')).toBe('12345');
    expect(
      parseUserIdInput('https://www.pixiv.net/en/users/12345/illustrations?p=2'),
    ).toBe('12345');
    expect(parseUserIdInput('http://pixiv.net/users/555#artworks')).toBe('555');
    expect(parseUserIdInput('pixiv.net/en/users/42')).toBe('42');
    expect(parseUserIdInput('www.pixiv.net/users/777/artworks')).toBe('777');
    expect(parseUserIdInput('/users/888')).toBe('888');
  });

  it('rejects invalid inputs', () => {
    expect(parseUserIdInput('')).toBeNull();
    expect(parseUserIdInput('   ')).toBeNull();
    expect(parseUserIdInput('0')).toBeNull();
    expect(parseUserIdInput('abc')).toBeNull();
    expect(parseUserIdInput('123abc')).toBeNull();
    expect(parseUserIdInput('https://www.pixiv.net/artworks/12345')).toBeNull();
    expect(parseUserIdInput('https://www.pixiv.net/users/abc')).toBeNull();
    expect(parseUserIdInput('javascript:alert(1)')).toBeNull();
  });
});

describe('sortFollowsForFeed', () => {
  it('sorts by new count desc, then name asc, then userId asc', () => {
    const follows = [
      makeFollow('3', 'Zed'),
      makeFollow('2', 'alice'),
      makeFollow('1', 'Bob'),
      makeFollow('4', ''),
    ];
    const counts: Record<string, number> = { '1': 5, '2': 0, '3': 5, '4': 0 };
    const sorted = sortFollowsForFeed(follows, (id) => counts[id] ?? 0);
    expect(sorted.map((f) => f.userId)).toEqual(['1', '3', '4', '2']);
  });
});

describe('mergeAllNewWorks', () => {
  it('collects only works in newWorkIds, dedupes by illustId, and sorts newest first', () => {
    const w1: FeedWork = { illustId: '99', snapshot: makeSnapshot({ title: 'A' }) };
    const w2: FeedWork = { illustId: '1000', snapshot: makeSnapshot({ title: 'B' }) };
    const w3: FeedWork = { illustId: '500', snapshot: makeSnapshot({ title: 'C' }) };
    const wOld: FeedWork = { illustId: '2000', snapshot: makeSnapshot({ title: 'Old' }) };

    const merged = mergeAllNewWorks([
      { newWorkIds: ['99', '1000'], works: [w1, w2] },
      { newWorkIds: ['500', '1000'], works: [w3, w2] },
      { newWorkIds: [], works: [wOld] },
    ]);

    expect(merged.map((w) => w.illustId)).toEqual(['1000', '500', '99']);
  });
});

describe('parseFeedDragData', () => {
  it('parses valid NewItem array and skips invalid entries', () => {
    const valid: NewItem = {
      key: 'work:123',
      type: 'work',
      pixivId: '123',
      snapshot: makeSnapshot(),
    };
    const raw = JSON.stringify([valid, { bad: true }, null]);
    expect(parseFeedDragData(raw)).toEqual([valid]);
    expect(parseFeedDragData('not-json')).toEqual([]);
    expect(parseFeedDragData('')).toEqual([]);
  });
});

describe('queryItems following view', () => {
  it('returns empty array for following view', () => {
    const item: WorkItem = {
      key: 'work:1',
      type: 'work',
      pixivId: '1',
      addedAt: 1,
      snapshot: makeSnapshot(),
    };
    const res = queryItems(
      [item],
      buildMembershipIndex([]),
      { kind: 'following' },
      DEFAULT_FILTERS,
      'addedDesc',
    );
    expect(res).toEqual([]);
  });
});
