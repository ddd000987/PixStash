// Data model. Keep in sync with docs/SPEC.md section 5.

export type ItemType = 'user' | 'work' | 'image';

/** 0 = all ages, 1 = R-18, 2 = R-18G */
export type XRestrict = 0 | 1 | 2;
/** 0 = illust, 1 = manga, 2 = ugoira */
export type IllustType = 0 | 1 | 2;
/** 1–5 star rating (docs/SPEC.md section 7.2). */
export type Rating = 1 | 2 | 3 | 4 | 5;

export function isRating(v: unknown): v is Rating {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5;
}

export interface WorkSnapshot {
  title: string;
  userId: string;
  userName: string;
  tags: string[];
  xRestrict: XRestrict;
  /** 2 = AI generated */
  aiType: number;
  illustType: IllustType;
  pageCount: number;
  /** Size of the stashed page when known, else of page 0. */
  width: number;
  height: number;
  /** ISO 8601 */
  createDate: string;
  /** i.pximg.net URL of the stashed page (or page 0). Empty when unknown. */
  thumbUrl: string;
  fetchedAt: number;
}

export interface UserSnapshot {
  name: string;
  avatarUrl: string;
  comment?: string;
  /** Profile header image (`background.url`); absent when the author has none. */
  backgroundUrl?: string;
  fetchedAt: number;
}

interface ItemBase {
  /** 'user:{userId}' | 'work:{illustId}' | 'image:{illustId}:{page}' */
  key: string;
  /** userId or illustId */
  pixivId: string;
  /** epoch ms */
  addedAt: number;
  note?: string;
  /** Snapshot is partial (fetch failed); refresh when possible. */
  needsRefresh?: boolean;
  /** Works / images only: epoch ms when PixStash found the work gone from Pixiv. */
  goneAt?: number;
  /** 1–5 star rating (docs/SPEC.md section 7.2); absent = not rated. */
  rating?: Rating;
}

export interface UserItem extends ItemBase {
  type: 'user';
  snapshot: UserSnapshot;
}

export interface WorkItem extends ItemBase {
  type: 'work';
  snapshot: WorkSnapshot;
}

export interface ImageItem extends ItemBase {
  type: 'image';
  /** 0-based page index */
  page: number;
  isUgoira: boolean;
  snapshot: WorkSnapshot;
}

export type Item = UserItem | WorkItem | ImageItem;

export interface Category {
  id: string;
  name: string;
  order: number;
  createdAt: number;
}

export const UNSORTED_FOLDER_ID = 'unsorted';

export interface Folder {
  /** UNSORTED_FOLDER_ID for the built-in folder */
  id: string;
  /** Empty string on the built-in folder means "use the localized default name". */
  name: string;
  categoryId: string | null;
  order: number;
  createdAt: number;
}

export interface FolderItem {
  folderId: string;
  itemKey: string;
  addedAt: number;
}

export interface Thumb {
  itemKey: string;
  blob: Blob;
  mime: string;
  savedAt: number;
}

export interface PixivBookmark {
  illustId: string;
  bookmarkId: string;
  private: boolean;
  snapshot: WorkSnapshot;
  firstSeenAt: number;
  lastSeenAt: number;
  deletedAt?: number;
  removedAt?: number;
}

export interface PixivBookmarkThumb {
  illustId: string;
  blob: Blob;
  mime: string;
  savedAt: number;
}

export const itemKey = {
  user: (userId: string) => `user:${userId}`,
  work: (illustId: string) => `work:${illustId}`,
  image: (illustId: string, page: number) => `image:${illustId}:${page}`,
};
