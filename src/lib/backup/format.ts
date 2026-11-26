import {
  itemKey,
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
  type FolderItem,
  type Follow,
  type IllustType,
  type ImageItem,
  type Item,
  type UserItem,
  type UserSnapshot,
  type WorkItem,
  type WorkSnapshot,
  type XRestrict,
} from '../types';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type ExportFile,
  type ExportScope,
  type ParseResult,
  type ThumbEntry,
} from './types';

const MAX_NAME_LENGTH = 100;
const DIGITS_RE = /^\d+$/;
const USER_KEY_RE = /^user:(\d+)$/;
const WORK_KEY_RE = /^work:(\d+)$/;
const IMAGE_KEY_RE = /^image:(\d+):(\d+)$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isXRestrict(value: unknown): value is XRestrict {
  return value === 0 || value === 1 || value === 2;
}

function isIllustType(value: unknown): value is IllustType {
  return value === 0 || value === 1 || value === 2;
}

/**
 * Migrate a raw export object from an older version to EXPORT_VERSION.
 * Identity for v1; later versions plug in migration steps here.
 */
function migrate(raw: Record<string, unknown>): Record<string, unknown> {
  return raw;
}

function parseScope(raw: unknown): ExportScope | null {
  if (!isRecord(raw)) return null;
  if (raw.type === 'all') {
    return { type: 'all' };
  }
  if (raw.type === 'category') {
    return { type: 'category' };
  }
  if (raw.type === 'folder') {
    return { type: 'folder' };
  }
  return null;
}

function parseWorkSnapshot(raw: unknown): WorkSnapshot | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.title !== 'string' ||
    typeof raw.userId !== 'string' ||
    typeof raw.userName !== 'string' ||
    !Array.isArray(raw.tags) ||
    !raw.tags.every((t) => typeof t === 'string')
  ) {
    return null;
  }

  return {
    title: raw.title,
    userId: raw.userId,
    userName: raw.userName,
    tags: [...raw.tags],
    xRestrict: isXRestrict(raw.xRestrict) ? raw.xRestrict : 0,
    aiType: isFiniteNumber(raw.aiType) ? raw.aiType : 0,
    illustType: isIllustType(raw.illustType) ? raw.illustType : 0,
    pageCount: isFiniteNumber(raw.pageCount) ? raw.pageCount : 1,
    width: isFiniteNumber(raw.width) ? raw.width : 0,
    height: isFiniteNumber(raw.height) ? raw.height : 0,
    createDate: typeof raw.createDate === 'string' ? raw.createDate : '',
    thumbUrl: typeof raw.thumbUrl === 'string' ? raw.thumbUrl : '',
    fetchedAt: isFiniteNumber(raw.fetchedAt) ? raw.fetchedAt : 0,
  };
}

function parseUserSnapshot(raw: unknown): UserSnapshot | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.name !== 'string') return null;

  const snapshot: UserSnapshot = {
    name: raw.name,
    avatarUrl: typeof raw.avatarUrl === 'string' ? raw.avatarUrl : '',
    fetchedAt: isFiniteNumber(raw.fetchedAt) ? raw.fetchedAt : 0,
  };
  if (typeof raw.comment === 'string') {
    snapshot.comment = raw.comment;
  }
  return snapshot;
}

function parseItem(raw: unknown): Item | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.key !== 'string' ||
    typeof raw.pixivId !== 'string' ||
    !isFiniteNumber(raw.addedAt)
  ) {
    return null;
  }

  const optionalNote = typeof raw.note === 'string' ? raw.note : undefined;
  const optionalNeedsRefresh =
    typeof raw.needsRefresh === 'boolean' ? raw.needsRefresh : undefined;

  if (raw.type === 'user') {
    const match = USER_KEY_RE.exec(raw.key);
    if (!match || match[1] !== raw.pixivId) return null;
    const snapshot = parseUserSnapshot(raw.snapshot);
    if (!snapshot) return null;

    const item: UserItem = {
      key: raw.key,
      type: 'user',
      pixivId: raw.pixivId,
      addedAt: raw.addedAt,
      snapshot,
    };
    if (optionalNote !== undefined) item.note = optionalNote;
    if (optionalNeedsRefresh !== undefined) {
      item.needsRefresh = optionalNeedsRefresh;
    }
    return item;
  }

  if (raw.type === 'work') {
    const match = WORK_KEY_RE.exec(raw.key);
    if (!match || match[1] !== raw.pixivId) return null;
    const snapshot = parseWorkSnapshot(raw.snapshot);
    if (!snapshot) return null;

    const item: WorkItem = {
      key: raw.key,
      type: 'work',
      pixivId: raw.pixivId,
      addedAt: raw.addedAt,
      snapshot,
    };
    if (optionalNote !== undefined) item.note = optionalNote;
    if (optionalNeedsRefresh !== undefined) {
      item.needsRefresh = optionalNeedsRefresh;
    }
    return item;
  }

  if (raw.type === 'image') {
    const match = IMAGE_KEY_RE.exec(raw.key);
    if (!match || match[1] !== raw.pixivId) return null;
    if (
      typeof raw.page !== 'number' ||
      !Number.isInteger(raw.page) ||
      raw.page < 0
    ) {
      return null;
    }
    if (raw.key !== itemKey.image(raw.pixivId, raw.page)) return null;

    const snapshot = parseWorkSnapshot(raw.snapshot);
    if (!snapshot) return null;

    const item: ImageItem = {
      key: raw.key,
      type: 'image',
      pixivId: raw.pixivId,
      page: raw.page,
      isUgoira: typeof raw.isUgoira === 'boolean' ? raw.isUgoira : false,
      addedAt: raw.addedAt,
      snapshot,
    };
    if (optionalNote !== undefined) item.note = optionalNote;
    if (optionalNeedsRefresh !== undefined) {
      item.needsRefresh = optionalNeedsRefresh;
    }
    return item;
  }

  return null;
}

function parseCategory(raw: unknown): Category | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.length === 0) return null;
  if (typeof raw.name !== 'string') return null;
  const name = raw.name.trim();
  if (name.length === 0 || name.length > MAX_NAME_LENGTH) return null;
  if (!isFiniteNumber(raw.order)) return null;

  return {
    id: raw.id,
    name,
    order: raw.order,
    createdAt: isFiniteNumber(raw.createdAt) ? raw.createdAt : 0,
  };
}

function parseFolder(raw: unknown): Folder | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.length === 0) return null;
  if (typeof raw.name !== 'string') return null;

  const trimmedName = raw.name.trim();
  if (raw.id === UNSORTED_FOLDER_ID) {
    if (trimmedName.length > MAX_NAME_LENGTH) return null;
  } else {
    if (trimmedName.length === 0 || trimmedName.length > MAX_NAME_LENGTH) {
      return null;
    }
  }

  if (raw.categoryId !== null && typeof raw.categoryId !== 'string') {
    return null;
  }
  if (!isFiniteNumber(raw.order)) return null;

  return {
    id: raw.id,
    name: trimmedName,
    categoryId: raw.id === UNSORTED_FOLDER_ID ? null : raw.categoryId,
    order: raw.order,
    createdAt: isFiniteNumber(raw.createdAt) ? raw.createdAt : 0,
  };
}

function parseFollow(raw: unknown): Follow | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.userId !== 'string' || !DIGITS_RE.test(raw.userId)) {
    return null;
  }
  if (!isFiniteNumber(raw.followedAt)) return null;

  const snapshot = parseUserSnapshot(raw.snapshot);
  if (!snapshot) return null;

  if (raw.lastCheckedAt !== undefined && !isFiniteNumber(raw.lastCheckedAt)) {
    return null;
  }
  if (
    raw.lastSeenWorkId !== undefined &&
    (typeof raw.lastSeenWorkId !== 'string' ||
      !DIGITS_RE.test(raw.lastSeenWorkId))
  ) {
    return null;
  }

  const follow: Follow = {
    userId: raw.userId,
    snapshot,
    followedAt: raw.followedAt,
  };
  if (raw.lastCheckedAt !== undefined) {
    follow.lastCheckedAt = raw.lastCheckedAt;
  }
  if (raw.lastSeenWorkId !== undefined) {
    follow.lastSeenWorkId = raw.lastSeenWorkId;
  }
  return follow;
}

/**
 * Validate and migrate a raw parsed JSON value into BackupData.
 * `thumbs` are attached as-is (from a zip), filtered to item keys in the file.
 */
export function parseExportFile(
  raw: unknown,
  thumbs: Map<string, ThumbEntry> = new Map(),
): ParseResult {
  if (!isRecord(raw)) {
    return { ok: false, error: 'invalidFile' };
  }
  if (raw.format !== EXPORT_FORMAT) {
    return { ok: false, error: 'invalidFile' };
  }
  if (typeof raw.version !== 'number') {
    return { ok: false, error: 'invalidFile' };
  }
  if (!Number.isInteger(raw.version) || raw.version < 1) {
    return { ok: false, error: 'invalidFile' };
  }
  if (raw.version > EXPORT_VERSION) {
    return { ok: false, error: 'newerVersion' };
  }

  const migrated = migrate(raw);

  if (
    typeof migrated.exportedAt !== 'string' ||
    !Array.isArray(migrated.categories) ||
    !Array.isArray(migrated.folders) ||
    !Array.isArray(migrated.items) ||
    !Array.isArray(migrated.folderItems)
  ) {
    return { ok: false, error: 'invalidFile' };
  }

  if (migrated.follows !== undefined && !Array.isArray(migrated.follows)) {
    return { ok: false, error: 'invalidFile' };
  }

  const scope = parseScope(migrated.scope);
  if (!scope) {
    return { ok: false, error: 'invalidFile' };
  }

  let invalid = 0;

  const categories: Category[] = [];
  const categoryIds = new Set<string>();
  if (scope.type === 'folder') {
    invalid += migrated.categories.length;
  } else {
    for (const entry of migrated.categories) {
      const parsed = parseCategory(entry);
      if (!parsed || categoryIds.has(parsed.id)) {
        invalid += 1;
        continue;
      }
      categoryIds.add(parsed.id);
      categories.push(parsed);
    }
  }

  if (scope.type === 'category' && categories.length !== 1) {
    return {
      ok: false,
      error: 'invalidFile',
      message: 'category scope requires exactly one category',
    };
  }

  const singleCategoryId =
    scope.type === 'category' ? categories[0]!.id : null;

  const folders: Folder[] = [];
  const folderIds = new Set<string>();
  for (const entry of migrated.folders) {
    const parsed = parseFolder(entry);
    if (!parsed || folderIds.has(parsed.id)) {
      invalid += 1;
      continue;
    }
    if (scope.type === 'category') {
      parsed.categoryId = singleCategoryId;
    } else if (scope.type === 'folder') {
      parsed.categoryId = null;
    } else if (
      parsed.categoryId !== null &&
      !categoryIds.has(parsed.categoryId)
    ) {
      parsed.categoryId = null;
    }
    folderIds.add(parsed.id);
    folders.push(parsed);
  }

  if (scope.type === 'folder') {
    if (folders.length !== 1 || folders[0]!.id === UNSORTED_FOLDER_ID) {
      return {
        ok: false,
        error: 'invalidFile',
        message: 'folder scope requires exactly one non-unsorted folder',
      };
    }
  }

  const items: Item[] = [];
  const itemKeys = new Set<string>();
  for (const entry of migrated.items) {
    const parsed = parseItem(entry);
    if (!parsed || itemKeys.has(parsed.key)) {
      invalid += 1;
      continue;
    }
    itemKeys.add(parsed.key);
    items.push(parsed);
  }

  const folderItems: FolderItem[] = [];
  const seenPairs = new Set<string>();
  for (const entry of migrated.folderItems) {
    if (
      !isRecord(entry) ||
      typeof entry.folderId !== 'string' ||
      typeof entry.itemKey !== 'string' ||
      !isFiniteNumber(entry.addedAt)
    ) {
      invalid += 1;
      continue;
    }
    if (!folderIds.has(entry.folderId) || !itemKeys.has(entry.itemKey)) {
      invalid += 1;
      continue;
    }
    const pairKey = `${entry.folderId}\0${entry.itemKey}`;
    if (seenPairs.has(pairKey)) {
      invalid += 1;
      continue;
    }
    seenPairs.add(pairKey);
    folderItems.push({
      folderId: entry.folderId,
      itemKey: entry.itemKey,
      addedAt: entry.addedAt,
    });
  }

  const follows: Follow[] = [];
  const rawFollows = migrated.follows ?? [];
  if (scope.type === 'all') {
    const followUserIds = new Set<string>();
    for (const entry of rawFollows) {
      const parsed = parseFollow(entry);
      if (!parsed || followUserIds.has(parsed.userId)) {
        invalid += 1;
        continue;
      }
      followUserIds.add(parsed.userId);
      follows.push(parsed);
    }
  } else {
    invalid += rawFollows.length;
  }

  const filteredThumbs = new Map<string, ThumbEntry>();
  for (const [key, entry] of thumbs) {
    if (itemKeys.has(key)) {
      filteredThumbs.set(key, entry);
    }
  }

  const file: ExportFile = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: migrated.exportedAt,
    scope,
    categories,
    folders,
    items,
    folderItems,
    follows,
  };

  return {
    ok: true,
    data: {
      file,
      thumbs: filteredThumbs,
      invalid,
    },
  };
}
