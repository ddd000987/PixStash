import { t } from '../lib/i18n';
import { sendRequest, type NewItem } from '../lib/messages';
import {
  itemKey,
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
  type Rating,
} from '../lib/types';
import { readPbdPreview } from './pbd';
import {
  holdPickerOpen,
  isPickerOpen,
  openPicker,
  toggleFolderSelection,
} from '../lib/radial/picker';
import type { Point } from '../lib/radial/radialGeometry';
import {
  isRadialMenuOpen,
  openRadialMenu,
  type RadialChoice,
  type RadialMenuController,
} from '../lib/radial/radialMenu';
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
import type { RadialFolderAction } from '../lib/settings';

// Pixiv pages have no open folder, so "move" keeps only the chosen folder.
let radialFolderAction: RadialFolderAction = 'copy';

export function setRadialFolderAction(action: RadialFolderAction): void {
  radialFolderAction = action;
}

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
  restoreRating?: { previous: Rating | null },
): Promise<void> {
  try {
    if (created) {
      const res = await sendRequest({ type: 'removeItems', keys: [key] });
      if (!res.ok) {
        showErrorToast(res.error);
        return;
      }
    } else {
      if (added.length > 0 || removed.length > 0) {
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
      if (restoreRating) {
        const res = await sendRequest({
          type: 'setRating',
          keys: [key],
          rating: restoreRating.previous,
        });
        if (!res.ok) {
          showErrorToast(res.error);
          return;
        }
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
            void undoAction(
              key,
              true,
              res.addedFolderIds,
              res.removedFolderIds,
            );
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
  /** Show only folders in this category (null = No category). */
  categoryFilter?: string | null;
}

export interface RadialGestureSession {
  open: (point: Point) => void;
  move: (point: Point) => void;
  release: (point: Point | null) => void;
  cancel: () => void;
}

export function isStashMenuOpen(): boolean {
  return isPickerOpen() || isRadialMenuOpen();
}

async function applyFolderSelection(opts: {
  target: StashTarget;
  key: string;
  prepared: PreparedItem;
  exists: boolean;
  initialFolderIds: string[];
  chosenFolderIds: string[];
  /** Set when the radial menu moved the item into this folder. */
  movedTo?: string;
}): Promise<void> {
  const {
    target,
    key,
    prepared,
    exists,
    initialFolderIds,
    chosenFolderIds,
    movedTo,
  } = opts;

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
      folderIds: chosenFolderIds,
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

    if (chosenFolderIds.length === 0) {
      showToast(
        t('toast.savedNoFolder', { label: prepared.label }),
        'success',
        { actions },
      );
    } else {
      const folder = await resolveFolderNames(chosenFolderIds);
      showToast(
        t('toast.saved', { label: prepared.label, folder }),
        prepared.partial && created ? 'info' : 'success',
        { actions },
      );
    }
    return;
  }

  const initialSet = new Set(initialFolderIds);
  const checkedSet = new Set(chosenFolderIds);
  const add = chosenFolderIds.filter((id) => !initialSet.has(id));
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
  const message = movedTo
    ? t('toast.moved', {
        label: prepared.label,
        folder: await resolveFolderNames([movedTo]),
      })
    : t('toast.updated', { label: prepared.label });
  showToast(message, 'success', { actions });
}

async function applyRateSelection(opts: {
  target: StashTarget;
  key: string;
  prepared: PreparedItem;
  exists: boolean;
  initialFolderIds: string[];
  previousRating: Rating | null;
  folderId: string;
  rating: Rating;
  move: boolean;
}): Promise<void> {
  const {
    target,
    key,
    prepared,
    exists,
    initialFolderIds,
    previousRating,
    folderId,
    rating,
    move,
  } = opts;

  const changeFolderAction: ToastAction = {
    label: t('toast.action.changeFolder'),
    onClick: () => {
      void runPickerFlow([target], null);
    },
  };

  let created = false;
  let added: string[] = [];
  let removed: string[] = [];
  let baseMessage: string;
  let toastKind: 'success' | 'info' = 'success';

  if (!exists) {
    const stashRes = await sendRequest({
      type: 'stash',
      item: prepared.item,
      folderIds: [folderId],
    });
    if (!stashRes.ok) {
      showErrorToast(stashRes.error);
      return;
    }
    created = stashRes.status === 'created';
    added = stashRes.addedFolderIds;
    removed = stashRes.removedFolderIds;
    const folder = await resolveFolderNames([folderId]);
    baseMessage = t('toast.saved', { label: prepared.label, folder });
    if (prepared.partial && created) toastKind = 'info';
  } else if (!initialFolderIds.includes(folderId)) {
    const updateRes = await sendRequest({
      type: 'updateMemberships',
      key,
      add: [folderId],
      remove: move ? initialFolderIds : [],
    });
    if (!updateRes.ok) {
      showErrorToast(updateRes.error);
      return;
    }
    added = updateRes.added;
    removed = updateRes.removed;
    const folder = await resolveFolderNames([folderId]);
    baseMessage = t(move ? 'toast.moved' : 'toast.saved', {
      label: prepared.label,
      folder,
    });
  } else {
    const folder = await resolveFolderNames([folderId]);
    baseMessage = t('toast.alreadyIn', { label: prepared.label, folder });
  }

  const rateRes = await sendRequest({
    type: 'setRating',
    keys: [key],
    rating,
  });
  if (!rateRes.ok) {
    showErrorToast(rateRes.error);
    return;
  }

  const actions: ToastAction[] = [
    {
      label: t('toast.action.undo'),
      onClick: () => {
        void undoAction(
          key,
          created,
          added,
          removed,
          created ? undefined : { previous: previousRating },
        );
      },
    },
    changeFolderAction,
  ];
  showToast(
    t('toast.withRating', {
      message: baseMessage,
      rating: t(`rating.n${rating}`),
    }),
    toastKind,
    { actions },
  );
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
  const releaseHold = holdPickerOpen();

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

    const pickedPromise = openPicker({
      anchor,
      initialTarget: flow.initialTarget,
      categoryFilter: flow.categoryFilter,
      targets: loaded.map(({ prepared, stateRes }, index) => ({
        name: targetName(targets[index]!, Boolean(flow.previewing)),
        label: prepared.label,
        initialFolderIds: stateRes.ok ? stateRes.folderIds : [],
        exists: stateRes.ok && stateRes.exists,
      })),
    });
    // openPicker has mounted the panel, which now keeps the picker open.
    releaseHold();
    const picked = await pickedPromise;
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

    await applyFolderSelection({
      target,
      key,
      prepared,
      exists: stateRes.exists,
      initialFolderIds: stateRes.folderIds,
      chosenFolderIds: picked.folderIds,
    });
  } catch (err) {
    showErrorToast(err);
  } finally {
    releaseHold();
    for (const k of keys) inFlight.delete(k);
  }
}

interface RadialFlowData {
  folders: Folder[];
  categories: Category[];
  loaded: {
    prepared: PreparedItem;
    exists: boolean;
    folderIds: string[];
    rating?: Rating;
  }[];
}

/**
 * Starts loading folders, categories and target states on press, and opens the
 * radial menu once both the hold/drag trigger fires and the data has arrived.
 */
function startRadialFlow(
  targets: StashTarget[],
  flow: { initialTarget?: number; previewing?: boolean } = {},
): RadialGestureSession {
  const keys = targets.map(targetKey);
  let cancelled = false;
  let openRequested = false;
  let openPoint: Point | null = null;
  let lastPoint: Point | null = null;
  let releasePending = false;
  let releasePoint: Point | null = null;
  let readyData: RadialFlowData | null = null;
  let menu: RadialMenuController | null = null;

  const handleChoice = async (
    choice: RadialChoice,
    data: RadialFlowData,
    center: Point,
  ): Promise<void> => {
    const target = targets[choice.targetIndex];
    const key = keys[choice.targetIndex];
    const entry = data.loaded[choice.targetIndex];
    if (!target || !key || !entry) return;

    if (choice.kind === 'picker') {
      const anchor = new DOMRect(center.x, center.y, 0, 0);
      await runPickerFlow(targets, anchor, {
        initialTarget: choice.targetIndex,
        previewing: flow.previewing,
        categoryFilter: choice.categoryId,
      });
      return;
    }

    if (choice.kind === 'remove') {
      await runUnstash(target, unstashedMessage(target));
      return;
    }

    if (inFlight.has(key)) return;
    inFlight.add(key);

    try {
      if (choice.kind === 'rate') {
        await applyRateSelection({
          target,
          key,
          prepared: entry.prepared,
          exists: entry.exists,
          initialFolderIds: entry.folderIds,
          previousRating: entry.rating ?? null,
          folderId: choice.folderId,
          rating: choice.rating,
          move: radialFolderAction === 'move',
        });
        return;
      }

      let folderId: string;
      if (choice.kind === 'newFolder') {
        const res = await sendRequest({
          type: 'createFolder',
          name: choice.name,
          categoryId: choice.categoryId,
        });
        if (!res.ok) {
          const errKey = `picker.error.${res.error}`;
          const localized = t(errKey);
          showToast(localized === errKey ? res.error : localized, 'error');
          return;
        }
        folderId = res.folder.id;
      } else {
        folderId = choice.folderId;
      }

      let chosenFolderIds: string[];
      let movedTo: string | undefined;
      if (!entry.exists) {
        chosenFolderIds = [folderId];
      } else {
        const checked = new Set(entry.folderIds);
        toggleFolderSelection(checked, folderId);
        if (
          radialFolderAction === 'move' &&
          checked.has(folderId) &&
          !entry.folderIds.includes(folderId)
        ) {
          movedTo = folderId;
          chosenFolderIds = [folderId];
        } else {
          chosenFolderIds = [...checked];
        }
      }

      await applyFolderSelection({
        target,
        key,
        prepared: entry.prepared,
        exists: entry.exists,
        initialFolderIds: entry.folderIds,
        chosenFolderIds,
        movedTo,
      });
    } catch (err) {
      showErrorToast(err);
    } finally {
      inFlight.delete(key);
    }
  };

  const tryOpen = () => {
    if (cancelled || !openRequested || !openPoint || !readyData || menu) return;
    if (keys.some((k) => inFlight.has(k))) return;

    const data = readyData;
    const center = openPoint;
    menu = openRadialMenu({
      center,
      initialTarget: flow.initialTarget,
      folders: data.folders,
      categories: data.categories,
      targets: data.loaded.map((entry, index) => ({
        name: targetName(targets[index]!, Boolean(flow.previewing)),
        label: entry.prepared.label,
        exists: entry.exists,
        folderIds: entry.folderIds,
        rating: entry.rating,
      })),
      onChoose: (choice) => {
        void handleChoice(choice, data, center);
      },
    });

    if (lastPoint) {
      menu.move(lastPoint);
    }
    if (releasePending) {
      releasePending = false;
      menu.release(releasePoint);
    }
  };

  void (async () => {
    try {
      const [foldersRes, loaded] = await Promise.all([
        sendRequest({ type: 'listFolders' }),
        Promise.all(
          targets.map(async (target, index) => {
            const [prepared, stateRes] = await Promise.all([
              prepareItem(target),
              sendRequest({ type: 'getItemState', key: keys[index]! }),
            ]);
            return { prepared, stateRes };
          }),
        ),
      ]);

      if (cancelled) return;
      if (!foldersRes.ok) {
        if (openRequested) showErrorToast(foldersRes.error);
        return;
      }
      const failed = loaded.find((l) => !l.stateRes.ok);
      if (failed && !failed.stateRes.ok) {
        if (openRequested) showErrorToast(failed.stateRes.error);
        return;
      }

      readyData = {
        folders: foldersRes.folders,
        categories: foldersRes.categories,
        loaded: loaded.map(({ prepared, stateRes }) => ({
          prepared,
          exists: stateRes.ok && stateRes.exists,
          folderIds: stateRes.ok ? stateRes.folderIds : [],
          rating: stateRes.ok ? stateRes.rating : undefined,
        })),
      };
      tryOpen();
    } catch (err) {
      if (!cancelled && openRequested) showErrorToast(err);
    }
  })();

  return {
    open(point) {
      if (cancelled) return;
      openRequested = true;
      openPoint = point;
      tryOpen();
    },
    move(point) {
      if (cancelled) return;
      lastPoint = point;
      menu?.move(point);
    },
    release(point) {
      if (cancelled) return;
      if (menu) {
        menu.release(point);
        return;
      }
      if (point === null) {
        cancelled = true;
        return;
      }
      if (openRequested) {
        releasePending = true;
        releasePoint = point;
      } else {
        cancelled = true;
      }
    },
    cancel() {
      cancelled = true;
      menu?.close();
      menu = null;
    },
  };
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

/** Press-hold/drag on an image button: radial menu for this page or the whole work. */
export function handleImageButtonRadial(image: {
  illustId: string;
  page: number;
  pageless: boolean;
}): RadialGestureSession {
  return startRadialFlow([
    { kind: 'image', ...image },
    { kind: 'work', illustId: image.illustId },
  ]);
}

/**
 * Press-hold/drag on a thumbnail button. While PBD previews a page of this work,
 * the radial menu offers that page as well as the whole work, starting on the page.
 */
export function handleThumbButtonRadial(
  illustId: string,
  doc: Document = document,
): RadialGestureSession {
  const work: StashTarget = { kind: 'work', illustId };
  const pbd = readPbdPreview(doc);
  if (pbd && pbd.illustId === illustId) {
    const image: StashTarget = {
      kind: 'image',
      illustId,
      page: pbd.page,
      pageless: pbd.pageless,
    };
    return startRadialFlow([image, work], { previewing: true });
  }
  return startRadialFlow([work]);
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

/** Press-hold/drag on the author button: radial menu for the author. */
export function handleAuthorButtonRadial(userId: string): RadialGestureSession {
  return startRadialFlow([{ kind: 'user', userId }]);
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
