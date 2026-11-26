import type { PixStashDB } from './db';
import type {
  CheckFollowResult,
  FeedWork,
  FetchFeedWorksResult,
  FollowUserResult,
  GetFollowStateResult,
  OkResult,
  UnfollowUserResult,
} from './messages';
import {
  compareWorkIds,
  MAX_FEED_WORKS,
  parseUserWorkIds,
  parseUserWorks,
  userWorkIdsUrl,
  userWorksUrl,
  type GetJson,
} from './pixiv/feed';
import type { RequestQueue } from './requestQueue';
import type { Follow, UserSnapshot } from './types';

const NUMERIC_ID_RE = /^\d+$/;

export function isValidUserId(userId: string): boolean {
  return typeof userId === 'string' && NUMERIC_ID_RE.test(userId);
}

export interface FeedDeps {
  getJson: GetJson;
  queue: RequestQueue;
  now?: () => number;
}

export async function getFollowState(
  database: PixStashDB,
  userId: string,
): Promise<GetFollowStateResult> {
  if (!isValidUserId(userId)) {
    return { ok: false, error: 'invalidUser' };
  }
  const existing = await database.follows.get(userId);
  return { ok: true, following: existing !== undefined };
}

export async function followUser(
  database: PixStashDB,
  userId: string,
  snapshot: UserSnapshot,
  now = Date.now(),
): Promise<FollowUserResult> {
  if (!isValidUserId(userId)) {
    return { ok: false, error: 'invalidUser' };
  }
  return await database.transaction('rw', database.follows, async () => {
    const existing = await database.follows.get(userId);
    if (existing) {
      return { ok: true, follow: existing, created: false };
    }
    const follow: Follow = {
      userId,
      snapshot,
      followedAt: now,
    };
    await database.follows.add(follow);
    return { ok: true, follow, created: true };
  });
}

export async function unfollowUser(
  database: PixStashDB,
  userId: string,
): Promise<UnfollowUserResult> {
  if (!isValidUserId(userId)) {
    return { ok: false, error: 'invalidUser' };
  }
  return await database.transaction('rw', database.follows, async () => {
    const existing = await database.follows.get(userId);
    if (!existing) {
      return { ok: true, removed: null };
    }
    await database.follows.delete(userId);
    return { ok: true, removed: existing };
  });
}

export async function restoreFollow(
  database: PixStashDB,
  follow: Follow,
): Promise<OkResult> {
  if (!follow || !isValidUserId(follow.userId)) {
    return { ok: false, error: 'invalidUser' };
  }
  await database.follows.put(follow);
  return { ok: true };
}

export async function setBaselineIfMissing(
  database: PixStashDB,
  userId: string,
  newestId: string | undefined,
): Promise<void> {
  if (!isValidUserId(userId) || !newestId || !NUMERIC_ID_RE.test(newestId)) {
    return;
  }
  await database.transaction('rw', database.follows, async () => {
    const existing = await database.follows.get(userId);
    if (!existing || existing.lastSeenWorkId !== undefined) return;
    await database.follows.update(userId, { lastSeenWorkId: newestId });
  });
}

export async function markFollowsSeen(
  database: PixStashDB,
  seen: Record<string, string>,
): Promise<OkResult> {
  await database.transaction('rw', database.follows, async () => {
    for (const [userId, workId] of Object.entries(seen)) {
      if (!isValidUserId(userId)) continue;
      if (typeof workId !== 'string' || !NUMERIC_ID_RE.test(workId)) continue;
      const existing = await database.follows.get(userId);
      if (!existing) continue;
      if (
        existing.lastSeenWorkId === undefined ||
        compareWorkIds(workId, existing.lastSeenWorkId) > 0
      ) {
        await database.follows.update(userId, { lastSeenWorkId: workId });
      }
    }
  });
  return { ok: true };
}

export async function checkFollow(
  database: PixStashDB,
  userId: string,
  deps: FeedDeps,
): Promise<CheckFollowResult> {
  if (!isValidUserId(userId)) {
    return { ok: false, error: 'invalidUser' };
  }

  const initial = await database.follows.get(userId);
  if (!initial) {
    return { ok: false, error: 'notFound' };
  }

  const nowFn = deps.now ?? Date.now;
  let workIds: string[];
  let newWorkIds: string[];
  let works: FeedWork[];
  const before = initial.lastSeenWorkId;
  let baseline: string | undefined;

  try {
    const idsBody = await deps.queue.run(() =>
      deps.getJson(userWorkIdsUrl(userId)),
    );
    workIds = parseUserWorkIds(idsBody);

    if (before === undefined) {
      newWorkIds = [];
      baseline = workIds[0];
    } else {
      newWorkIds = workIds.filter((id) => compareWorkIds(id, before) > 0);
    }

    if (newWorkIds.length === 0) {
      works = [];
    } else {
      const batch = newWorkIds.slice(0, MAX_FEED_WORKS);
      const worksBody = await deps.queue.run(() =>
        deps.getJson(userWorksUrl(userId, batch)),
      );
      works = parseUserWorks(worksBody, nowFn());
    }
  } catch (err) {
    return {
      ok: false,
      error: 'fetchFailed',
      message: err instanceof Error ? err.message : String(err),
    };
  }

  const checkedAt = nowFn();
  const updated = await database.transaction(
    'rw',
    database.follows,
    async () => {
      const current = await database.follows.get(userId);
      if (!current) return null;
      const next: Follow = {
        ...current,
        lastCheckedAt: checkedAt,
        ...(current.lastSeenWorkId === undefined && baseline !== undefined
          ? { lastSeenWorkId: baseline }
          : {}),
      };
      await database.follows.put(next);
      return next;
    },
  );

  if (!updated) {
    return { ok: false, error: 'notFound' };
  }

  return {
    ok: true,
    follow: updated,
    workIds,
    newWorkIds,
    works,
  };
}

export async function fetchFeedWorks(
  userId: string,
  ids: string[],
  deps: FeedDeps,
): Promise<FetchFeedWorksResult> {
  if (!isValidUserId(userId)) {
    return { ok: false, error: 'invalidUser' };
  }

  const validIds = ids.filter(
    (id) => typeof id === 'string' && NUMERIC_ID_RE.test(id),
  );
  if (validIds.length === 0) {
    return { ok: true, works: [] };
  }
  if (validIds.length > MAX_FEED_WORKS) {
    return { ok: false, error: 'tooMany' };
  }

  const nowFn = deps.now ?? Date.now;
  try {
    const body = await deps.queue.run(() =>
      deps.getJson(userWorksUrl(userId, validIds)),
    );
    const works = parseUserWorks(body, nowFn());
    return { ok: true, works };
  } catch (err) {
    return {
      ok: false,
      error: 'fetchFailed',
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
