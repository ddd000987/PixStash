// Message API between content scripts / extension pages and the background worker.
// The background worker is the only writer to the database (docs/SPEC.md section 4).

import type { WorkPageInfo } from './pixiv/api';
import type { UgoiraMeta } from './pixiv/ugoira';
import type {
  Category,
  Folder,
  Follow,
  Item,
  UserSnapshot,
  WorkSnapshot,
} from './types';

/** `error` is a stable code; `message` is optional free text (e.g. from Pixiv). */
export type ErrorResult = { ok: false; error: string; message?: string };

export type OkResult = { ok: true } | ErrorResult;

/** An item to stash, without fields the background assigns. */
export type NewItem = Item extends infer I
  ? I extends Item
    ? Omit<I, 'addedAt'>
    : never
  : never;

export interface WorkStashState {
  work: boolean;
  /** Sorted 0-based page indices stashed as image items. */
  pages: number[];
  /** Max snapshot.pageCount among this work's items, 0 if unknown. */
  pageCount: number;
}

export interface StashRequest {
  type: 'stash';
  item: NewItem;
  /** Folders to add the item to. Existing memberships are kept. */
  folderIds: string[];
}

export type StashResult =
  | {
      ok: true;
      /** 'created': new item. 'existing': item was already stashed. */
      status: 'created' | 'existing';
      key: string;
      /** Folder ids that gained a new membership in this call. */
      addedFolderIds: string[];
      /** Memberships that existed before and were removed by this call
       *  (Unsorted is dropped once the item is in any other folder). */
      removedFolderIds: string[];
      /** All folder ids the item belongs to after this call. */
      folderIds: string[];
    }
  | ErrorResult;

export interface GetStashStateRequest {
  type: 'getStashState';
  illustIds: string[];
}

export type GetStashStateResult =
  | { ok: true; states: Record<string, WorkStashState> }
  | ErrorResult;

export interface GetItemStateRequest {
  type: 'getItemState';
  key: string;
}

export type GetItemStateResult =
  | { ok: true; exists: boolean; folderIds: string[] }
  | ErrorResult;

export interface ListFoldersRequest {
  type: 'listFolders';
}

export type ListFoldersResult =
  | { ok: true; folders: Folder[]; categories: Category[] }
  | ErrorResult;

export interface CreateFolderRequest {
  type: 'createFolder';
  name: string;
  categoryId: string | null;
}

export type CreateFolderResult = { ok: true; folder: Folder } | ErrorResult;

export interface UpdateMembershipsRequest {
  type: 'updateMemberships';
  key: string;
  add: string[];
  remove: string[];
}

export type UpdateMembershipsResult =
  | { ok: true; added: string[]; removed: string[] }
  | ErrorResult;

export interface RemoveItemsRequest {
  type: 'removeItems';
  keys: string[];
}

export type RemoveItemsResult = { ok: true; removed: number } | ErrorResult;

// ---- Library page: categories -------------------------------------------

export interface CreateCategoryRequest {
  type: 'createCategory';
  name: string;
}

export type CreateCategoryResult =
  | { ok: true; category: Category }
  | ErrorResult;

export interface RenameCategoryRequest {
  type: 'renameCategory';
  id: string;
  name: string;
}

/** Folders of the category move to "no category". */
export interface DeleteCategoryRequest {
  type: 'deleteCategory';
  id: string;
}

/** `ids` must be a permutation of all category ids. */
export interface ReorderCategoriesRequest {
  type: 'reorderCategories';
  ids: string[];
}

// ---- Library page: folders ----------------------------------------------

export interface RenameFolderRequest {
  type: 'renameFolder';
  id: string;
  name: string;
}

/** Removes the folder and its memberships; items stay. */
export interface DeleteFolderRequest {
  type: 'deleteFolder';
  id: string;
}

/**
 * Sets the full ordered folder list of one category (null = no category).
 * Folders listed here that live in another category move into it. Every
 * folder currently in the target category must be listed. The built-in
 * Unsorted folder can never be listed.
 */
export interface ArrangeFoldersRequest {
  type: 'arrangeFolders';
  categoryId: string | null;
  folderIds: string[];
}

// ---- Library page: items ------------------------------------------------

export interface BatchMembershipsRequest {
  type: 'batchMemberships';
  keys: string[];
  add: string[];
  remove: string[];
  /** Also remove every membership of these items that is not in `add`. */
  removeOthers?: boolean;
}

export type BatchMembershipsResult =
  | { ok: true; added: number; removed: number }
  | ErrorResult;

export interface UpdateNoteRequest {
  type: 'updateNote';
  key: string;
  /** Trimmed by the background; empty removes the note. */
  note: string;
}

export interface RefreshItemRequest {
  type: 'refreshItem';
  key: string;
}

export type RefreshItemResult = { ok: true; item: Item } | ErrorResult;

export interface RefreshItemsRequest {
  type: 'refreshItems';
  /** At most 200 keys. */
  keys: string[];
}

export type RefreshItemsResult =
  | { ok: true; refreshed: number; failed: number }
  | ErrorResult;

// ---- Thumbnail cache ----------------------------------------------------

export interface CacheMissingThumbsRequest {
  type: 'cacheMissingThumbs';
}

export type CacheMissingThumbsResult =
  | { ok: true; queued: number }
  | ErrorResult;

export interface ClearThumbCacheRequest {
  type: 'clearThumbCache';
}

export type ClearThumbCacheResult = { ok: true; removed: number } | ErrorResult;

export interface GetThumbQueueStatusRequest {
  type: 'getThumbQueueStatus';
}

export type GetThumbQueueStatusResult =
  | { ok: true; pending: number }
  | ErrorResult;

// ---- Import -------------------------------------------------------------

/**
 * Sent by the library page after it ran applyImport() itself (see
 * src/lib/backup/types.ts). The background broadcasts dbChanged and queues
 * missing thumbnails when caching is on.
 */
export interface ImportAppliedRequest {
  type: 'importApplied';
  /** Keys of items that were added or changed. */
  keys: string[];
  /** The whole library was replaced: every cached stash state is stale. */
  replaced?: boolean;
}

// ---- Following (docs/SPEC.md section 8) ---------------------------------

/** A work from a followed user's work list, not necessarily stashed. */
export interface FeedWork {
  illustId: string;
  /** From /ajax/user/{id}/profile/illusts; thumbUrl is Pixiv's square thumb. */
  snapshot: WorkSnapshot;
}

export interface GetFollowStateRequest {
  type: 'getFollowState';
  userId: string;
}

export type GetFollowStateResult =
  | { ok: true; following: boolean }
  | ErrorResult;

/**
 * Adds the user to the follow list. Without `snapshot` the background fetches
 * it. When newly created, the background also fetches the newest work id as
 * `lastSeenWorkId` (not awaited). An existing follow is returned unchanged.
 */
export interface FollowUserRequest {
  type: 'followUser';
  userId: string;
  snapshot?: UserSnapshot;
}

export type FollowUserResult =
  | { ok: true; follow: Follow; created: boolean }
  | ErrorResult;

export interface UnfollowUserRequest {
  type: 'unfollowUser';
  userId: string;
}

/** `removed` is the deleted record (for undo), null when not followed. */
export type UnfollowUserResult =
  | { ok: true; removed: Follow | null }
  | ErrorResult;

/** Puts a removed follow record back as is (undo of unfollow). */
export interface RestoreFollowRequest {
  type: 'restoreFollow';
  follow: Follow;
}

/**
 * Checks one followed user. Sets lastCheckedAt; sets lastSeenWorkId to the
 * newest id when it was missing (then nothing is new).
 */
export interface CheckFollowRequest {
  type: 'checkFollow';
  userId: string;
}

export type CheckFollowResult =
  | {
      ok: true;
      follow: Follow;
      /** All illust + manga ids, newest first. */
      workIds: string[];
      /** Ids newer than lastSeenWorkId (before this call), newest first. */
      newWorkIds: string[];
      /** Details of the newest new works, at most 48, newest first. */
      works: FeedWork[];
    }
  | ErrorResult;

/** Details of up to 48 works of one user (for the per-user view). */
export interface FetchFeedWorksRequest {
  type: 'fetchFeedWorks';
  userId: string;
  ids: string[];
}

export type FetchFeedWorksResult =
  | { ok: true; works: FeedWork[] }
  | ErrorResult;

export interface GetUgoiraMetaRequest {
  type: 'getUgoiraMeta';
  illustId: string;
}

export type GetUgoiraMetaResult =
  | { ok: true; meta: UgoiraMeta }
  | ErrorResult;

/** Page list for the hover preview (docs/SPEC.md section 7). */
export interface GetWorkPagesRequest {
  type: 'getWorkPages';
  illustId: string;
}

export type GetWorkPagesResult =
  | { ok: true; pages: WorkPageInfo[] }
  | ErrorResult;

/** Opens the library page, or focuses it when already open. */
export interface OpenLibraryRequest {
  type: 'openLibrary';
}

/** userId -> newest seen work id. lastSeenWorkId never moves backwards. */
export interface MarkFollowsSeenRequest {
  type: 'markFollowsSeen';
  seen: Record<string, string>;
}

/** All requests the background handles, mapped to their response type. */
export interface RequestMap {
  stash: { request: StashRequest; response: StashResult };
  getStashState: {
    request: GetStashStateRequest;
    response: GetStashStateResult;
  };
  getItemState: { request: GetItemStateRequest; response: GetItemStateResult };
  listFolders: { request: ListFoldersRequest; response: ListFoldersResult };
  createFolder: { request: CreateFolderRequest; response: CreateFolderResult };
  updateMemberships: {
    request: UpdateMembershipsRequest;
    response: UpdateMembershipsResult;
  };
  removeItems: { request: RemoveItemsRequest; response: RemoveItemsResult };
  createCategory: {
    request: CreateCategoryRequest;
    response: CreateCategoryResult;
  };
  renameCategory: { request: RenameCategoryRequest; response: OkResult };
  deleteCategory: { request: DeleteCategoryRequest; response: OkResult };
  reorderCategories: { request: ReorderCategoriesRequest; response: OkResult };
  renameFolder: { request: RenameFolderRequest; response: OkResult };
  deleteFolder: { request: DeleteFolderRequest; response: OkResult };
  arrangeFolders: { request: ArrangeFoldersRequest; response: OkResult };
  batchMemberships: {
    request: BatchMembershipsRequest;
    response: BatchMembershipsResult;
  };
  updateNote: { request: UpdateNoteRequest; response: OkResult };
  refreshItem: { request: RefreshItemRequest; response: RefreshItemResult };
  refreshItems: { request: RefreshItemsRequest; response: RefreshItemsResult };
  cacheMissingThumbs: {
    request: CacheMissingThumbsRequest;
    response: CacheMissingThumbsResult;
  };
  clearThumbCache: {
    request: ClearThumbCacheRequest;
    response: ClearThumbCacheResult;
  };
  getThumbQueueStatus: {
    request: GetThumbQueueStatusRequest;
    response: GetThumbQueueStatusResult;
  };
  importApplied: { request: ImportAppliedRequest; response: OkResult };
  getFollowState: {
    request: GetFollowStateRequest;
    response: GetFollowStateResult;
  };
  followUser: { request: FollowUserRequest; response: FollowUserResult };
  unfollowUser: { request: UnfollowUserRequest; response: UnfollowUserResult };
  restoreFollow: { request: RestoreFollowRequest; response: OkResult };
  checkFollow: { request: CheckFollowRequest; response: CheckFollowResult };
  fetchFeedWorks: {
    request: FetchFeedWorksRequest;
    response: FetchFeedWorksResult;
  };
  getUgoiraMeta: {
    request: GetUgoiraMetaRequest;
    response: GetUgoiraMetaResult;
  };
  getWorkPages: { request: GetWorkPagesRequest; response: GetWorkPagesResult };
  markFollowsSeen: { request: MarkFollowsSeenRequest; response: OkResult };
  openLibrary: { request: OpenLibraryRequest; response: OkResult };
}

export type RequestType = keyof RequestMap;
export type AnyRequest = RequestMap[RequestType]['request'];
export type AnyResponse = RequestMap[RequestType]['response'];

/** Broadcast from the background after every database write. */
export interface DbChangedMessage {
  type: 'dbChanged';
  keys: string[];
  foldersChanged?: boolean;
  /** Everything may have changed (library replaced); ignore `keys`. */
  all?: boolean;
}

export function isRequest(msg: unknown): msg is AnyRequest {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    typeof (msg as { type?: unknown }).type === 'string' &&
    (msg as { type: string }).type in REQUEST_TYPES
  );
}

const REQUEST_TYPES: Record<RequestType, true> = {
  stash: true,
  getStashState: true,
  getItemState: true,
  listFolders: true,
  createFolder: true,
  updateMemberships: true,
  removeItems: true,
  createCategory: true,
  renameCategory: true,
  deleteCategory: true,
  reorderCategories: true,
  renameFolder: true,
  deleteFolder: true,
  arrangeFolders: true,
  batchMemberships: true,
  updateNote: true,
  refreshItem: true,
  refreshItems: true,
  cacheMissingThumbs: true,
  clearThumbCache: true,
  getThumbQueueStatus: true,
  importApplied: true,
  getFollowState: true,
  followUser: true,
  unfollowUser: true,
  restoreFollow: true,
  checkFollow: true,
  fetchFeedWorks: true,
  getUgoiraMeta: true,
  getWorkPages: true,
  markFollowsSeen: true,
  openLibrary: true,
};

// ---- Background -> pixiv.net content script ------------------------------

/**
 * Fallback when the service worker cannot fetch Pixiv metadata itself: the
 * background asks an open pixiv.net tab to fetch it (same origin, cookies).
 * Not part of RequestMap: the content script handles it, not the background.
 */
export interface FetchSnapshotInTabMessage {
  type: 'fetchSnapshotInTab';
  kind: 'work' | 'image' | 'user';
  /** illustId or userId */
  id: string;
  /** Required for kind 'image'. */
  page?: number;
}

export type FetchSnapshotInTabResult = { ok: true; item: NewItem } | ErrorResult;

/**
 * Fallback for feed requests: GET a Pixiv ajax URL from an open pixiv.net
 * tab. The content script only accepts URLs starting with
 * `https://www.pixiv.net/ajax/` and returns the parsed `body` of the
 * response.
 */
export interface FetchJsonInTabMessage {
  type: 'fetchJsonInTab';
  url: string;
}

export type FetchJsonInTabResult = { ok: true; body: unknown } | ErrorResult;

export async function sendRequest<R extends AnyRequest>(
  request: R,
): Promise<RequestMap[R['type']]['response']> {
  return browser.runtime.sendMessage(request);
}
