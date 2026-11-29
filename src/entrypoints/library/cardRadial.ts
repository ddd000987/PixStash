import type {
  AddFromArchiveRequest,
  BatchMembershipsRequest,
  SetRatingRequest,
  UpdateMembershipsRequest,
} from '../../lib/messages';
import {
  holdPickerOpen,
  openPicker,
  toggleFolderSelection,
  type PickerTarget,
} from '../../lib/radial/picker';
import type { Point } from '../../lib/radial/radialGeometry';
import {
  openRadialMenu,
  type RadialChoice,
  type RadialMenuController,
  type RadialTarget,
} from '../../lib/radial/radialMenu';
import {
  UNSORTED_FOLDER_ID,
  type Folder,
  type Item,
  type Rating,
} from '../../lib/types';
import { blobToDataUrl } from '../../lib/bookmarkArchive';
import { db } from '../../lib/db';
import type { LibraryState, ToastAction } from './state.svelte';

export interface SingleCardTarget {
  kind: 'single';
  key: string;
  illustId?: string;
  name: string;
  label: string;
  exists: boolean;
  folderIds: string[];
  rating?: Rating;
}

export interface GroupCardTarget {
  kind: 'group';
  keys: string[];
  ownKeys: string[];
  archiveIllustIds: string[];
  name: string;
  label: string;
  exists: boolean;
  folderIds: string[];
  rating?: Rating;
}

export type CardTargetDescriptor = SingleCardTarget | GroupCardTarget;

export interface BuildCardTargetsInput {
  item: Item;
  selectedKeys: ReadonlySet<string>;
  isOwnItem: (key: string) => boolean;
  getFolderIds: (key: string) => readonly string[];
  getRating: (key: string) => Rating | undefined;
  itemLabel: (item: Item) => string;
  groupLabel: (count: number) => string;
  isArchiveView: boolean;
}

function workIllustIdFromKey(key: string): string | null {
  return key.startsWith('work:') && key.length > 5 ? key.slice(5) : null;
}

function intersectFolderIds(lists: readonly (readonly string[])[]): string[] {
  if (lists.length === 0) return [];
  const first = lists[0]!;
  if (first.length === 0) return [];
  const restSets = lists.slice(1).map((l) => new Set(l));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of first) {
    if (seen.has(id)) continue;
    if (restSets.every((s) => s.has(id))) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function commonRating(
  ratings: readonly (Rating | undefined)[],
): Rating | undefined {
  if (ratings.length === 0) return undefined;
  const first = ratings[0];
  if (first === undefined) return undefined;
  return ratings.every((r) => r === first) ? first : undefined;
}

/**
 * Pure builder for the radial menu / picker targets of a library card.
 * Returns [single] normally, or [single, group] when the card belongs to a
 * multi-selection of 2+ actionable items.
 */
export function buildCardTargets(
  input: BuildCardTargetsInput,
): CardTargetDescriptor[] {
  const {
    item,
    selectedKeys,
    isOwnItem,
    getFolderIds,
    getRating,
    itemLabel,
    groupLabel,
    isArchiveView,
  } = input;

  const singleExists = isOwnItem(item.key);
  const label = itemLabel(item);
  const single: SingleCardTarget = {
    kind: 'single',
    key: item.key,
    illustId: item.type === 'work' ? item.pixivId : undefined,
    name: label,
    label,
    exists: singleExists,
    folderIds: singleExists ? [...getFolderIds(item.key)] : [],
    rating: singleExists ? getRating(item.key) : undefined,
  };

  if (!selectedKeys.has(item.key) || selectedKeys.size < 2) {
    return [single];
  }

  const keys: string[] = [];
  const ownKeys: string[] = [];
  const archiveIllustIds: string[] = [];

  for (const key of selectedKeys) {
    if (isOwnItem(key)) {
      keys.push(key);
      ownKeys.push(key);
    } else if (isArchiveView) {
      const illustId = workIllustIdFromKey(key);
      if (illustId) {
        keys.push(key);
        archiveIllustIds.push(illustId);
      }
    }
  }

  if (keys.length < 2) {
    return [single];
  }

  const allInOwn = archiveIllustIds.length === 0;
  const groupFolderIds = allInOwn
    ? intersectFolderIds(ownKeys.map((k) => getFolderIds(k)))
    : [];
  const groupRating = allInOwn
    ? commonRating(ownKeys.map((k) => getRating(k)))
    : undefined;
  const gLabel = groupLabel(keys.length);

  const group: GroupCardTarget = {
    kind: 'group',
    keys,
    ownKeys,
    archiveIllustIds,
    name: gLabel,
    label: gLabel,
    exists: ownKeys.length > 0,
    folderIds: groupFolderIds,
    rating: groupRating,
  };

  return [single, group];
}

export type PlannedMutationRequest =
  | UpdateMembershipsRequest
  | BatchMembershipsRequest
  | AddFromArchiveRequest
  | SetRatingRequest;

export interface ActionPlan {
  requests: PlannedMutationRequest[];
  /** High-level effect used for toast phrasing. */
  effect:
    | 'noop'
    | 'added'
    | 'removed'
    | 'moved'
    | 'updated'
    | 'ratedAdded'
    | 'ratedExisting';
}

/**
 * Radial "move" mode: adding to a folder also takes the items out of `from`
 * (the folder being viewed), or out of every other folder when `from` is null.
 */
export interface MoveOptions {
  from: string | null;
}

/** Folder ids an item keeps after being moved into `folderId`. */
function applyMove(
  checked: Set<string>,
  folderId: string,
  move: MoveOptions,
): void {
  if (move.from === null) {
    for (const id of [...checked]) if (id !== folderId) checked.delete(id);
  } else if (move.from !== folderId) {
    checked.delete(move.from);
  }
}

/** Membership request that adds the group's own items to `folderId`. */
function groupAddRequest(
  keys: string[],
  folderId: string,
  move: MoveOptions | undefined,
): BatchMembershipsRequest {
  if (folderId === UNSORTED_FOLDER_ID || (move && move.from === null)) {
    return {
      type: 'batchMemberships',
      keys,
      add: [folderId],
      remove: [],
      removeOthers: true,
    };
  }
  return {
    type: 'batchMemberships',
    keys,
    add: [folderId],
    remove: move?.from && move.from !== folderId ? [move.from] : [],
  };
}

/**
 * Pure planner for choosing a single folder cell in the radial menu
 * (or after creating a new folder via `+ New`). Without `move` the item is
 * copied into the folder; choosing a folder it is already in removes it.
 */
export function planFolderChoice(
  target: CardTargetDescriptor,
  folderId: string,
  move?: MoveOptions,
): ActionPlan {
  if (target.kind === 'single') {
    if (!target.exists) {
      if (!target.illustId) return { requests: [], effect: 'noop' };
      return {
        requests: [
          {
            type: 'addFromArchive',
            folderId,
            illustIds: [target.illustId],
          },
        ],
        effect: 'added',
      };
    }

    if (
      folderId === UNSORTED_FOLDER_ID &&
      target.folderIds.length === 1 &&
      target.folderIds[0] === UNSORTED_FOLDER_ID
    ) {
      return { requests: [], effect: 'noop' };
    }

    const initialSet = new Set(target.folderIds);
    const checked = new Set(target.folderIds);
    toggleFolderSelection(checked, folderId);
    const adding = checked.has(folderId) && !initialSet.has(folderId);
    if (move && adding) applyMove(checked, folderId, move);

    const add = [...checked].filter((id) => !initialSet.has(id));
    const remove = target.folderIds.filter((id) => !checked.has(id));
    if (add.length === 0 && remove.length === 0) {
      return { requests: [], effect: 'noop' };
    }

    return {
      requests: [
        {
          type: 'updateMemberships',
          key: target.key,
          add,
          remove,
        },
      ],
      effect:
        folderId === UNSORTED_FOLDER_ID || (move && adding && remove.length > 0)
          ? 'moved'
          : add.includes(folderId)
            ? 'added'
            : 'removed',
    };
  }

  // Group target
  const allInFolder = target.folderIds.includes(folderId);
  if (allInFolder) {
    if (folderId === UNSORTED_FOLDER_ID || target.ownKeys.length === 0) {
      return { requests: [], effect: 'noop' };
    }
    return {
      requests: [
        {
          type: 'batchMemberships',
          keys: target.ownKeys,
          add: [],
          remove: [folderId],
        },
      ],
      effect: 'removed',
    };
  }

  const requests: PlannedMutationRequest[] = [];
  if (target.archiveIllustIds.length > 0) {
    requests.push({
      type: 'addFromArchive',
      folderId,
      illustIds: target.archiveIllustIds,
    });
  }
  if (target.ownKeys.length > 0) {
    requests.push(groupAddRequest(target.ownKeys, folderId, move));
  }
  if (requests.length === 0) return { requests: [], effect: 'noop' };
  return {
    requests,
    effect:
      folderId === UNSORTED_FOLDER_ID || (move && target.ownKeys.length > 0)
        ? 'moved'
        : 'added',
  };
}

/**
 * Pure planner for choosing a rating cell (folder + 1-5 stars) in the radial
 * menu. Never removes from the chosen folder; with `move`, adding to it also
 * takes the items out of the other folder(s) as in `planFolderChoice`.
 */
export function planRateChoice(
  target: CardTargetDescriptor,
  folderId: string,
  rating: Rating,
  move?: MoveOptions,
): ActionPlan {
  if (target.kind === 'single') {
    const requests: PlannedMutationRequest[] = [];
    let addedToFolder = false;

    if (!target.exists) {
      if (!target.illustId) return { requests: [], effect: 'noop' };
      requests.push({
        type: 'addFromArchive',
        folderId,
        illustIds: [target.illustId],
      });
      addedToFolder = true;
    } else if (!target.folderIds.includes(folderId)) {
      const kept = new Set(target.folderIds);
      if (folderId === UNSORTED_FOLDER_ID) kept.clear();
      if (move) applyMove(kept, folderId, move);
      const remove = target.folderIds.filter((id) => !kept.has(id));
      requests.push({
        type: 'updateMemberships',
        key: target.key,
        add: [folderId],
        remove,
      });
      addedToFolder = true;
    }

    requests.push({
      type: 'setRating',
      keys: [target.key],
      rating,
    });

    return {
      requests,
      effect: addedToFolder ? 'ratedAdded' : 'ratedExisting',
    };
  }

  // Group target
  const requests: PlannedMutationRequest[] = [];
  let addedToFolder = false;

  if (target.archiveIllustIds.length > 0) {
    requests.push({
      type: 'addFromArchive',
      folderId,
      illustIds: target.archiveIllustIds,
    });
    addedToFolder = true;
  }

  if (target.ownKeys.length > 0 && !target.folderIds.includes(folderId)) {
    requests.push(groupAddRequest(target.ownKeys, folderId, move));
    addedToFolder = true;
  }

  requests.push({
    type: 'setRating',
    keys: target.keys,
    rating,
  });

  return {
    requests,
    effect: addedToFolder ? 'ratedAdded' : 'ratedExisting',
  };
}

/**
 * Pure planner for saving a folder picker selection.
 */
export function planPickerChoice(
  target: CardTargetDescriptor,
  chosenFolderIds: readonly string[],
): ActionPlan {
  if (target.kind === 'single') {
    if (!target.exists) {
      if (!target.illustId || chosenFolderIds.length === 0) {
        return { requests: [], effect: 'noop' };
      }
      const requests: PlannedMutationRequest[] = [
        {
          type: 'addFromArchive',
          folderId: chosenFolderIds[0]!,
          illustIds: [target.illustId],
        },
      ];
      if (chosenFolderIds.length > 1) {
        requests.push({
          type: 'updateMemberships',
          key: target.key,
          add: chosenFolderIds.slice(1),
          remove: [],
        });
      }
      return { requests, effect: 'added' };
    }

    const initialSet = new Set(target.folderIds);
    const chosenSet = new Set(chosenFolderIds);
    const add = chosenFolderIds.filter((id) => !initialSet.has(id));
    const remove = target.folderIds.filter((id) => !chosenSet.has(id));
    if (add.length === 0 && remove.length === 0) {
      return { requests: [], effect: 'noop' };
    }
    return {
      requests: [
        {
          type: 'updateMemberships',
          key: target.key,
          add,
          remove,
        },
      ],
      effect: 'updated',
    };
  }

  // Group target
  const initialSet = new Set(target.folderIds);
  const chosenSet = new Set(chosenFolderIds);
  const add = chosenFolderIds.filter((id) => !initialSet.has(id));
  const remove = target.folderIds.filter(
    (id) => !chosenSet.has(id) && id !== UNSORTED_FOLDER_ID,
  );
  if (add.length === 0 && remove.length === 0) {
    return { requests: [], effect: 'noop' };
  }

  const requests: PlannedMutationRequest[] = [];
  if (add.includes(UNSORTED_FOLDER_ID)) {
    if (target.archiveIllustIds.length > 0) {
      requests.push({
        type: 'addFromArchive',
        folderId: UNSORTED_FOLDER_ID,
        illustIds: target.archiveIllustIds,
      });
    }
    if (target.ownKeys.length > 0) {
      requests.push({
        type: 'batchMemberships',
        keys: target.ownKeys,
        add: [UNSORTED_FOLDER_ID],
        remove: [],
        removeOthers: true,
      });
    }
    return { requests, effect: 'moved' };
  }

  if (target.archiveIllustIds.length > 0 && add.length > 0) {
    requests.push({
      type: 'addFromArchive',
      folderId: add[0]!,
      illustIds: target.archiveIllustIds,
    });
    if (add.length > 1) {
      requests.push({
        type: 'batchMemberships',
        keys: target.archiveIllustIds.map((id) => `work:${id}`),
        add: add.slice(1),
        remove: [],
      });
    }
  }
  if (target.ownKeys.length > 0) {
    requests.push({
      type: 'batchMemberships',
      keys: target.ownKeys,
      add,
      remove,
    });
  }
  return { requests, effect: 'updated' };
}

interface ItemUndoSnapshot {
  key: string;
  wasOwn: boolean;
  folderIds: string[];
  rating: Rating | null;
}

function snapshotForUndo(
  app: LibraryState,
  target: CardTargetDescriptor,
): ItemUndoSnapshot[] {
  const keys = target.kind === 'single' ? [target.key] : target.keys;
  return keys.map((key) => {
    const wasOwn = app.isOwnItem(key);
    return {
      key,
      wasOwn,
      folderIds: wasOwn ? [...(app.membershipIndex.byItem.get(key) ?? [])] : [],
      rating: wasOwn ? (app.ownItemByKey.get(key)?.rating ?? null) : null,
    };
  });
}

async function restoreSnapshots(
  app: LibraryState,
  snapshots: readonly ItemUndoSnapshot[],
  restoreRatings: boolean,
): Promise<void> {
  const toRemove = snapshots.filter((s) => !s.wasOwn).map((s) => s.key);
  if (toRemove.length > 0) {
    const res = await app.runRequest({ type: 'removeItems', keys: toRemove });
    if (!res) return;
  }

  for (const snap of snapshots) {
    if (!snap.wasOwn) continue;
    const currentFolders = app.membershipIndex.byItem.get(snap.key) ?? [];
    const currentSet = new Set(currentFolders);
    const prevSet = new Set(snap.folderIds);
    const add = snap.folderIds.filter((id) => !currentSet.has(id));
    const remove = currentFolders.filter((id) => !prevSet.has(id));
    if (add.length > 0 || remove.length > 0) {
      const res = await app.runRequest({
        type: 'updateMemberships',
        key: snap.key,
        add,
        remove,
      });
      if (!res) return;
    }
    if (restoreRatings) {
      const res = await app.runRequest({
        type: 'setRating',
        keys: [snap.key],
        rating: snap.rating,
      });
      if (!res) return;
    }
  }

  app.pushToast(app.tr('toast.undone'));
}

function buildTargetsForApp(
  app: LibraryState,
  item: Item,
): CardTargetDescriptor[] {
  return buildCardTargets({
    item,
    selectedKeys: app.selection.selected,
    isOwnItem: (key) => app.isOwnItem(key),
    getFolderIds: (key) => app.membershipIndex.byItem.get(key) ?? [],
    getRating: (key) => app.ownItemByKey.get(key)?.rating,
    itemLabel: (it) => app.itemTitle(it),
    groupLabel: (count) => app.tr('card.selectedItems', { count }),
    isArchiveView: app.view.kind === 'pixivBookmarks',
  });
}

function folderNameById(
  app: LibraryState,
  folderId: string,
  extraFolder?: Folder,
): string {
  if (extraFolder && extraFolder.id === folderId) {
    return app.folderDisplayName(extraFolder);
  }
  const found = app.folders.find((f) => f.id === folderId);
  return app.folderDisplayName(found);
}

async function executePlan(
  app: LibraryState,
  plan: ActionPlan,
): Promise<{ ok: boolean; changed: boolean }> {
  if (plan.requests.length === 0) return { ok: true, changed: false };
  let changed = false;
  for (const req of plan.requests) {
    const res = await app.runRequest(req);
    if (!res) return { ok: false, changed };
    if (req.type === 'updateMemberships') {
      const r = res as { added: string[]; removed: string[] };
      if (r.added.length > 0 || r.removed.length > 0) changed = true;
    } else if (req.type === 'batchMemberships') {
      const r = res as { added: number; removed: number };
      if (r.added > 0 || r.removed > 0) changed = true;
    } else {
      changed = true;
    }
  }
  return { ok: true, changed };
}

async function runRemoveTarget(
  app: LibraryState,
  target: CardTargetDescriptor,
): Promise<void> {
  const keys =
    target.kind === 'single'
      ? target.exists
        ? [target.key]
        : []
      : target.ownKeys;
  if (keys.length === 0) return;

  // Everything Undo needs, taken before the items are removed.
  const keySet = new Set(keys);
  const items = keys
    .map((k) => app.ownItemByKey.get(k))
    .filter((i): i is Item => i !== undefined);
  const memberships = app.folderItems.filter((m) => keySet.has(m.itemKey));
  const thumbs = await goneThumbDataUrls(items);

  const res = await app.runRequest({ type: 'removeItems', keys });
  if (!res) return;

  if (target.kind === 'single') {
    if (app.focusedKey === target.key) app.closeDetail();
  } else {
    app.clearSelection();
  }

  const undoAction: ToastAction = {
    label: app.tr('toast.action.undo'),
    onClick: () => {
      void (async () => {
        const restored = await app.runRequest({
          type: 'restoreItems',
          items,
          memberships,
          thumbs,
        });
        if (restored) app.pushToast(app.tr('toast.undone'));
      })();
    },
  };
  app.pushToast(
    app.tr('selection.deleted', { count: res.removed }),
    'info',
    6000,
    undoAction,
  );
}

/**
 * Cached thumbnails of gone items, which cannot be fetched again from Pixiv.
 * Other items get theirs back through the thumbnail queue.
 */
async function goneThumbDataUrls(
  items: readonly Item[],
): Promise<Record<string, string>> {
  const goneKeys = items
    .filter((i) => i.type !== 'user' && i.goneAt !== undefined)
    .map((i) => i.key);
  const out: Record<string, string> = {};
  if (goneKeys.length === 0) return out;
  try {
    const thumbs = await db.thumbs.bulkGet(goneKeys);
    for (const thumb of thumbs) {
      if (!thumb) continue;
      out[thumb.itemKey] = await blobToDataUrl(thumb.blob, thumb.mime);
    }
  } catch {
    // Undo still restores the items without these thumbnails.
  }
  return out;
}

/** Move options from the radial folder action setting and the open view. */
function radialMoveOptions(app: LibraryState): MoveOptions | undefined {
  if (app.settings.radialFolderAction !== 'move') return undefined;
  return { from: app.view.kind === 'folder' ? app.view.id : null };
}

async function applyFolderAction(
  app: LibraryState,
  target: CardTargetDescriptor,
  folderId: string,
  extraFolder?: Folder,
): Promise<void> {
  const plan = planFolderChoice(target, folderId, radialMoveOptions(app));
  if (plan.effect === 'noop') return;

  const undoSnaps = snapshotForUndo(app, target);
  const { ok, changed } = await executePlan(app, plan);
  if (!ok || !changed) return;

  const folderName = folderNameById(app, folderId, extraFolder);
  const undoAction: ToastAction = {
    label: app.tr('toast.action.undo'),
    onClick: () => {
      void restoreSnapshots(app, undoSnaps, false);
    },
  };

  if (target.kind === 'single') {
    const msg =
      plan.effect === 'added'
        ? app.tr('toast.saved', { label: target.label, folder: folderName })
        : plan.effect === 'moved'
          ? app.tr('toast.moved', { label: target.label, folder: folderName })
          : app.tr('toast.updated', { label: target.label });
    app.pushToast(msg, 'info', 4000, undoAction);
    return;
  }

  const count = target.keys.length;
  const msg =
    plan.effect === 'removed'
      ? app.tr('selection.removedFromFolder', { count, folder: folderName })
      : plan.effect === 'moved'
        ? app.tr('sidebar.toastMovedToFolder', { count, folder: folderName })
        : app.tr('sidebar.toastAddedToFolder', { count, folder: folderName });
  app.pushToast(msg, 'info', 4000, undoAction);
}

async function applyRateAction(
  app: LibraryState,
  target: CardTargetDescriptor,
  folderId: string,
  rating: Rating,
): Promise<void> {
  const move = radialMoveOptions(app);
  const plan = planRateChoice(target, folderId, rating, move);
  const moved = move !== undefined && plan.effect === 'ratedAdded';
  if (plan.effect === 'noop') return;

  const undoSnaps = snapshotForUndo(app, target);
  const { ok } = await executePlan(app, plan);
  if (!ok) return;

  const folderName = folderNameById(app, folderId);
  const ratingText = app.tr(`rating.n${rating}`);
  const undoAction: ToastAction = {
    label: app.tr('toast.action.undo'),
    onClick: () => {
      void restoreSnapshots(app, undoSnaps, true);
    },
  };

  let baseMsg: string;
  if (target.kind === 'single') {
    baseMsg =
      plan.effect === 'ratedAdded'
        ? app.tr(moved ? 'toast.moved' : 'toast.saved', {
            label: target.label,
            folder: folderName,
          })
        : app.tr('toast.alreadyIn', {
            label: target.label,
            folder: folderName,
          });
  } else {
    baseMsg = app.tr(
      moved ? 'sidebar.toastMovedToFolder' : 'sidebar.toastAddedToFolder',
      { count: target.keys.length, folder: folderName },
    );
  }

  app.pushToast(
    app.tr('toast.withRating', { message: baseMsg, rating: ratingText }),
    'info',
    4000,
    undoAction,
  );
}

/**
 * Opens the folder picker for a library card (and its multi-selection, if any).
 */
export async function openCardPicker(
  app: LibraryState,
  item: Item,
  anchor: DOMRect | null,
  opts: { initialTarget?: number; categoryFilter?: string | null } = {},
): Promise<void> {
  app.preview.hide();
  const targets = buildTargetsForApp(app, item);
  const releaseHold = holdPickerOpen();

  try {
    const pickerTargets: PickerTarget[] = targets.map((t) => ({
      name: t.name,
      label: t.label,
      initialFolderIds: t.folderIds,
      exists: t.exists,
    }));

    const pickedPromise = openPicker({
      anchor,
      targets: pickerTargets,
      initialTarget: opts.initialTarget ?? 0,
      categoryFilter: opts.categoryFilter,
    });
    releaseHold();
    const picked = await pickedPromise;
    if (!picked) return;

    const chosen = targets[picked.targetIndex];
    if (!chosen) return;

    if (picked.unstash) {
      await runRemoveTarget(app, chosen);
      return;
    }

    const plan = planPickerChoice(chosen, picked.folderIds);
    if (plan.effect === 'noop') return;

    const undoSnaps = snapshotForUndo(app, chosen);
    const { ok, changed } = await executePlan(app, plan);
    if (!ok || !changed) return;

    const undoAction: ToastAction = {
      label: app.tr('toast.action.undo'),
      onClick: () => {
        void restoreSnapshots(app, undoSnaps, false);
      },
    };
    const msg =
      chosen.kind === 'single'
        ? app.tr('toast.updated', { label: chosen.label })
        : app.tr('toast.updated', { label: chosen.label });
    app.pushToast(msg, 'info', 4000, undoAction);
  } finally {
    releaseHold();
  }
}

/**
 * Opens the shared radial menu for a library card at `center`.
 */
export function openCardRadialMenu(
  app: LibraryState,
  item: Item,
  center: Point,
): RadialMenuController {
  app.preview.hide();
  const targets = buildTargetsForApp(app, item);
  const radialTargets: RadialTarget[] = targets.map((t) => ({
    name: t.name,
    label: t.label,
    exists: t.exists,
    folderIds: t.folderIds,
    rating: t.rating,
  }));

  const handleChoice = async (choice: RadialChoice): Promise<void> => {
    const target = targets[choice.targetIndex];
    if (!target) return;

    if (choice.kind === 'picker') {
      const anchor = new DOMRect(center.x, center.y, 0, 0);
      await openCardPicker(app, item, anchor, {
        initialTarget: choice.targetIndex,
        categoryFilter: choice.categoryId,
      });
      return;
    }

    if (choice.kind === 'remove') {
      await runRemoveTarget(app, target);
      return;
    }

    if (choice.kind === 'rate') {
      await applyRateAction(app, target, choice.folderId, choice.rating);
      return;
    }

    if (choice.kind === 'newFolder') {
      const res = await app.runRequest({
        type: 'createFolder',
        name: choice.name,
        categoryId: choice.categoryId,
      });
      if (!res) return;
      await applyFolderAction(app, target, res.folder.id, res.folder);
      return;
    }

    await applyFolderAction(app, target, choice.folderId);
  };

  return openRadialMenu({
    center,
    targets: radialTargets,
    initialTarget: 0,
    folders: app.folders,
    categories: app.categories,
    onChoose: (choice) => {
      void handleChoice(choice);
    },
  });
}
