// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnyRequest } from '../src/lib/messages';
import type { Rating } from '../src/lib/types';
import type { RadialMenuOptions } from '../src/lib/radial/radialMenu';
import type { ToastAction } from '../src/content/toast';

const sendRequestMock = vi.fn();
const showToastMock = vi.fn();
const openRadialMenuMock = vi.fn();

vi.mock('../src/lib/messages', () => ({
  sendRequest: (req: AnyRequest) => sendRequestMock(req),
}));

vi.mock('../src/content/toast', () => ({
  showToast: (
    message: string,
    kind: string,
    opts?: { actions?: ToastAction[] },
  ) => showToastMock(message, kind, opts),
}));

vi.mock('../src/lib/radial/radialMenu', () => ({
  isRadialMenuOpen: () => false,
  openRadialMenu: (opts: RadialMenuOptions) => {
    openRadialMenuMock(opts);
    return { move: vi.fn(), release: vi.fn(), close: vi.fn() };
  },
}));

vi.mock('../src/content/snapshots', () => ({
  getWorkSnapshot: vi.fn(async () => ({
    snapshot: {
      title: 'Sunset',
      userId: '10',
      userName: 'Alice',
      tags: [],
      xRestrict: 0,
      aiType: 0,
      illustType: 0,
      pageCount: 1,
      width: 100,
      height: 100,
      createDate: '2026-01-01T00:00:00Z',
      thumbUrl: '',
      fetchedAt: 1,
    },
    partial: false,
  })),
  buildWorkItem: vi.fn((illustId: string, snapshot: unknown) => ({
    key: `work:${illustId}`,
    type: 'work',
    pixivId: illustId,
    snapshot,
  })),
  getImageSnapshot: vi.fn(),
  buildImageItem: vi.fn(),
  getUserSnapshot: vi.fn(),
  buildUserItem: vi.fn(),
}));

import { handleThumbButtonRadial } from '../src/content/actions';

async function flushAsync(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
  }
}

const FOLDERS = [
  { id: 'unsorted', name: '', categoryId: null, order: 0, createdAt: 1 },
  { id: 'fav', name: 'Favorites', categoryId: null, order: 1, createdAt: 2 },
];

describe('radial rate choice', () => {
  beforeEach(() => {
    sendRequestMock.mockReset();
    showToastMock.mockReset();
    openRadialMenuMock.mockReset();
  });

  it('stashes an unstashed target into the folder and sets its rating, with Undo removing it', async () => {
    sendRequestMock.mockImplementation(async (req: AnyRequest) => {
      switch (req.type) {
        case 'listFolders':
          return { ok: true, folders: FOLDERS, categories: [] };
        case 'getItemState':
          return { ok: true, exists: false, folderIds: [] };
        case 'stash':
          return {
            ok: true,
            status: 'created',
            key: 'work:123',
            addedFolderIds: ['fav'],
            removedFolderIds: [],
            folderIds: ['fav'],
          };
        case 'setRating':
          return { ok: true, changed: 1 };
        case 'removeItems':
          return { ok: true, removed: 1 };
        default:
          throw new Error(`Unexpected request: ${req.type}`);
      }
    });

    const session = handleThumbButtonRadial('123');
    session.open({ x: 300, y: 300 });
    await flushAsync();

    expect(openRadialMenuMock).toHaveBeenCalledTimes(1);
    const menuOpts = openRadialMenuMock.mock.calls[0]![0] as RadialMenuOptions;
    expect(menuOpts.targets[0]?.rating).toBeUndefined();

    menuOpts.onChoose({
      kind: 'rate',
      targetIndex: 0,
      folderId: 'fav',
      rating: 4,
    });
    await flushAsync();

    expect(sendRequestMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'stash', folderIds: ['fav'] }),
    );
    expect(sendRequestMock).toHaveBeenCalledWith({
      type: 'setRating',
      keys: ['work:123'],
      rating: 4,
    });

    expect(showToastMock).toHaveBeenCalledTimes(1);
    const [msg, kind, toastOpts] = showToastMock.mock.calls[0]!;
    expect(msg).toBe('Saved Sunset to Favorites · 4 stars');
    expect(kind).toBe('success');
    expect(toastOpts.actions.map((a: ToastAction) => a.label)).toEqual([
      'Undo',
      'Change folder',
    ]);

    // Clicking Undo removes the newly created item without calling setRating again.
    sendRequestMock.mockClear();
    toastOpts.actions[0].onClick();
    await flushAsync();
    expect(sendRequestMock).toHaveBeenCalledWith({
      type: 'removeItems',
      keys: ['work:123'],
    });
    expect(
      sendRequestMock.mock.calls.some(([r]) => r.type === 'setRating'),
    ).toBe(false);
  });

  it('adds a non-member folder and sets rating, with Undo restoring folders and previous rating', async () => {
    sendRequestMock.mockImplementation(async (req: AnyRequest) => {
      switch (req.type) {
        case 'listFolders':
          return { ok: true, folders: FOLDERS, categories: [] };
        case 'getItemState':
          return {
            ok: true,
            exists: true,
            folderIds: ['unsorted'],
            rating: 2 as Rating,
          };
        case 'updateMemberships':
          return { ok: true, added: ['fav'], removed: ['unsorted'] };
        case 'setRating':
          return { ok: true, changed: 1 };
        default:
          throw new Error(`Unexpected request: ${req.type}`);
      }
    });

    const session = handleThumbButtonRadial('123');
    session.open({ x: 300, y: 300 });
    await flushAsync();

    const menuOpts = openRadialMenuMock.mock.calls[0]![0] as RadialMenuOptions;
    expect(menuOpts.targets[0]?.rating).toBe(2);

    menuOpts.onChoose({
      kind: 'rate',
      targetIndex: 0,
      folderId: 'fav',
      rating: 5,
    });
    await flushAsync();

    expect(sendRequestMock).toHaveBeenCalledWith({
      type: 'updateMemberships',
      key: 'work:123',
      add: ['fav'],
      remove: [],
    });
    expect(sendRequestMock).toHaveBeenCalledWith({
      type: 'setRating',
      keys: ['work:123'],
      rating: 5,
    });

    const [msg, , toastOpts] = showToastMock.mock.calls[0]!;
    expect(msg).toBe('Saved Sunset to Favorites · 5 stars');

    sendRequestMock.mockClear();
    toastOpts.actions[0].onClick();
    await flushAsync();
    expect(sendRequestMock).toHaveBeenCalledWith({
      type: 'updateMemberships',
      key: 'work:123',
      add: ['unsorted'],
      remove: ['fav'],
    });
    expect(sendRequestMock).toHaveBeenCalledWith({
      type: 'setRating',
      keys: ['work:123'],
      rating: 2,
    });
  });

  it('keeps folders unchanged when already a member, and Undo restores previous null rating', async () => {
    sendRequestMock.mockImplementation(async (req: AnyRequest) => {
      switch (req.type) {
        case 'listFolders':
          return { ok: true, folders: FOLDERS, categories: [] };
        case 'getItemState':
          return { ok: true, exists: true, folderIds: ['fav'] };
        case 'setRating':
          return { ok: true, changed: 1 };
        default:
          throw new Error(`Unexpected request: ${req.type}`);
      }
    });

    const session = handleThumbButtonRadial('123');
    session.open({ x: 300, y: 300 });
    await flushAsync();

    const menuOpts = openRadialMenuMock.mock.calls[0]![0] as RadialMenuOptions;
    menuOpts.onChoose({
      kind: 'rate',
      targetIndex: 0,
      folderId: 'fav',
      rating: 3,
    });
    await flushAsync();

    expect(
      sendRequestMock.mock.calls.some(
        ([r]) => r.type === 'stash' || r.type === 'updateMemberships',
      ),
    ).toBe(false);
    expect(sendRequestMock).toHaveBeenCalledWith({
      type: 'setRating',
      keys: ['work:123'],
      rating: 3,
    });

    const [msg, , toastOpts] = showToastMock.mock.calls[0]!;
    expect(msg).toBe('Sunset is already in Favorites · 3 stars');

    sendRequestMock.mockClear();
    toastOpts.actions[0].onClick();
    await flushAsync();
    expect(
      sendRequestMock.mock.calls.some(([r]) => r.type === 'updateMemberships'),
    ).toBe(false);
    expect(sendRequestMock).toHaveBeenCalledWith({
      type: 'setRating',
      keys: ['work:123'],
      rating: null,
    });
  });
});
