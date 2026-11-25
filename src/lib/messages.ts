// Message API between content scripts / extension pages and the background worker.
// The background worker is the only writer to the database (docs/SPEC.md section 4).

import type { Item } from './types';

/** An item to stash, without fields the background assigns. */
export type NewItem = Item extends infer I
  ? I extends Item
    ? Omit<I, 'addedAt'>
    : never
  : never;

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
  | { ok: false; error: string };

/** All requests the background handles, mapped to their response type. */
export interface RequestMap {
  stash: { request: StashRequest; response: StashResult };
}

export type RequestType = keyof RequestMap;
export type AnyRequest = RequestMap[RequestType]['request'];

/** Broadcast from the background after every database write. */
export interface DbChangedMessage {
  type: 'dbChanged';
  keys: string[];
}

export function isRequest(msg: unknown): msg is AnyRequest {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    typeof (msg as { type?: unknown }).type === 'string' &&
    (msg as { type: string }).type in REQUEST_TYPES
  );
}

const REQUEST_TYPES: Record<RequestType, true> = { stash: true };

export async function sendRequest<T extends RequestType>(
  request: RequestMap[T]['request'],
): Promise<RequestMap[T]['response']> {
  return browser.runtime.sendMessage(request);
}
