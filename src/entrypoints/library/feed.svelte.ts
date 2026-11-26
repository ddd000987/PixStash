import {
  mergeAllNewWorks,
  parseUserIdInput,
} from '../../lib/library/feed';
import {
  sendRequest,
  type ErrorResult,
  type FeedWork,
} from '../../lib/messages';
import { MAX_FEED_WORKS } from '../../lib/pixiv/feed';
import type { Follow } from '../../lib/types';
import type { LibraryState } from './state.svelte';

export interface UserFeedState {
  status: 'pending' | 'loading' | 'done' | 'error';
  workIds: string[];
  newWorkIds: string[];
  /** Details of new works returned by checkFollow. */
  works: FeedWork[];
  /** Latest works for per-user view (loaded on demand). */
  recent?: FeedWork[];
  recentLoading?: boolean;
  error?: string;
}

const STALE_MS = 10 * 60 * 1000;
const CONCURRENCY = 2;

export class FeedState {
  entries = $state.raw<Map<string, UserFeedState>>(new Map());
  running = $state<boolean>(false);
  progress = $state<{ done: number; total: number }>({ done: 0, total: 0 });
  lastRunAt = $state<number | null>(null);
  selectedUserId = $state<string | null>(null);

  private readonly app: LibraryState;
  private runToken = 0;
  private disposed = false;

  readonly totalNew = $derived.by(() => {
    let sum = 0;
    for (const entry of this.entries.values()) {
      sum += entry.newWorkIds.length;
    }
    return sum;
  });

  readonly allNewWorks = $derived(mergeAllNewWorks(this.entries.values()));

  constructor(app: LibraryState) {
    this.app = app;
  }

  dispose(): void {
    this.disposed = true;
    this.runToken += 1;
  }

  newCount(userId: string): number {
    return this.entries.get(userId)?.newWorkIds.length ?? 0;
  }

  ensureChecked(): void {
    if (this.running) return;
    if (this.lastRunAt === null || Date.now() - this.lastRunAt > STALE_MS) {
      void this.run();
    }
  }

  private setEntry(userId: string, state: UserFeedState): void {
    const next = new Map(this.entries);
    next.set(userId, state);
    this.entries = next;
  }

  async run(): Promise<void> {
    const token = ++this.runToken;
    this.lastRunAt = Date.now();

    const userIds = this.app.follows.map((f) => f.userId);
    if (userIds.length === 0) {
      this.entries = new Map();
      this.running = false;
      this.progress = { done: 0, total: 0 };
      return;
    }

    const initial = new Map<string, UserFeedState>();
    for (const userId of userIds) {
      initial.set(userId, {
        status: 'pending',
        workIds: [],
        newWorkIds: [],
        works: [],
      });
    }
    this.entries = initial;
    this.running = true;
    this.progress = { done: 0, total: userIds.length };

    let cursor = 0;
    const worker = async () => {
      while (true) {
        if (this.disposed || token !== this.runToken) return;
        const idx = cursor++;
        if (idx >= userIds.length) return;
        const userId = userIds[idx]!;

        if (!this.app.followedIds.has(userId)) {
          this.progress = {
            done: this.progress.done + 1,
            total: this.progress.total,
          };
          continue;
        }

        await this.checkUser(userId, token);
        if (this.disposed || token !== this.runToken) return;
        this.progress = {
          done: this.progress.done + 1,
          total: this.progress.total,
        };
      }
    };

    const workers: Promise<void>[] = [];
    const count = Math.min(CONCURRENCY, userIds.length);
    for (let i = 0; i < count; i++) {
      workers.push(worker());
    }
    await Promise.all(workers);

    if (!this.disposed && token === this.runToken) {
      this.running = false;
    }
  }

  private async checkUser(userId: string, token: number): Promise<void> {
    if (this.disposed || token !== this.runToken) return;
    if (!this.app.followedIds.has(userId)) return;

    this.setEntry(userId, {
      status: 'loading',
      workIds: [],
      newWorkIds: [],
      works: [],
    });

    try {
      const res = await sendRequest({ type: 'checkFollow', userId });
      if (this.disposed || token !== this.runToken) return;
      if (!this.app.followedIds.has(userId)) return;

      if (res && res.ok) {
        this.setEntry(userId, {
          status: 'done',
          workIds: res.workIds,
          newWorkIds: res.newWorkIds,
          works: res.works,
        });
        if (this.selectedUserId === userId) {
          void this.loadRecent(userId, token);
        }
      } else {
        this.setEntry(userId, {
          status: 'error',
          workIds: [],
          newWorkIds: [],
          works: [],
          error: this.app.formatError(res as ErrorResult | undefined),
        });
      }
    } catch (err) {
      if (this.disposed || token !== this.runToken) return;
      if (!this.app.followedIds.has(userId)) return;
      const message = err instanceof Error ? err.message : String(err);
      this.setEntry(userId, {
        status: 'error',
        workIds: [],
        newWorkIds: [],
        works: [],
        error: this.app.tr('error.genericDetail', { message }),
      });
    }
  }

  onFollowsChanged(follows: readonly Follow[]): void {
    const currentIds = new Set(follows.map((f) => f.userId));

    let changed = false;
    const next = new Map(this.entries);
    for (const userId of next.keys()) {
      if (!currentIds.has(userId)) {
        next.delete(userId);
        changed = true;
      }
    }

    if (this.selectedUserId !== null && !currentIds.has(this.selectedUserId)) {
      this.selectedUserId = null;
    }

    const addedIds: string[] = [];
    if (this.lastRunAt !== null) {
      for (const follow of follows) {
        if (!next.has(follow.userId)) {
          next.set(follow.userId, {
            status: 'pending',
            workIds: [],
            newWorkIds: [],
            works: [],
          });
          addedIds.push(follow.userId);
          changed = true;
        }
      }
    }

    if (changed) {
      this.entries = next;
    }

    if (addedIds.length > 0) {
      void this.checkAddedUsers(addedIds, this.runToken);
    }
  }

  private async checkAddedUsers(
    userIds: readonly string[],
    token: number,
  ): Promise<void> {
    let cursor = 0;
    const worker = async () => {
      while (true) {
        if (this.disposed || token !== this.runToken) return;
        const idx = cursor++;
        if (idx >= userIds.length) return;
        const userId = userIds[idx]!;
        await this.checkUser(userId, token);
      }
    };
    const count = Math.min(CONCURRENCY, userIds.length);
    const workers: Promise<void>[] = [];
    for (let i = 0; i < count; i++) {
      workers.push(worker());
    }
    await Promise.all(workers);
  }

  selectUser(userId: string | null): void {
    this.selectedUserId = userId;
    if (userId === null) return;
    const entry = this.entries.get(userId);
    if (
      entry &&
      entry.status === 'done' &&
      entry.recent === undefined &&
      !entry.recentLoading
    ) {
      void this.loadRecent(userId, this.runToken);
    }
  }

  private async loadRecent(userId: string, token: number): Promise<void> {
    const entry = this.entries.get(userId);
    if (
      !entry ||
      entry.status !== 'done' ||
      entry.recent !== undefined ||
      entry.recentLoading
    ) {
      return;
    }

    const latestIds = entry.workIds.slice(0, MAX_FEED_WORKS);
    if (latestIds.length === 0) {
      this.setEntry(userId, { ...entry, recent: [], recentLoading: false });
      return;
    }

    const byId = new Map<string, FeedWork>();
    for (const work of entry.works) {
      byId.set(work.illustId, work);
    }

    const missingIds = latestIds.filter((id) => !byId.has(id));
    if (missingIds.length === 0) {
      const recent = latestIds
        .map((id) => byId.get(id))
        .filter((w): w is FeedWork => Boolean(w));
      this.setEntry(userId, { ...entry, recent, recentLoading: false });
      return;
    }

    this.setEntry(userId, { ...entry, recentLoading: true });

    const res = await this.app.runRequest({
      type: 'fetchFeedWorks',
      userId,
      ids: missingIds,
    });

    if (this.disposed || token !== this.runToken) return;
    const current = this.entries.get(userId);
    if (!current || current.status !== 'done') return;

    if (!res) {
      this.setEntry(userId, { ...current, recentLoading: false });
      return;
    }

    for (const work of res.works) {
      byId.set(work.illustId, work);
    }
    const recent = latestIds
      .map((id) => byId.get(id))
      .filter((w): w is FeedWork => Boolean(w));
    this.setEntry(userId, { ...current, recent, recentLoading: false });
  }

  async markAllSeen(): Promise<void> {
    const seen: Record<string, string> = {};
    for (const [userId, entry] of this.entries) {
      if (
        entry.status === 'done' &&
        entry.newWorkIds.length > 0 &&
        entry.workIds.length > 0
      ) {
        seen[userId] = entry.workIds[0]!;
      }
    }
    const userIds = Object.keys(seen);
    if (userIds.length === 0) return;

    const res = await this.app.runRequest({
      type: 'markFollowsSeen',
      seen,
    });
    if (!res) return;

    const next = new Map(this.entries);
    for (const userId of userIds) {
      const cur = next.get(userId);
      if (cur) {
        next.set(userId, { ...cur, newWorkIds: [], works: [] });
      }
    }
    this.entries = next;
    this.app.pushToast(this.app.tr('feed.toastMarkedAllSeen'));
  }

  async markSeen(userId: string): Promise<void> {
    const entry = this.entries.get(userId);
    if (
      !entry ||
      entry.status !== 'done' ||
      entry.newWorkIds.length === 0 ||
      entry.workIds.length === 0
    ) {
      return;
    }

    const res = await this.app.runRequest({
      type: 'markFollowsSeen',
      seen: { [userId]: entry.workIds[0]! },
    });
    if (!res) return;

    const cur = this.entries.get(userId);
    if (cur) {
      this.setEntry(userId, { ...cur, newWorkIds: [], works: [] });
    }
    this.app.pushToast(this.app.tr('feed.toastMarkedSeen'));
  }

  async unfollow(userId: string): Promise<void> {
    const follow = this.app.follows.find((f) => f.userId === userId);
    const name = follow?.snapshot.name || userId;
    const ok = await this.app.confirm({
      title: this.app.tr('feed.confirmUnfollowTitle'),
      body: this.app.tr('feed.confirmUnfollowBody', { name }),
      confirmLabel: this.app.tr('feed.unfollow'),
      danger: true,
    });
    if (!ok) return;

    const res = await this.app.runRequest({ type: 'unfollowUser', userId });
    if (res) {
      this.app.pushToast(this.app.tr('toast.unfollowed', { name }));
    }
  }

  async addFollow(input: string): Promise<boolean> {
    const userId = parseUserIdInput(input);
    if (!userId) {
      this.app.pushToast(this.app.tr('error.invalidUser'), 'error');
      return false;
    }

    const res = await this.app.runRequest({ type: 'followUser', userId });
    if (!res) return false;

    if (!res.created) {
      this.app.pushToast(this.app.tr('feed.alreadyFollowing'));
      return true;
    }

    const name = res.follow.snapshot.name || userId;
    this.app.pushToast(this.app.tr('toast.followed', { name }));
    return true;
  }
}
