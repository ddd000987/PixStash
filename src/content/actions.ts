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
        void runPickerFlow([target], null);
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

/** Short name of a target in the picker's target switch. */
function targetName(target: StashTarget, previewing: boolean): string {
  switch (target.kind) {
    case 'image':
      return t(previewing ? 'picker.target.preview' : 'picker.target.image', {
        page: target.page + 1,
      });
    case 'work':
      return t('picker.target.work');
    case 'user':
      return t('picker.target.user');
  }
}

function unstashedMessage(target: StashTarget): string {
  switch (target.kind) {
    case 'image':
      return t('toast.unstashedImage', { page: target.page + 1 });
    case 'work':
      return t('toast.unstashedWork');
    case 'user':
      return t('toast.unstashedUser');
  }
}

interface PickerFlowOptions {
  /** Index of the target chosen when the picker opens. */
  initialTarget?: number;
  /** The image target is the page PBD is previewing. */
  previewing?: boolean;
}

/**
 * Opens the folder picker for one or more targets (the user picks one of
 * them), then stashes, moves or removes the chosen target.
 */
async function runPickerFlow(
  targets: StashTarget[],
  anchor: DOMRect | null,
  flow: PickerFlowOptions = {},
): Promise<void> {
  const keys = targets.map(targetKey);
  if (keys.some((k) => inFlight.has(k))) return;
  for (const k of keys) inFlight.add(k);

  try {
    const loaded = await Promise.all(
      targets.map(async (target, index) => {
        const [prepared, stateRes] = await Promise.all([
          prepareItem(target),
          sendRequest({ type: 'getItemState', key: keys[index]! }),
        ]);
        return { prepared, stateRes };
      }),
    );

    const failed = loaded.find((l) => !l.stateRes.ok);
    if (failed && !failed.stateRes.ok) {
      showErrorToast(failed.stateRes.error);
      return;
    }

    const picked = await openPicker({
      anchor,
      initialTarget: flow.initialTarget,
      targets: loaded.map(({ prepared, stateRes }, index) => ({
        name: targetName(targets[index]!, Boolean(flow.previewing)),
        label: prepared.label,
        initialFolderIds: stateRes.ok ? stateRes.folderIds : [],
        exists: stateRes.ok && stateRes.exists,
      })),
    });
    if (!picked) return;

    const target = targets[picked.targetIndex]!;
    const key = keys[picked.targetIndex]!;
    const { prepared, stateRes } = loaded[picked.targetIndex]!;
    if (!stateRes.ok) return;
    if (picked.unstash) {
      // runUnstash takes the lock itself.
      inFlight.delete(key);
      await runUnstash(target, unstashedMessage(target));
      return;
    }
    const exists = stateRes.exists;
    const initialFolderIds = stateRes.folderIds;

    const changeFolderAction: ToastAction = {
      label: t('toast.action.changeFolder'),
      onClick: () => {
        void runPickerFlow([target], null);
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
    for (const k of keys) inFlight.delete(k);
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
  void runPickerFlow([target], anchor);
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

/** Removes a stashed item, with Undo that stashes it back into the same folders. */
async function runUnstash(
  target: StashTarget,
  removedMessage: string,
): Promise<void> {
  const key = targetKey(target);
  if (inFlight.has(key)) return;
  inFlight.add(key);

  try {
    const state = await sendRequest({ type: 'getItemState', key });
    if (!state.ok) {
      showErrorToast(state.error);
      return;
    }
    if (!state.exists) return;
    const folderIds = state.folderIds;

    const res = await sendRequest({ type: 'removeItems', keys: [key] });
    if (!res.ok) {
      showErrorToast(res.error);
      return;
    }

    showToast(removedMessage, 'info', {
      actions: [
        {
          label: t('toast.action.undo'),
          onClick: () => {
            void restoreUnstashed(target, folderIds);
          },
        },
      ],
    });
  } catch (err) {
    showErrorToast(err);
  } finally {
    inFlight.delete(key);
  }
}

async function restoreUnstashed(
  target: StashTarget,
  folderIds: string[],
): Promise<void> {
  try {
    const { item } = await prepareItem(target);
    const res = await sendRequest({
      type: 'stash',
      item,
      folderIds: folderIds.length > 0 ? folderIds : [UNSORTED_FOLDER_ID],
    });
    if (!res.ok) {
      showErrorToast(res.error);
      return;
    }
    showToast(t('toast.undone'), 'info');
  } catch (err) {
    showErrorToast(err);
  }
}

/**
 * The button beside an image on an artwork page: stash the page, or remove
 * it when it is already stashed. Shift opens the folder picker either way.
 */
export function handleImageButtonClick(
  image: { illustId: string; page: number; pageless: boolean },
  click: { stashed: boolean; withPicker: boolean; anchor: DOMRect | null },
): void {
  const target = { kind: 'image' as const, ...image };
  if (click.withPicker) void runPickerFlow([target], click.anchor);
  else if (click.stashed) {
    void runUnstash(
      target,
      t('toast.unstashedImage', { page: target.page + 1 }),
    );
  } else void runDirectStash(target);
}

/**
 * The button on a hovered work thumbnail: stash the whole work, or remove
 * the work item when it is already stashed. Shift opens the folder picker.
 */
export function handleThumbButtonClick(
  illustId: string,
  click: { stashed: boolean; withPicker: boolean; anchor: DOMRect | null },
): void {
  const target: StashTarget = { kind: 'work', illustId };
  if (click.withPicker) void runPickerFlow([target], click.anchor);
  else if (click.stashed) void runUnstash(target, t('toast.unstashedWork'));
  else void runDirectStash(target);
}

/** Right-click on an image button: choose this page or the whole work, and folders. */
export function handleImageButtonMenu(
  image: { illustId: string; page: number; pageless: boolean },
  anchor: DOMRect | null,
): void {
  void runPickerFlow(
    [
      { kind: 'image', ...image },
      { kind: 'work', illustId: image.illustId },
    ],
    anchor,
  );
}

/**
 * Right-click on a thumbnail button. While PBD previews a page of this work,
 * the menu offers that page as well as the whole work, and starts on the page.
 */
export function handleThumbButtonMenu(
  illustId: string,
  anchor: DOMRect | null,
  doc: Document = document,
): void {
  const work: StashTarget = { kind: 'work', illustId };
  const pbd = readPbdPreview(doc);
  if (pbd && pbd.illustId === illustId) {
    const image: StashTarget = {
      kind: 'image',
      illustId,
      page: pbd.page,
      pageless: pbd.pageless,
    };
    void runPickerFlow([image, work], anchor, { previewing: true });
    return;
  }
  void runPickerFlow([work], anchor);
}

/**
 * The button next to an author's follow button: stash the author, or
 * remove them when already stashed. Shift opens the folder picker.
 */
export function handleAuthorButtonClick(
  userId: string,
  click: { stashed: boolean; withPicker: boolean; anchor: DOMRect | null },
): void {
  const target: StashTarget = { kind: 'user', userId };
  if (click.withPicker) void runPickerFlow([target], click.anchor);
  else if (click.stashed) void runUnstash(target, t('toast.unstashedUser'));
  else void runDirectStash(target);
}

/** Right-click on the author button: choose folders or remove the author. */
export function handleAuthorButtonMenu(
  userId: string,
  anchor: DOMRect | null,
): void {
  void runPickerFlow([{ kind: 'user', userId }], anchor);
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
    void runPickerFlow([target], anchor);
    return;
  }

  void (async () => {
    try {
      const { snapshot, partial } = await getWorkSnapshot(target.illustId);
      if (partial || !snapshot.userId) {
        showToast(t('toast.noAuthor'), 'error');
        return;
      }
      await runPickerFlow([{ kind: 'user', userId: snapshot.userId }], anchor);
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
