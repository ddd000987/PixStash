import { describe, expect, it } from 'vitest';
import {
  buildCardTargets,
  planFolderChoice,
  planPickerChoice,
  planRateChoice,
  type GroupCardTarget,
  type SingleCardTarget,
} from '../src/entrypoints/library/cardRadial';
import {
  UNSORTED_FOLDER_ID,
  type Item,
  type Rating,
  type UserItem,
  type WorkItem,
} from '../src/lib/types';

function makeWork(id: string, title = `Work ${id}`, rating?: Rating): WorkItem {
  return {
    key: `work:${id}`,
    type: 'work',
    pixivId: id,
    addedAt: 1000,
    rating,
    snapshot: {
      title,
      userId: '10',
      userName: 'Artist',
      tags: [],
      pageCount: 1,
      illustType: 0,
      aiType: 1,
      xRestrict: 0,
      width: 800,
      height: 600,
      createDate: '2025-01-01T00:00:00Z',
      thumbUrl: 'https://i.pximg.net/thumb.jpg',
      fetchedAt: 1000,
    },
  };
}

function makeUser(id: string, name = `User ${id}`, rating?: Rating): UserItem {
  return {
    key: `user:${id}`,
    type: 'user',
    pixivId: id,
    addedAt: 1000,
    rating,
    snapshot: {
      name,
      avatarUrl: 'https://i.pximg.net/avatar.jpg',
      fetchedAt: 1000,
    },
  };
}

function itemLabel(item: Item): string {
  return item.type === 'user' ? item.snapshot.name : item.snapshot.title;
}

describe('buildCardTargets', () => {
  it('builds a single target when the card is not part of a multi-selection', () => {
    const work = makeWork('1', 'Sunset', 4);
    const targets = buildCardTargets({
      item: work,
      selectedKeys: new Set(['work:2', 'work:3']),
      isOwnItem: () => true,
      getFolderIds: () => ['f1', 'f2'],
      getRating: () => 4,
      itemLabel,
      groupLabel: (n) => `${n} selected items`,
      isArchiveView: false,
    });

    expect(targets).toEqual([
      {
        kind: 'single',
        key: 'work:1',
        illustId: '1',
        name: 'Sunset',
        label: 'Sunset',
        exists: true,
        folderIds: ['f1', 'f2'],
        rating: 4,
      },
    ]);
  });

  it('supports user cards as single targets', () => {
    const user = makeUser('42', 'Aoi', 5);
    const targets = buildCardTargets({
      item: user,
      selectedKeys: new Set(),
      isOwnItem: () => true,
      getFolderIds: () => ['f-artists'],
      getRating: () => 5,
      itemLabel,
      groupLabel: (n) => `${n} selected items`,
      isArchiveView: false,
    });

    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({
      kind: 'single',
      key: 'user:42',
      name: 'Aoi',
      exists: true,
      folderIds: ['f-artists'],
      rating: 5,
    });
  });

  it('builds [single, group] with intersected folders and common rating on multi-selection', () => {
    const w1 = makeWork('1', 'First', 3);
    const folders: Record<string, string[]> = {
      'work:1': ['f1', 'f2'],
      'work:2': ['f2', 'f3'],
    };
    const ratings: Record<string, Rating | undefined> = {
      'work:1': 3,
      'work:2': 3,
    };

    const targets = buildCardTargets({
      item: w1,
      selectedKeys: new Set(['work:1', 'work:2']),
      isOwnItem: () => true,
      getFolderIds: (k) => folders[k] ?? [],
      getRating: (k) => ratings[k],
      itemLabel,
      groupLabel: (n) => `${n} selected items`,
      isArchiveView: false,
    });

    expect(targets).toHaveLength(2);
    expect(targets[0]).toMatchObject({
      kind: 'single',
      key: 'work:1',
      folderIds: ['f1', 'f2'],
      rating: 3,
    });
    expect(targets[1]).toEqual({
      kind: 'group',
      keys: ['work:1', 'work:2'],
      ownKeys: ['work:1', 'work:2'],
      archiveIllustIds: [],
      name: '2 selected items',
      label: '2 selected items',
      exists: true,
      folderIds: ['f2'],
      rating: 3,
    });
  });

  it('leaves group rating undefined when selected items have different ratings', () => {
    const w1 = makeWork('1', 'First', 3);
    const ratings: Record<string, Rating | undefined> = {
      'work:1': 3,
      'work:2': 5,
    };

    const targets = buildCardTargets({
      item: w1,
      selectedKeys: new Set(['work:1', 'work:2']),
      isOwnItem: () => true,
      getFolderIds: () => ['f1'],
      getRating: (k) => ratings[k],
      itemLabel,
      groupLabel: (n) => `${n} selected items`,
      isArchiveView: false,
    });

    expect(targets[1]?.rating).toBeUndefined();
  });

  it('marks archive-only items with exists=false and splits mixed archive selections', () => {
    const archiveWork = makeWork('99', 'Archived');
    const ownSet = new Set(['work:1']);

    const targets = buildCardTargets({
      item: archiveWork,
      selectedKeys: new Set(['work:99', 'work:1']),
      isOwnItem: (k) => ownSet.has(k),
      getFolderIds: (k) => (k === 'work:1' ? ['f1'] : []),
      getRating: (k) => (k === 'work:1' ? 4 : undefined),
      itemLabel,
      groupLabel: (n) => `${n} selected items`,
      isArchiveView: true,
    });

    expect(targets[0]).toMatchObject({
      kind: 'single',
      key: 'work:99',
      illustId: '99',
      exists: false,
      folderIds: [],
      rating: undefined,
    });
    expect(targets[1]).toEqual({
      kind: 'group',
      keys: ['work:99', 'work:1'],
      ownKeys: ['work:1'],
      archiveIllustIds: ['99'],
      name: '2 selected items',
      label: '2 selected items',
      exists: true,
      folderIds: [],
      rating: undefined,
    });
  });
});

describe('planFolderChoice', () => {
  it('toggles single own item folders with Unsorted rules', () => {
    const inUnsorted: SingleCardTarget = {
      kind: 'single',
      key: 'work:1',
      illustId: '1',
      name: 'W',
      label: 'W',
      exists: true,
      folderIds: [UNSORTED_FOLDER_ID],
    };

    // Unsorted itself cannot be removed
    expect(planFolderChoice(inUnsorted, UNSORTED_FOLDER_ID)).toEqual({
      requests: [],
      effect: 'noop',
    });

    // Adding a real folder drops Unsorted
    expect(planFolderChoice(inUnsorted, 'f1')).toEqual({
      requests: [
        {
          type: 'updateMemberships',
          key: 'work:1',
          add: ['f1'],
          remove: [UNSORTED_FOLDER_ID],
        },
      ],
      effect: 'added',
    });

    // Removing the last folder removes it (repo returns item to Unsorted)
    const inF1: SingleCardTarget = {
      ...inUnsorted,
      folderIds: ['f1'],
    };
    expect(planFolderChoice(inF1, 'f1')).toEqual({
      requests: [
        {
          type: 'updateMemberships',
          key: 'work:1',
          add: [],
          remove: ['f1'],
        },
      ],
      effect: 'removed',
    });

    // Picking Unsorted when in real folders moves exclusively to Unsorted
    const inTwo: SingleCardTarget = {
      ...inUnsorted,
      folderIds: ['f1', 'f2'],
    };
    expect(planFolderChoice(inTwo, UNSORTED_FOLDER_ID)).toEqual({
      requests: [
        {
          type: 'updateMemberships',
          key: 'work:1',
          add: [UNSORTED_FOLDER_ID],
          remove: ['f1', 'f2'],
        },
      ],
      effect: 'moved',
    });
  });

  it('uses addFromArchive for an archive-only single item', () => {
    const archiveTarget: SingleCardTarget = {
      kind: 'single',
      key: 'work:77',
      illustId: '77',
      name: 'A',
      label: 'A',
      exists: false,
      folderIds: [],
    };
    expect(planFolderChoice(archiveTarget, 'f1')).toEqual({
      requests: [
        {
          type: 'addFromArchive',
          folderId: 'f1',
          illustIds: ['77'],
        },
      ],
      effect: 'added',
    });
  });

  it('handles group all-in, partial, Unsorted, and mixed archive items', () => {
    const groupAllInF1: GroupCardTarget = {
      kind: 'group',
      keys: ['work:1', 'work:2'],
      ownKeys: ['work:1', 'work:2'],
      archiveIllustIds: [],
      name: '2 selected items',
      label: '2 selected items',
      exists: true,
      folderIds: ['f1'],
    };

    // All in f1 -> remove f1 from all
    expect(planFolderChoice(groupAllInF1, 'f1')).toEqual({
      requests: [
        {
          type: 'batchMemberships',
          keys: ['work:1', 'work:2'],
          add: [],
          remove: ['f1'],
        },
      ],
      effect: 'removed',
    });

    // Not all in f2 -> add f2 to all
    expect(planFolderChoice(groupAllInF1, 'f2')).toEqual({
      requests: [
        {
          type: 'batchMemberships',
          keys: ['work:1', 'work:2'],
          add: ['f2'],
          remove: [],
        },
      ],
      effect: 'added',
    });

    // Not all in Unsorted -> move all exclusively to Unsorted
    expect(planFolderChoice(groupAllInF1, UNSORTED_FOLDER_ID)).toEqual({
      requests: [
        {
          type: 'batchMemberships',
          keys: ['work:1', 'work:2'],
          add: [UNSORTED_FOLDER_ID],
          remove: [],
          removeOthers: true,
        },
      ],
      effect: 'moved',
    });

    // All in Unsorted -> Unsorted cannot be removed
    const groupAllUnsorted: GroupCardTarget = {
      ...groupAllInF1,
      folderIds: [UNSORTED_FOLDER_ID],
    };
    expect(planFolderChoice(groupAllUnsorted, UNSORTED_FOLDER_ID)).toEqual({
      requests: [],
      effect: 'noop',
    });

    // Mixed own + archive-only group
    const mixedGroup: GroupCardTarget = {
      kind: 'group',
      keys: ['work:1', 'work:99'],
      ownKeys: ['work:1'],
      archiveIllustIds: ['99'],
      name: '2 selected items',
      label: '2 selected items',
      exists: true,
      folderIds: [],
    };
    expect(planFolderChoice(mixedGroup, 'f1')).toEqual({
      requests: [
        { type: 'addFromArchive', folderId: 'f1', illustIds: ['99'] },
        {
          type: 'batchMemberships',
          keys: ['work:1'],
          add: ['f1'],
          remove: [],
        },
      ],
      effect: 'added',
    });
  });
});

describe('planRateChoice', () => {
  it('ensures membership without ever removing and sets rating for single item', () => {
    const inF1: SingleCardTarget = {
      kind: 'single',
      key: 'work:1',
      illustId: '1',
      name: 'W',
      label: 'W',
      exists: true,
      folderIds: ['f1'],
      rating: 2,
    };

    // Already in f1 -> never removes f1, only sets rating
    expect(planRateChoice(inF1, 'f1', 5)).toEqual({
      requests: [{ type: 'setRating', keys: ['work:1'], rating: 5 }],
      effect: 'ratedExisting',
    });

    // Not in f2 -> adds f2 + sets rating
    expect(planRateChoice(inF1, 'f2', 4)).toEqual({
      requests: [
        { type: 'updateMemberships', key: 'work:1', add: ['f2'], remove: [] },
        { type: 'setRating', keys: ['work:1'], rating: 4 },
      ],
      effect: 'ratedAdded',
    });
  });

  it('adds from archive then sets rating for an archive-only item', () => {
    const archiveTarget: SingleCardTarget = {
      kind: 'single',
      key: 'work:55',
      illustId: '55',
      name: 'A',
      label: 'A',
      exists: false,
      folderIds: [],
    };

    expect(planRateChoice(archiveTarget, 'f1', 5)).toEqual({
      requests: [
        { type: 'addFromArchive', folderId: 'f1', illustIds: ['55'] },
        { type: 'setRating', keys: ['work:55'], rating: 5 },
      ],
      effect: 'ratedAdded',
    });
  });

  it('adds all to folder and sets rating on group target without removing', () => {
    const group: GroupCardTarget = {
      kind: 'group',
      keys: ['work:1', 'work:2'],
      ownKeys: ['work:1', 'work:2'],
      archiveIllustIds: [],
      name: '2 selected items',
      label: '2 selected items',
      exists: true,
      folderIds: ['f1'],
    };

    expect(planRateChoice(group, 'f1', 3)).toEqual({
      requests: [{ type: 'setRating', keys: ['work:1', 'work:2'], rating: 3 }],
      effect: 'ratedExisting',
    });

    expect(planRateChoice(group, 'f2', 4)).toEqual({
      requests: [
        {
          type: 'batchMemberships',
          keys: ['work:1', 'work:2'],
          add: ['f2'],
          remove: [],
        },
        { type: 'setRating', keys: ['work:1', 'work:2'], rating: 4 },
      ],
      effect: 'ratedAdded',
    });
  });
});

describe('planPickerChoice', () => {
  it('diffs single own item memberships and handles archive-only multi-folder selection', () => {
    const own: SingleCardTarget = {
      kind: 'single',
      key: 'work:1',
      illustId: '1',
      name: 'W',
      label: 'W',
      exists: true,
      folderIds: ['f1', 'f2'],
    };
    expect(planPickerChoice(own, ['f1', 'f2'])).toEqual({
      requests: [],
      effect: 'noop',
    });
    expect(planPickerChoice(own, ['f2', 'f3'])).toEqual({
      requests: [
        {
          type: 'updateMemberships',
          key: 'work:1',
          add: ['f3'],
          remove: ['f1'],
        },
      ],
      effect: 'updated',
    });

    const archive: SingleCardTarget = {
      kind: 'single',
      key: 'work:88',
      illustId: '88',
      name: 'A',
      label: 'A',
      exists: false,
      folderIds: [],
    };
    expect(planPickerChoice(archive, [])).toEqual({
      requests: [],
      effect: 'noop',
    });
    expect(planPickerChoice(archive, ['f1', 'f2'])).toEqual({
      requests: [
        { type: 'addFromArchive', folderId: 'f1', illustIds: ['88'] },
        { type: 'updateMemberships', key: 'work:88', add: ['f2'], remove: [] },
      ],
      effect: 'added',
    });
  });

  it('never removes Unsorted from a group and moves exclusively when Unsorted is chosen', () => {
    const groupUnsorted: GroupCardTarget = {
      kind: 'group',
      keys: ['work:1', 'work:2'],
      ownKeys: ['work:1', 'work:2'],
      archiveIllustIds: [],
      name: '2 selected items',
      label: '2 selected items',
      exists: true,
      folderIds: [UNSORTED_FOLDER_ID],
    };
    expect(planPickerChoice(groupUnsorted, [])).toEqual({
      requests: [],
      effect: 'noop',
    });

    const groupF1: GroupCardTarget = {
      ...groupUnsorted,
      folderIds: ['f1'],
    };
    expect(planPickerChoice(groupF1, [UNSORTED_FOLDER_ID])).toEqual({
      requests: [
        {
          type: 'batchMemberships',
          keys: ['work:1', 'work:2'],
          add: [UNSORTED_FOLDER_ID],
          remove: [],
          removeOthers: true,
        },
      ],
      effect: 'moved',
    });
  });
});

describe('radial move mode', () => {
  const single: SingleCardTarget = {
    kind: 'single',
    key: 'work:1',
    illustId: '1',
    name: 'W',
    label: 'W',
    exists: true,
    folderIds: ['f1', 'f2'],
  };
  const group: GroupCardTarget = {
    kind: 'group',
    keys: ['work:1', 'work:2'],
    ownKeys: ['work:1', 'work:2'],
    archiveIllustIds: [],
    name: 'G',
    label: 'G',
    exists: true,
    folderIds: [],
  };

  it('moves a single item out of the viewed folder only', () => {
    const plan = planFolderChoice(single, 'f3', { from: 'f1' });
    expect(plan.effect).toBe('moved');
    expect(plan.requests).toEqual([
      { type: 'updateMemberships', key: 'work:1', add: ['f3'], remove: ['f1'] },
    ]);
  });

  it('moves a single item out of every other folder without a viewed folder', () => {
    const plan = planFolderChoice(single, 'f3', { from: null });
    expect(plan.effect).toBe('moved');
    expect(plan.requests).toEqual([
      {
        type: 'updateMemberships',
        key: 'work:1',
        add: ['f3'],
        remove: ['f1', 'f2'],
      },
    ]);
  });

  it('still removes an item from a folder it is already in', () => {
    const plan = planFolderChoice(single, 'f2', { from: 'f1' });
    expect(plan.effect).toBe('removed');
    expect(plan.requests).toEqual([
      { type: 'updateMemberships', key: 'work:1', add: [], remove: ['f2'] },
    ]);
  });

  it('copies when the viewed folder is not one of the item folders', () => {
    const plan = planFolderChoice(single, 'f3', { from: 'f9' });
    expect(plan.effect).toBe('added');
  });

  it('moves a group out of the viewed folder', () => {
    const plan = planFolderChoice(group, 'f3', { from: 'f1' });
    expect(plan.effect).toBe('moved');
    expect(plan.requests).toEqual([
      {
        type: 'batchMemberships',
        keys: ['work:1', 'work:2'],
        add: ['f3'],
        remove: ['f1'],
      },
    ]);
  });

  it('moves a group out of every other folder without a viewed folder', () => {
    const plan = planFolderChoice(group, 'f3', { from: null });
    expect(plan.requests).toEqual([
      {
        type: 'batchMemberships',
        keys: ['work:1', 'work:2'],
        add: ['f3'],
        remove: [],
        removeOthers: true,
      },
    ]);
  });

  it('moves when rating into a new folder', () => {
    const plan = planRateChoice(single, 'f3', 4, { from: 'f2' });
    expect(plan.effect).toBe('ratedAdded');
    expect(plan.requests[0]).toEqual({
      type: 'updateMemberships',
      key: 'work:1',
      add: ['f3'],
      remove: ['f2'],
    });
  });

  it('keeps folders when rating inside a folder the item is already in', () => {
    const plan = planRateChoice(single, 'f1', 4, { from: null });
    expect(plan.requests).toEqual([
      { type: 'setRating', keys: ['work:1'], rating: 4 },
    ]);
  });
});
