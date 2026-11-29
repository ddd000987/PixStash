import {
  AUTHOR_CARD_WORKS_LIMIT,
  type AuthorCardWork,
} from '../../lib/library/authorCard';
import type { Box } from '../../lib/library/preview';
import { sendRequest } from '../../lib/messages';
import { isPickerOpen } from '../../lib/radial/picker';
import { isRadialMenuOpen } from '../../lib/radial/radialMenu';
import { itemKey, type UserSnapshot } from '../../lib/types';
import type { LibraryState } from './state.svelte';

type LoadStatus = 'loading' | 'loaded' | 'error';

type CacheEntry<T> = { ok: true; value: T } | { ok: false; expiresAt: number };

const HOVER_DELAY_MS = 400;
const CLOSE_DELAY_MS = 200;
const ERROR_CACHE_TTL_MS = 60_000;

/**
 * Per-user cache for one part of the card (profile or works) for the page
 * session: in-flight requests are shared, failures are kept for 60 s.
 */
class CachedLoader<T> {
  private readonly cache = new Map<string, CacheEntry<T>>();
  private readonly inFlight = new Map<string, Promise<T | null>>();

  constructor(private readonly fetcher: (userId: string) => Promise<T | null>) {}

  cached(userId: string): CacheEntry<T> | undefined {
    const entry = this.cache.get(userId);
    if (entry && !entry.ok && Date.now() >= entry.expiresAt) {
      this.cache.delete(userId);
      return undefined;
    }
    return entry;
  }

  load(userId: string): Promise<T | null> {
    const existing = this.inFlight.get(userId);
    if (existing) return existing;
    const promise = this.fetcher(userId)
      .catch(() => null)
      .then((value) => {
        this.cache.set(
          userId,
          value !== null
            ? { ok: true, value }
            : { ok: false, expiresAt: Date.now() + ERROR_CACHE_TTL_MS },
        );
        return value;
      })
      .finally(() => {
        this.inFlight.delete(userId);
      });
    this.inFlight.set(userId, promise);
    return promise;
  }

  clear(): void {
    this.cache.clear();
    this.inFlight.clear();
  }
}

export class AuthorCardState {
  open = $state(false);
  userId = $state<string | null>(null);
  initialName = $state('');
  initialAvatar = $state('');
  anchor = $state.raw<Box | null>(null);
  /** Profile part: shown as soon as it arrives. */
  status = $state<LoadStatus>('loading');
  user = $state.raw<UserSnapshot | null>(null);
  /** Works strip: loads in parallel with the profile. */
  worksStatus = $state<LoadStatus>('loading');
  works = $state.raw<AuthorCardWork[]>([]);

  private readonly profiles = new CachedLoader<UserSnapshot>(async (userId) => {
    const res = await sendRequest({ type: 'getAuthorCardProfile', userId });
    return res && res.ok ? res.user : null;
  });
  private readonly workLists = new CachedLoader<AuthorCardWork[]>(
    async (userId) => {
      const res = await sendRequest({
        type: 'getAuthorCardWorks',
        userId,
        limit: AUTHOR_CARD_WORKS_LIMIT,
      });
      return res && res.ok ? res.works : null;
    },
  );
  private openTimer: ReturnType<typeof setTimeout> | null = null;
  private closeTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingEl: HTMLElement | null = null;
  private pendingUserId: string | null = null;
  private activeEl: HTMLElement | null = null;
  private pointerOnTrigger = false;
  private pointerOnCard = false;
  private suppressingPreview = false;
  private version = 0;

  constructor(private readonly app: LibraryState) {}

  hoverStart(
    el: HTMLElement,
    userId: string,
    name: string,
    buttons = 0,
  ): void {
    if (!userId) return;
    if (!this.canOpen(buttons)) return;

    // Re-entering the trigger of the already-open card keeps it open.
    if (this.open && this.activeEl === el && this.userId === userId) {
      this.pointerOnTrigger = true;
      this.clearCloseTimer();
      return;
    }

    if (
      this.pendingEl === el &&
      this.pendingUserId === userId &&
      this.openTimer !== null
    ) {
      return;
    }

    this.clearOpenTimer();
    this.clearCloseTimer();
    this.pendingEl = el;
    this.pendingUserId = userId;
    this.pointerOnTrigger = true;
    this.setPreviewSuppressed(true);

    this.openTimer = setTimeout(() => {
      this.openTimer = null;
      if (this.pendingEl !== el || !el.isConnected) {
        this.pendingEl = null;
        this.pendingUserId = null;
        if (!this.open) this.setPreviewSuppressed(false);
        return;
      }
      if (!this.canOpen(0)) {
        this.pendingEl = null;
        this.pendingUserId = null;
        if (!this.open) this.setPreviewSuppressed(false);
        return;
      }
      this.pendingEl = null;
      this.pendingUserId = null;
      this.openCard(el, userId, name);
    }, HOVER_DELAY_MS);
  }

  hoverEnd(el?: HTMLElement): void {
    let wasPending = false;
    if (!el || this.pendingEl === el) {
      if (this.pendingEl !== null) {
        wasPending = true;
        this.clearOpenTimer();
        this.pendingEl = null;
        this.pendingUserId = null;
      }
    }

    if (!el || this.activeEl === el || wasPending) {
      this.pointerOnTrigger = false;
      if (this.open) {
        if (!this.pointerOnCard) {
          this.scheduleClose();
        }
      } else {
        this.setPreviewSuppressed(false);
      }
    }
  }

  cardEnter(): void {
    this.pointerOnCard = true;
    this.clearCloseTimer();
  }

  cardLeave(): void {
    this.pointerOnCard = false;
    if (this.open && !this.pointerOnTrigger) {
      this.scheduleClose();
    }
  }

  hide(): void {
    this.clearOpenTimer();
    this.clearCloseTimer();
    this.pendingEl = null;
    this.pendingUserId = null;
    this.activeEl = null;
    this.pointerOnTrigger = false;
    this.pointerOnCard = false;
    this.version += 1;

    this.open = false;
    this.userId = null;
    this.initialName = '';
    this.initialAvatar = '';
    this.anchor = null;
    this.status = 'loading';
    this.user = null;
    this.worksStatus = 'loading';
    this.works = [];
    this.setPreviewSuppressed(false);
  }

  dispose(): void {
    this.hide();
    this.profiles.clear();
    this.workLists.clear();
  }

  private canOpen(buttons: number): boolean {
    if (!this.app.settings.authorPreviewOnHover) return false;
    if (isRadialMenuOpen() || isPickerOpen()) return false;
    if (this.app.hasOpenDialog) return false;
    if (buttons !== 0) return false;
    return true;
  }

  private setPreviewSuppressed(suppressed: boolean): void {
    if (this.suppressingPreview === suppressed) return;
    this.suppressingPreview = suppressed;
    this.app.preview.setSuppressed(suppressed);
  }

  private clearOpenTimer(): void {
    if (this.openTimer !== null) {
      clearTimeout(this.openTimer);
      this.openTimer = null;
    }
  }

  private clearCloseTimer(): void {
    if (this.closeTimer !== null) {
      clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
  }

  private scheduleClose(): void {
    this.clearCloseTimer();
    this.closeTimer = setTimeout(() => {
      this.closeTimer = null;
      if (!this.pointerOnTrigger && !this.pointerOnCard) {
        this.hide();
      }
    }, CLOSE_DELAY_MS);
  }

  private knownAvatar(userId: string): string {
    const uKey = itemKey.user(userId);
    const cached = this.app.getThumbUrl(uKey);
    if (typeof cached === 'string') return cached;
    const userItem = this.app.itemByKey.get(uKey);
    if (userItem?.type === 'user' && userItem.snapshot.avatarUrl) {
      return userItem.snapshot.avatarUrl;
    }
    if (this.app.authorProfile?.userId === userId) {
      return this.app.authorProfile.user.avatarUrl;
    }
    return '';
  }

  private openCard(el: HTMLElement, userId: string, name: string): void {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      this.setPreviewSuppressed(false);
      return;
    }

    const version = ++this.version;
    this.clearCloseTimer();
    this.activeEl = el;
    this.userId = userId;
    this.initialName = name;
    this.initialAvatar = this.knownAvatar(userId);
    this.anchor = {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    };
    this.setPreviewSuppressed(true);
    this.open = true;

    this.status = 'loading';
    this.user = null;
    this.worksStatus = 'loading';
    this.works = [];

    // The author view already holds this author's profile: no request needed.
    const activeProfile = this.app.authorProfile;
    if (activeProfile && activeProfile.userId === userId) {
      this.user = activeProfile.user;
      this.status = 'loaded';
    } else {
      this.track(this.profiles, userId, version, (user) => {
        this.user = user;
        this.status = user ? 'loaded' : 'error';
      });
    }
    this.track(this.workLists, userId, version, (works) => {
      this.works = works ?? [];
      this.worksStatus = works ? 'loaded' : 'error';
    });
  }

  /** Applies a cached part at once, or loads it and applies it if the same card is still open. */
  private track<T>(
    loader: CachedLoader<T>,
    userId: string,
    version: number,
    apply: (value: T | null) => void,
  ): void {
    const hit = loader.cached(userId);
    if (hit) {
      apply(hit.ok ? hit.value : null);
      return;
    }
    void loader.load(userId).then((value) => {
      if (this.version !== version || !this.open) return;
      apply(value);
    });
  }
}
