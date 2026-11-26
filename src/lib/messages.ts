// Message API between content scripts / extension pages and the background worker.
// The background worker is the only writer to the database (docs/SPEC.md section 4).

import type { Category, Folder, Item } from './types';

export type ErrorResult = { ok: false; error: string };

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
}

export type RequestType = keyof RequestMap;
export type AnyRequest = RequestMap[RequestType]['request'];
export type AnyResponse = RequestMap[RequestType]['response'];

/** Broadcast from the background after every database write. */
export interface DbChangedMessage {
  type: 'dbChanged';
  keys: string[];
  foldersChanged?: boolean;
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
};

export async function sendRequest<R extends AnyRequest>(
  request: R,
): Promise<RequestMap[R['type']]['response']> {
  return browser.runtime.sendMessage(request);
}
