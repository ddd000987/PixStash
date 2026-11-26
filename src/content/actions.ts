import { t } from '../lib/i18n';
import { sendRequest, type NewItem } from '../lib/messages';
import { itemKey, UNSORTED_FOLDER_ID } from '../lib/types';
import { readPbdPreview } from './pbd';
import { openPicker } from './picker';
import {
  buildImageItem,
  buildUserItem,
  buildWorkItem,
  getImageSnapshot,
  getUserSnapshot,
  getWorkSnapshot,
} from './snapshots';
import { resolveTarget, type Target } from './target';
import { showToast, type ToastAction } from './toast';

type StashTarget =
  | { kind: 'image'; illustId: string; page: number; pageless: boolean }
  | { kind: 'work'; illustId: string }
  | { kind: 'user'; userId: string };

interface PreparedItem {
  item: NewItem;
  label: string;
  partial: boolean;
}

const inFlight = new Set<string>();

function targetKey(target: StashTarget): string {
  switch (target.kind) {
    case 'image':
      return itemKey.image(target.illustId, target.page);
    case 'work':
      return itemKey.work(target.illustId);
    case 'user':
      return itemKey.user(target.userId);
  }
}

function showErrorToast(err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes('Extension context invalidated')) {
    showToast(t('toast.reload'), 'error');
  } else {
    showToast(t('toast.error', { message }), 'error');
  }
}

function showFollowErrorToast(err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes('Extension context invalidated')) {
    showToast(t('toast.reload'), 'error');
  } else {
    showToast(t('toast.followError', { message }), 'error');
  }
}

async function resolveFolderNames(folderIds: string[]): Promise<string> {
  const res = await sendRequest({ type: 'listFolders' });
  const map = new Map<string, string>();
  if (res.ok) {
    for (const folder of res.folders) {
      const displayName =
        folder.id === UNSORTED_FOLDER_ID && folder.name === ''
          ? t('folder.unsorted')
          : folder.name;
      map.set(folder.id, displayName);
    }
  }
  return folderIds
    .map((id) => {
      const found = map.get(id);
      if (found !== undefined) return found;
      return id === UNSORTED_FOLDER_ID ? t('folder.unsorted') : id;
    })
    .join(t('list.separator'));
}

async function prepareItem(target: StashTarget): Promise<PreparedItem> {
  switch (target.kind) {
    case 'image': {
      const { snapshot, partial } = await getImageSnapshot(
        target.illustId,
        target.page,
      );
      const item = buildImageItem(
        target.illustId,
        target.page,
        target.pageless,
        snapshot,
        partial,
      );
      const label = t('label.image', {
        page: target.page + 1,
        title: snapshot.title || t('untitled'),
      });
      return { item, label, partial };
    }
    case 'work': {
      const { snapshot, partial } = await getWorkSnapshot(target.illustId);
      const item = buildWorkItem(target.illustId, snapshot, partial);
      const label = t('label.work', {
        title: snapshot.title || t('untitled'),
      });
      return { item, label, partial };
    }
    case 'user': {
      const { snapshot, partial } = await getUserSnapshot(target.userId);
      const item = buildUserItem(target.userId, snapshot, partial);
      const label = t('label.user', {
        name: snapshot.name || t('unknownUser'),
      });
      return { item, label, partial };
    }
  }
}

function getAnchorRect(
  hovered: Element | null,
  fromPbd: boolean,
  pbdWrap: HTMLElement | null,
): DOMRect | null {
  if (fromPbd && pbdWrap && pbdWrap.isConnected) {
    return pbdWrap.getBoundingClientRect();
  }
  if (hovered && hovered.isConnected) {
    return hovered.getBoundingClientRect();
  }
  return null;
}

async function undoAction(
  key: string,
  created: boolean,
  added: string[],
  removed: string[],
): Promise<void> {
  try {
    if (created) {
      const res = await sendRequest({ type: 'removeItems', keys: [key] });
      if (!res.ok) {
        showErrorToast(res.error);
        return;
      }
    } else if (added.length > 0 || removed.length > 0) {
      const res = await sendRequest({
        type: 'updateMemberships',
        key,
        add: removed,
        remove: added,
      });
      if (!res.ok) {
        showErrorToast(res.error);
        return;
      }
    }
    showToast(t('toast.undone'), 'info');
  } catch (err) {
    showErrorToast(err);
  }
}

async function runDirectStash(target: StashTarget): Promise<void> {
  const key = targetKey(target);
  if (inFlight.has(key)) return;
  inFlight.add(key);

  try {
    const { item, label, partial } = await prepareItem(target);
    const res = await sendRequest({
      type: 'stash',
      item,
      folderIds: [UNSORTED_FOLDER_ID],
    });

    if (!res.ok) {
      showErrorToast(res.error);
      return;
    }

    const changeFolderAction: ToastAction = {
      label: t('toast.action.changeFolder'),
      onClick: () => {
        void runPickerFlow(target, null);
      },
    };

    if (res.status === 'created') {
      const folder = await resolveFolderNames([UNSORTED_FOLDER_ID]);
      const actions: ToastAction[] = [
        {
          label: t('toast.action.undo'),
          onClick: () => {
            void undoAction(key, true, res.addedFolderIds, res.removedFolderIds);
          },
        },
        changeFolderAction,
      ];
      if (partial) {
        showToast(t('toast.savedPartial', { folder }), 'info', { actions });
      } else {
        showToast(t('toast.saved', { label, folder }), 'success', { actions });
      }
    } else if (res.addedFolderIds.length > 0) {
      const folder = await resolveFolderNames([UNSORTED_FOLDER_ID]);
      const actions: ToastAction[] = [
        {
          label: t('toast.action.undo'),
          onClick: () => {
            void undoAction(
              key,
              false,
              res.addedFolderIds,
              res.removedFolderIds,
            );
          },
        },
        changeFolderAction,
      ];
      showToast(t('toast.saved', { label, folder }), 'success', { actions });
    } else {
      const folder = await resolveFolderNames(
        res.folderIds.length > 0 ? res.folderIds : [UNSORTED_FOLDER_ID],
      );
      showToast(t('toast.alreadyIn', { label, folder }), 'info', {
        actions: [changeFolderAction],
      });
    }
  } catch (err) {
    showErrorToast(err);
  } finally {
    inFlight.delete(key);
  }
}

async function runPickerFlow(
  target: StashTarget,
  anchor: DOMRect | null,
): Promise<void> {
  const key = targetKey(target);
  if (inFlight.has(key)) return;
  inFlight.add(key);

  try {
    const preparedPromise = prepareItem(target);
    const statePromise = sendRequest({ type: 'getItemState', key });

    const [prepared, stateRes] = await Promise.all([
      preparedPromise,
      statePromise,
    ]);

    if (!stateRes.ok) {
      showErrorToast(stateRes.error);
      return;
    }

    const exists = stateRes.exists;
    const initialFolderIds = stateRes.folderIds;

    const picked = await openPicker({
      label: prepared.label,
      anchor,
      initialFolderIds,
    });
    if (!picked) return;

    const changeFolderAction: ToastAction = {
      label: t('toast.action.changeFolder'),
      onClick: () => {
        void runPickerFlow(target, null);
      },
    };

    if (!exists) {
      const res = await sendRequest({
        type: 'stash',
        item: prepared.item,
        folderIds: picked.folderIds,
      });
      if (!res.ok) {
        showErrorToast(res.error);
        return;
      }

      const created = res.status === 'created';
      const actions: ToastAction[] = [
        {
          label: t('toast.action.undo'),
          onClick: () => {
            void undoAction(
              key,
              created,
              res.addedFolderIds,
              res.removedFolderIds,
            );
          },
        },
        changeFolderAction,
      ];

      if (picked.folderIds.length === 0) {
        showToast(t('toast.savedNoFolder', { label: prepared.label }), 'success', {
          actions,
        });
      } else {
        const folder = await resolveFolderNames(picked.folderIds);
        showToast(
          t('toast.saved', { label: prepared.label, folder }),
          prepared.partial && created ? 'info' : 'success',
          { actions },
        );
      }
      return;
    }

    const initialSet = new Set(initialFolderIds);
    const checkedSet = new Set(picked.folderIds);
    const add = picked.folderIds.filter((id) => !initialSet.has(id));
    const remove = initialFolderIds.filter((id) => !checkedSet.has(id));

    if (add.length === 0 && remove.length === 0) {
      return;
    }

    const res = await sendRequest({
      type: 'updateMemberships',
      key,
      add,
      remove,
    });
    if (!res.ok) {
      showErrorToast(res.error);
      return;
    }

    if (res.added.length === 0 && res.removed.length === 0) {
      return;
    }

    const actions: ToastAction[] = [
      {
        label: t('toast.action.undo'),
        onClick: () => {
          void undoAction(key, false, res.added, res.removed);
        },
      },
      changeFolderAction,
    ];
    showToast(t('toast.updated', { label: prepared.label }), 'success', {
      actions,
    });
  } catch (err) {
    showErrorToast(err);
  } finally {
    inFlight.delete(key);
  }
}

export function handleStashAction(
  hovered: Element | null,
  location: Pick<Location, 'pathname'>,
  doc: Document = document,
): void {
  const target = resolveTarget(hovered, location, { doc });
  if (!target || target.kind === 'user') {
    showToast(t('toast.noTarget'), 'info');
    return;
  }
  void runDirectStash(target);
}

export function handleStashWithPickerAction(
  hovered: Element | null,
  location: Pick<Location, 'pathname'>,
  doc: Document = document,
): void {
  const pbd = readPbdPreview(doc);
  const target = resolveTarget(hovered, location, { doc });
  if (!target || target.kind === 'user') {
    showToast(t('toast.noTarget'), 'info');
    return;
  }
  const anchor = getAnchorRect(hovered, pbd !== null, pbd?.wrap ?? null);
  void runPickerFlow(target, anchor);
}

export function handleStashWorkAction(
  hovered: Element | null,
  location: Pick<Location, 'pathname'>,
  doc: Document = document,
): void {
  const target = resolveTarget(hovered, location, { doc });
  if (!target || target.kind === 'user') {
    showToast(t('toast.noTarget'), 'info');
    return;
  }
  const workTarget: StashTarget = { kind: 'work', illustId: target.illustId };
  void runDirectStash(workTarget);
}

export function handleStashUserAction(
  hovered: Element | null,
  location: Pick<Location, 'pathname'>,
  doc: Document = document,
): void {
  const pbd = readPbdPreview(doc);
  const target: Target | null = resolveTarget(hovered, location, {
    forUser: true,
    doc,
  });
  if (!target) {
    showToast(t('toast.noTarget'), 'info');
    return;
  }

  const anchor = getAnchorRect(hovered, pbd !== null, pbd?.wrap ?? null);

  if (target.kind === 'user') {
    void runPickerFlow(target, anchor);
    return;
  }

  void (async () => {
    try {
      const { snapshot, partial } = await getWorkSnapshot(target.illustId);
      if (partial || !snapshot.userId) {
        showToast(t('toast.noAuthor'), 'error');
        return;
      }
      await runPickerFlow({ kind: 'user', userId: snapshot.userId }, anchor);
    } catch (err) {
      showErrorToast(err);
    }
  })();
}

async function runToggleFollow(userId: string): Promise<void> {
  const key = `follow:${userId}`;
  if (inFlight.has(key)) return;
  inFlight.add(key);

  try {
    const { snapshot } = await getUserSnapshot(userId);
    const name = snapshot.name || t('unknownUser');

    const stateRes = await sendRequest({ type: 'getFollowState', userId });
    if (!stateRes.ok) {
      showFollowErrorToast(stateRes.message || stateRes.error);
      return;
    }

    if (stateRes.following) {
      const res = await sendRequest({ type: 'unfollowUser', userId });
      if (!res.ok) {
        showFollowErrorToast(res.message || res.error);
        return;
      }
      const removed = res.removed;
      if (removed) {
        showToast(t('toast.unfollowed', { name }), 'info', {
          actions: [
            {
              label: t('toast.action.undo'),
              onClick: () => {
                void (async () => {
                  try {
                    const undoRes = await sendRequest({
                      type: 'restoreFollow',
                      follow: removed,
                    });
                    if (!undoRes.ok) {
                      showFollowErrorToast(undoRes.message || undoRes.error);
                      return;
                    }
                    showToast(t('toast.undone'), 'info');
                  } catch (err) {
                    showFollowErrorToast(err);
                  }
                })();
              },
            },
          ],
        });
      } else {
        showToast(t('toast.unfollowed', { name }), 'info');
      }
    } else {
      const res = await sendRequest({ type: 'followUser', userId, snapshot });
      if (!res.ok) {
        showFollowErrorToast(res.message || res.error);
        return;
      }
      if (res.created) {
        showToast(t('toast.followed', { name }), 'success', {
          actions: [
            {
              label: t('toast.action.undo'),
              onClick: () => {
                void (async () => {
                  try {
                    const undoRes = await sendRequest({
                      type: 'unfollowUser',
                      userId,
                    });
                    if (!undoRes.ok) {
                      showFollowErrorToast(undoRes.message || undoRes.error);
                      return;
                    }
                    showToast(t('toast.undone'), 'info');
                  } catch (err) {
                    showFollowErrorToast(err);
                  }
                })();
              },
            },
          ],
        });
      } else {
        showToast(t('toast.followed', { name }), 'success');
      }
    }
  } catch (err) {
    showFollowErrorToast(err);
  } finally {
    inFlight.delete(key);
  }
}

export function handleToggleFollowAction(
  hovered: Element | null,
  location: Pick<Location, 'pathname'>,
  doc: Document = document,
): void {
  const target: Target | null = resolveTarget(hovered, location, {
    forUser: true,
    doc,
  });
  if (!target) {
    showToast(t('toast.noTarget'), 'info');
    return;
  }

  if (target.kind === 'user') {
    void runToggleFollow(target.userId);
    return;
  }

  void (async () => {
    try {
      const { snapshot, partial } = await getWorkSnapshot(target.illustId);
      if (partial || !snapshot.userId) {
        showToast(t('toast.noAuthor'), 'error');
        return;
      }
      await runToggleFollow(snapshot.userId);
    } catch (err) {
      showFollowErrorToast(err);
    }
  })();
}
