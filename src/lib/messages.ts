// Message API between content scripts / extension pages and the background worker.
// The background worker is the only writer to the database (docs/SPEC.md section 4).

import type {
  ArchiveLastScan,
  ArchiveScanMode,
  ArchiveScanPhase,
  ArchiveScanResult,
} from './bookmarkArchive';
import type { SyncChoice, SyncResult } from './cloud/sync';
import type { PartKind, Publication } from './cloud/types';
import type { WorkPageInfo } from './pixiv/api';
import type { UgoiraMeta } from './pixiv/ugoira';
import type {
  Category,
  Folder,
  FolderItem,
  Item,
  PixivBookmark,
  Rating,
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
  | { ok: true; exists: boolean; folderIds: string[]; rating?: Rating }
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

/** Library Undo of `removeItems`: puts the items back as they were. */
export interface RestoreItemsRequest {
  type: 'restoreItems';
  items: Item[];
  memberships: FolderItem[];
  /** Cached thumbnails as data URLs, by item key (gone items only). */
  thumbs?: Record<string, string>;
}

export type RestoreItemsResult =
  | { ok: true; restored: number }
  | ErrorResult;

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

export interface SetRatingRequest {
  type: 'setRating';
  keys: string[];
  /** Integer 1–5, or null to clear. */
  rating: number | null;
}

export type SetRatingResult =
  | { ok: true; changed: number }
  | { ok: false; error: 'invalidRating' };

export interface RefreshItemRequest {
  type: 'refreshItem';
  key: string;
}

export type RefreshItemResult =
  | { ok: true; item: Item }
  | { ok: false; error: 'gone'; item: Item }
  | ErrorResult;

export interface RefreshItemsRequest {
  type: 'refreshItems';
  /** At most 200 keys. */
  keys: string[];
}

export type RefreshItemsResult =
  | { ok: true; refreshed: number; gone: number; failed: number }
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

export type ClearThumbCacheResult =
  | { ok: true; removed: number; kept: number }
  | ErrorResult;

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

// ---- Cloud sync ---------------------------------------------------------

export interface CloudSyncRequest {
  type: 'cloudSync';
  choice?: SyncChoice;
}

export interface CloudSignedInRequest {
  type: 'cloudSignedIn';
}

export interface CloudSignOutRequest {
  type: 'cloudSignOut';
}

// ---- Publish and subscribe (SPEC 13.5, 13.6) ----------------------------

/** Publish a category or folder. Requires sign-in. Errors: CloudErrorCode,
 *  'notFound' (no such source), 'builtinFolder' (Unsorted),
 *  'alreadyPublished'. */
export interface CloudPublishRequest {
  type: 'cloudPublish';
  kind: PartKind;
  sourceId: string;
  includeNotes: boolean;
  includeRatings: boolean;
  password?: string;
}

export type CloudPublishResult =
  | { ok: true; publication: Publication; link: string }
  | ErrorResult;

/** Write the current content of a publication to its Drive file (same file
 *  id, so the link stays). `changed` is false when the content hash was
 *  unchanged and nothing was uploaded. Errors: CloudErrorCode, 'notFound'
 *  (no such publication), 'sourceDeleted'. */
export interface CloudUpdatePublicationRequest {
  type: 'cloudUpdatePublication';
  id: string;
}

export type CloudUpdatePublicationResult =
  | { ok: true; changed: boolean }
  | ErrorResult;

/** Stop publishing: delete the Drive file and the publication record. */
export interface CloudUnpublishRequest {
  type: 'cloudUnpublish';
  id: string;
}

/** Subscribe to a public category / folder link. No sign-in. The page must
 *  have requested the Drive read permission (a user gesture) first.
 *  Errors: DriveError codes, ParseError codes ('invalidFile',
 *  'newerVersion', 'missingJson'), 'notPart' (a library backup),
 *  'alreadySubscribed'. */
export interface SubscribeRequest {
  type: 'subscribe';
  link: string;
  password?: string;
}

export type SubscribeResult =
  | { ok: true; id: string; name: string; kind: PartKind }
  | ErrorResult;

/** Delete a subscription. The own library is never touched. */
export interface UnsubscribeRequest {
  type: 'unsubscribe';
  id: string;
}

/** Download subscriptions and replace their content when it changed.
 *  Without `ids`, checks all. */
export interface CheckSubscriptionsRequest {
  type: 'checkSubscriptions';
  ids?: string[];
}

export type CheckSubscriptionsResult =
  | { ok: true; checked: number; updated: number; failed: number }
  | ErrorResult;

/** Add items to an own folder. Keys already in the own library just get the
 *  membership; other keys are copied from a subscription (first one that has
 *  the key, in subscription order) without the publisher's note. Errors:
 *  'unknownFolder'. */
export interface AddFromSubscriptionsRequest {
  type: 'addFromSubscriptions';
  keys: string[];
  folderId: string;
}

export type AddFromSubscriptionsResult =
  | { ok: true; added: number; existing: number }
  | ErrorResult;

// ---- Pixiv bookmark archive (SPEC 14) -----------------------------------

export interface ArchiveScanRequest {
  type: 'archiveScan';
  mode?: ArchiveScanMode;
  resume?: boolean;
}

export type ArchiveScanStartResult =
  | { ok: true; started: true }
  | ErrorResult;

export interface ArchiveCancelRequest {
  type: 'archiveCancel';
}

export interface ArchiveStatsRequest {
  type: 'archiveStats';
}

export interface ArchiveUnfinishedScan {
  mode: ArchiveScanMode;
  startedAt: number;
  phase: ArchiveScanPhase;
  updatedAt: number;
}

export type ArchiveStatsResult =
  | {
      ok: true;
      archived: number;
      deleted: number;
      removed: number;
      thumbCount: number;
      thumbBytes: number;
      scanning: boolean;
      lastScan: ArchiveLastScan | null;
      unfinished: ArchiveUnfinishedScan | null;
    }
  | ErrorResult;

export interface ArchivedBookmarkWithThumb {
  record: PixivBookmark;
  thumbDataUrl?: string;
}

export interface GetArchivedBookmarksRequest {
  type: 'getArchivedBookmarks';
  ids: string[];
}

export type GetArchivedBookmarksResult =
  | { ok: true; bookmarks: Record<string, ArchivedBookmarkWithThumb> }
  | ErrorResult;

export interface ArchiveDeleteRequest {
  type: 'archiveDelete';
  ids: string[];
}

export type ArchiveDeleteResult = { ok: true; removed: number } | ErrorResult;

export interface ArchiveClearRequest {
  type: 'archiveClear';
}

export interface AddFromArchiveRequest {
  type: 'addFromArchive';
  folderId: string;
  illustIds: string[];
}

export type AddFromArchiveResult =
  | { ok: true; added: number; existing: number }
  | ErrorResult;

// ---- Author view (SPEC 7.3) ---------------------------------------------

/** The author's profile and the ids of all their works. */
export interface GetAuthorProfileRequest {
  type: 'getAuthorProfile';
  userId: string;
}

export type GetAuthorProfileResult =
  | {
      ok: true;
      user: UserSnapshot;
      /** Illustrations and ugoira, newest first. */
      illustIds: string[];
      /** Manga, newest first. */
      mangaIds: string[];
    }
  | ErrorResult;

/** Snapshots of some of the author's works (at most 100 ids). Ids Pixiv does
 *  not return (deleted, hidden) are missing from `works`. */
export interface GetAuthorWorksRequest {
  type: 'getAuthorWorks';
  userId: string;
  ids: string[];
}

export type GetAuthorWorksResult =
  | { ok: true; works: Record<string, WorkSnapshot> }
  | ErrorResult;

/** Author card (SPEC 7): the profile only (`/ajax/user/{id}?full=1`). Runs at
 *  once, outside the request gap, like `getAuthorCardWorks`. */
export interface GetAuthorCardProfileRequest {
  type: 'getAuthorCardProfile';
  userId: string;
}

export type GetAuthorCardProfileResult =
  | { ok: true; user: UserSnapshot }
  | ErrorResult;

/** Author card: the newest works with thumbnails (`profile/top`), newest first. */
export interface GetAuthorCardWorksRequest {
  type: 'getAuthorCardWorks';
  userId: string;
  limit: number;
}

export type GetAuthorCardWorksResult =
  | { ok: true; works: { id: string; snapshot: WorkSnapshot }[] }
  | ErrorResult;

/** Add users or works shown in the author view to an own folder. Items
 *  already in the own library just get the membership. Errors:
 *  'unknownFolder', 'tooMany'. */
export interface AddItemsRequest {
  type: 'addItems';
  folderId: string;
  items: Item[];
}

export type AddItemsResult =
  | { ok: true; added: number; existing: number }
  | ErrorResult;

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
  restoreItems: { request: RestoreItemsRequest; response: RestoreItemsResult };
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
  setRating: { request: SetRatingRequest; response: SetRatingResult };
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
  getUgoiraMeta: {
    request: GetUgoiraMetaRequest;
    response: GetUgoiraMetaResult;
  };
  getWorkPages: { request: GetWorkPagesRequest; response: GetWorkPagesResult };
  openLibrary: { request: OpenLibraryRequest; response: OkResult };
  cloudSync: { request: CloudSyncRequest; response: SyncResult };
  cloudSignedIn: { request: CloudSignedInRequest; response: OkResult };
  cloudSignOut: { request: CloudSignOutRequest; response: OkResult };
  cloudPublish: { request: CloudPublishRequest; response: CloudPublishResult };
  cloudUpdatePublication: {
    request: CloudUpdatePublicationRequest;
    response: CloudUpdatePublicationResult;
  };
  cloudUnpublish: { request: CloudUnpublishRequest; response: OkResult };
  subscribe: { request: SubscribeRequest; response: SubscribeResult };
  unsubscribe: { request: UnsubscribeRequest; response: OkResult };
  checkSubscriptions: {
    request: CheckSubscriptionsRequest;
    response: CheckSubscriptionsResult;
  };
  addFromSubscriptions: {
    request: AddFromSubscriptionsRequest;
    response: AddFromSubscriptionsResult;
  };
  archiveScan: { request: ArchiveScanRequest; response: ArchiveScanStartResult };
  archiveCancel: { request: ArchiveCancelRequest; response: OkResult };
  archiveStats: { request: ArchiveStatsRequest; response: ArchiveStatsResult };
  getArchivedBookmarks: {
    request: GetArchivedBookmarksRequest;
    response: GetArchivedBookmarksResult;
  };
  archiveDelete: {
    request: ArchiveDeleteRequest;
    response: ArchiveDeleteResult;
  };
  archiveClear: { request: ArchiveClearRequest; response: OkResult };
  addFromArchive: {
    request: AddFromArchiveRequest;
    response: AddFromArchiveResult;
  };
  getAuthorProfile: {
    request: GetAuthorProfileRequest;
    response: GetAuthorProfileResult;
  };
  getAuthorWorks: {
    request: GetAuthorWorksRequest;
    response: GetAuthorWorksResult;
  };
  getAuthorCardProfile: {
    request: GetAuthorCardProfileRequest;
    response: GetAuthorCardProfileResult;
  };
  getAuthorCardWorks: {
    request: GetAuthorCardWorksRequest;
    response: GetAuthorCardWorksResult;
  };
  addItems: { request: AddItemsRequest; response: AddItemsResult };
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

/** Broadcast from the background to library pages during a bookmark archive scan. */
export interface ArchiveProgressMessage {
  type: 'archiveProgress';
  phase: ArchiveScanPhase;
  done: number;
  total: number;
}

/** Broadcast from the background to library pages when a bookmark archive scan ends. */
export interface ArchiveScanDoneMessage {
  type: 'archiveScanDone';
  result: ArchiveScanResult;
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
  setRating: true,
  refreshItem: true,
  refreshItems: true,
  cacheMissingThumbs: true,
  clearThumbCache: true,
  getThumbQueueStatus: true,
  importApplied: true,
  getUgoiraMeta: true,
  getWorkPages: true,
  openLibrary: true,
  cloudSync: true,
  cloudSignedIn: true,
  cloudSignOut: true,
  cloudPublish: true,
  cloudUpdatePublication: true,
  cloudUnpublish: true,
  subscribe: true,
  unsubscribe: true,
  checkSubscriptions: true,
  addFromSubscriptions: true,
  archiveScan: true,
  archiveCancel: true,
  archiveStats: true,
  getArchivedBookmarks: true,
  archiveDelete: true,
  archiveClear: true,
  addFromArchive: true,
  getAuthorProfile: true,
  getAuthorWorks: true,
  getAuthorCardProfile: true,
  getAuthorCardWorks: true,
  addItems: true,
  restoreItems: true,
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
 * Fallback for Pixiv ajax requests from the background: GET a Pixiv ajax URL
 * from an open pixiv.net tab. The content script only accepts URLs starting
 * with `https://www.pixiv.net/ajax/` and returns the parsed `body` of the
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
