import { untrack } from 'svelte';
import {
  regularPageUrl,
  stepPage,
  type Box,
  type Size,
} from '../../lib/library/preview';
import { sendRequest } from '../../lib/messages';
import type { WorkPageInfo } from '../../lib/pixiv/api';
import { isPickerOpen } from '../../lib/radial/picker';
import { isRadialMenuOpen } from '../../lib/radial/radialMenu';
import type { WorkSnapshot } from '../../lib/types';
import type { LibraryState } from './state.svelte';
import { loadUgoiraFrames, type LoadedUgoiraFrame } from './ugoiraFrames';

export interface PreviewTarget {
  illustId: string;
  snapshot: WorkSnapshot;
  /** Non-null for single-page image items; null for whole works. */
  fixedPage: number | null;
  /** Cached or remote thumbnail shown while the larger image loads. */
  posterSrc: string | null;
  /** True when the work is known gone from Pixiv: show only posterSrc, no requests. */
  gone?: boolean;
}

const HOVER_DELAY_MS = 400;
const WHEEL_THROTTLE_MS = 120;

export class PreviewState {
  open = $state(false);
  target = $state.raw<PreviewTarget | null>(null);
  anchor = $state.raw<Box | null>(null);
  page = $state(0);
  pages = $state.raw<WorkPageInfo[] | null>(null);
  pagesLoading = $state(false);
  imageStatus = $state<'loading' | 'loaded' | 'error'>('loading');
  loadedNatural = $state.raw<Size | null>(null);

  ugoiraFrames = $state.raw<LoadedUgoiraFrame[]>([]);
  ugoiraFrameIndex = $state(0);
  ugoiraStatus = $state<'idle' | 'loading' | 'playing' | 'error'>('idle');

  private readonly pageCache = new Map<
    string,
    Promise<WorkPageInfo[] | null>
  >();
  private delayTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingEl: HTMLElement | null = null;
  private activeEl: HTMLElement | null = null;
  private ugoiraController: AbortController | null = null;
  private ugoiraTimer: ReturnType<typeof setTimeout> | null = null;
  private version = 0;
  private lastWheelAt = 0;
  private failedImageUrl: string | null = null;
  private suppressCount = 0;

  constructor(private readonly app: LibraryState) {}

  setSuppressed(suppressed: boolean): void {
    if (suppressed) {
      this.suppressCount += 1;
      this.hide();
    } else if (this.suppressCount > 0) {
      this.suppressCount -= 1;
    }
  }

  readonly isUgoira = $derived(this.target?.snapshot.illustType === 2);

  readonly pageCount = $derived.by((): number => {
    const target = this.target;
    if (!target) return 0;
    if (target.fixedPage !== null) return 1;
    if (this.pages && this.pages.length > 0) return this.pages.length;
    return Math.max(1, target.snapshot.pageCount || 1);
  });

  readonly isMultiPage = $derived(
    this.target !== null &&
      !this.target.gone &&
      this.target.fixedPage === null &&
      !this.isUgoira &&
      this.pageCount > 1,
  );

  readonly currentImageUrl = $derived.by((): string | null => {
    const target = this.target;
    if (!target || target.gone) return null;
    if (this.isUgoira) {
      if (this.ugoiraFrames.length > 0) {
        return this.ugoiraFrames[this.ugoiraFrameIndex]?.url ?? null;
      }
      return null;
    }
    const pageInfo = this.pages?.[this.page];
    if (pageInfo?.regular) return pageInfo.regular;
    return regularPageUrl(target.snapshot.thumbUrl, this.page);
  });

  readonly naturalSize = $derived.by((): Size => {
    const target = this.target;
    if (!target) return { width: 0, height: 0 };

    const pageInfo = this.pages?.[this.page];
    if (pageInfo && pageInfo.width > 0 && pageInfo.height > 0) {
      return { width: pageInfo.width, height: pageInfo.height };
    }

    const stashedPage = target.fixedPage ?? 0;
    if (
      this.page === stashedPage &&
      target.snapshot.width > 0 &&
      target.snapshot.height > 0
    ) {
      return { width: target.snapshot.width, height: target.snapshot.height };
    }

    if (
      this.loadedNatural &&
      this.loadedNatural.width > 0 &&
      this.loadedNatural.height > 0
    ) {
      return this.loadedNatural;
    }

    return { width: 0, height: 0 };
  });

  enter(target: PreviewTarget, el: HTMLElement, buttons = 0): void {
    if (!this.canPreview(target, buttons)) {
      this.hide();
      return;
    }
    if (this.pendingEl === el && this.delayTimer !== null) {
      return;
    }

    this.hide();
    this.pendingEl = el;
    this.delayTimer = setTimeout(() => {
      this.delayTimer = null;
      if (this.pendingEl !== el || !el.isConnected) return;
      if (!this.canPreview(target, 0)) {
        this.pendingEl = null;
        return;
      }
      this.pendingEl = null;
      this.openPreview(target, el);
    }, HOVER_DELAY_MS);
  }

  leave(el: HTMLElement): void {
    if (this.pendingEl === el || this.activeEl === el) {
      this.hide();
    }
  }

  hide(): void {
    if (this.delayTimer !== null) {
      clearTimeout(this.delayTimer);
      this.delayTimer = null;
    }
    this.pendingEl = null;
    this.activeEl = null;
    this.version += 1;

    this.stopUgoira();

    this.open = false;
    this.target = null;
    this.anchor = null;
    this.page = 0;
    this.pages = null;
    this.pagesLoading = false;
    this.imageStatus = 'loading';
    this.loadedNatural = null;
    this.failedImageUrl = null;
  }

  dispose(): void {
    this.hide();
    this.pageCache.clear();
  }

  wheel(ev: WheelEvent): void {
    if (!this.open || !this.isMultiPage) return;
    ev.preventDefault();

    const delta = ev.deltaY > 0 ? 1 : ev.deltaY < 0 ? -1 : 0;
    if (delta === 0) return;

    const now = performance.now();
    if (now - this.lastWheelAt < WHEEL_THROTTLE_MS) return;
    this.lastWheelAt = now;

    const next = stepPage(this.page, delta, this.pageCount);
    if (next === this.page) return;

    this.page = next;
    this.loadedNatural = null;
    this.failedImageUrl = null;
    this.imageStatus =
      this.currentImageUrl || this.pagesLoading ? 'loading' : 'error';
  }

  onImageLoad(naturalWidth: number, naturalHeight: number): void {
    if (!this.open) return;
    if (naturalWidth > 0 && naturalHeight > 0) {
      this.loadedNatural = { width: naturalWidth, height: naturalHeight };
    }
    if (!this.isUgoira) {
      this.failedImageUrl = null;
      this.imageStatus = 'loaded';
      this.preloadNextPage();
    }
  }

  onImageError(): void {
    if (!this.open || this.isUgoira) return;
    if (this.pagesLoading) {
      this.failedImageUrl = this.currentImageUrl;
      return;
    }
    this.imageStatus = 'error';
  }

  private canPreview(target: PreviewTarget, buttons: number): boolean {
    if (!this.app.settings.previewOnHover) return false;
    if (this.suppressCount > 0) return false;
    if (isRadialMenuOpen() || isPickerOpen()) return false;
    if (target.gone && !target.posterSrc) return false;
    if (this.app.settings.blurR18 && target.snapshot.xRestrict > 0) {
      return false;
    }
    if (this.app.hasOpenDialog) return false;
    if (buttons !== 0) return false;
    return true;
  }

  private openPreview(target: PreviewTarget, el: HTMLElement): void {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const version = ++this.version;
    this.stopUgoira();

    this.activeEl = el;
    this.target = target;
    this.anchor = {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    };
    this.page = target.fixedPage ?? 0;
    this.pages = null;
    this.pagesLoading = false;
    this.loadedNatural = null;
    this.failedImageUrl = null;
    this.imageStatus = target.gone
      ? target.posterSrc
        ? 'loaded'
        : 'error'
      : 'loading';
    this.open = true;

    if (target.gone) {
      return;
    }

    if (target.snapshot.illustType === 2) {
      void this.startUgoira(target.illustId, version);
      return;
    }

    const derivedUrl = regularPageUrl(target.snapshot.thumbUrl, this.page);
    const needsPages =
      (target.fixedPage === null && target.snapshot.pageCount > 1) ||
      derivedUrl === null;

    if (needsPages) {
      this.pagesLoading = true;
      void this.fetchWorkPages(target.illustId).then((list) => {
        if (this.version !== version || !this.open) return;
        this.pagesLoading = false;
        this.pages = list;
        const url = this.currentImageUrl;
        const failedUrl = this.failedImageUrl;
        this.failedImageUrl = null;
        if (!url || (failedUrl !== null && url === failedUrl)) {
          this.imageStatus = 'error';
        } else if (this.imageStatus === 'error') {
          this.imageStatus = 'loading';
        }
      });
    }
  }

  private fetchWorkPages(illustId: string): Promise<WorkPageInfo[] | null> {
    const cached = this.pageCache.get(illustId);
    if (cached) return cached;

    const promise = sendRequest({ type: 'getWorkPages', illustId })
      .then((res) => (res && res.ok ? res.pages : null))
      .catch(() => null)
      .then((pages) => {
        // Keep failures out of the cache so the next hover retries.
        if (pages === null) this.pageCache.delete(illustId);
        return pages;
      });

    this.pageCache.set(illustId, promise);
    return promise;
  }

  private preloadNextPage(): void {
    const target = this.target;
    if (!target || !this.isMultiPage) return;

    const nextPage = stepPage(this.page, 1, this.pageCount);
    const nextUrl =
      this.pages?.[nextPage]?.regular ??
      regularPageUrl(target.snapshot.thumbUrl, nextPage);
    if (!nextUrl) return;

    const img = new Image();
    img.src = nextUrl;
  }

  private clearUgoiraTimer(): void {
    if (this.ugoiraTimer !== null) {
      clearTimeout(this.ugoiraTimer);
      this.ugoiraTimer = null;
    }
  }

  private stopUgoira(): void {
    this.ugoiraController?.abort();
    this.ugoiraController = null;
    this.clearUgoiraTimer();
    const frames = untrack(() => this.ugoiraFrames);
    if (frames.length === 0 && untrack(() => this.ugoiraStatus) === 'idle') {
      return;
    }
    for (const frame of frames) {
      URL.revokeObjectURL(frame.url);
    }
    this.ugoiraFrames = [];
    this.ugoiraFrameIndex = 0;
    this.ugoiraStatus = 'idle';
  }

  private scheduleNextFrame(version: number): void {
    this.clearUgoiraTimer();
    if (
      this.version !== version ||
      this.ugoiraStatus !== 'playing' ||
      this.ugoiraFrames.length === 0
    ) {
      return;
    }
    const current = this.ugoiraFrames[this.ugoiraFrameIndex];
    if (!current) return;
    this.ugoiraTimer = setTimeout(() => {
      this.ugoiraTimer = null;
      if (
        this.version !== version ||
        this.ugoiraStatus !== 'playing' ||
        this.ugoiraFrames.length === 0
      ) {
        return;
      }
      this.ugoiraFrameIndex =
        (this.ugoiraFrameIndex + 1) % this.ugoiraFrames.length;
      this.scheduleNextFrame(version);
    }, current.delay);
  }

  private async startUgoira(illustId: string, version: number): Promise<void> {
    this.ugoiraStatus = 'loading';
    const controller = new AbortController();
    this.ugoiraController = controller;

    try {
      const res = await sendRequest({ type: 'getUgoiraMeta', illustId });
      if (this.version !== version || controller.signal.aborted) return;
      if (!res || !res.ok) {
        this.ugoiraStatus = 'error';
        return;
      }

      const loaded = await loadUgoiraFrames(res.meta, controller.signal);
      if (this.version !== version || controller.signal.aborted) {
        for (const frame of loaded) URL.revokeObjectURL(frame.url);
        return;
      }

      if (this.ugoiraController === controller) {
        this.ugoiraController = null;
      }
      this.ugoiraFrames = loaded;
      this.ugoiraFrameIndex = 0;
      this.ugoiraStatus = 'playing';
      this.scheduleNextFrame(version);
    } catch {
      if (this.version !== version || controller.signal.aborted) return;
      this.ugoiraStatus = 'error';
    }
  }
}
