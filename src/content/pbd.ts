// Adapter for PixivBatchDownloader (PBD) hover preview DOM.
// This is the only module that knows PBD's DOM structure.

import { parseImageUrl } from '../lib/pixiv/parse';

const PBD_PREVIEW_ID = 'previewWorkWrap';
const PBD_PREVIEW_SELECTOR = `#${PBD_PREVIEW_ID}`;

export interface PbdPreview {
  illustId: string;
  page: number;
  pageless: boolean;
  wrap: HTMLElement;
}

export function isInsidePbdPreview(el: Element | null): boolean {
  return el !== null && el.closest(PBD_PREVIEW_SELECTOR) !== null;
}

export function readPbdPreview(doc: Document = document): PbdPreview | null {
  const wrap = doc.getElementById(PBD_PREVIEW_ID);
  if (!wrap || !wrap.isConnected) return null;

  const view = doc.defaultView ?? window;
  if (view.getComputedStyle(wrap).display === 'none') return null;

  let lastImg: HTMLImageElement | null = null;
  for (const child of wrap.children) {
    if (child.tagName === 'IMG') {
      lastImg = child as HTMLImageElement;
    }
  }
  if (!lastImg) return null;

  const rawSrc = lastImg.getAttribute('src');
  if (!rawSrc) return null;

  const parsed = parseImageUrl(rawSrc);
  if (!parsed) return null;

  return {
    illustId: parsed.illustId,
    page: parsed.page,
    pageless: parsed.pageless,
    wrap,
  };
}

function previewKey(p: PbdPreview | null): string {
  if (!p) return '';
  return `${p.illustId}:${p.page}:${p.pageless ? 1 : 0}`;
}

export function watchPbdPreview(
  onChange: (preview: PbdPreview | null) => void,
  doc: Document = document,
): () => void {
  let disposed = false;
  let observedWrap: HTMLElement | null = null;
  let wrapObserver: MutationObserver | null = null;
  let bodyObserver: MutationObserver | null = null;
  let rafId: number | null = null;
  let lastKey = '';
  let lastWrap: HTMLElement | null = null;

  const view = doc.defaultView ?? window;

  const emitIfChanged = () => {
    if (disposed) return;
    const current = readPbdPreview(doc);
    const key = previewKey(current);
    const wrap = current?.wrap ?? null;
    if (key !== lastKey || wrap !== lastWrap) {
      lastKey = key;
      lastWrap = wrap;
      onChange(current);
    }
  };

  const scheduleCheck = () => {
    if (disposed || rafId !== null) return;
    rafId = view.requestAnimationFrame(() => {
      rafId = null;
      attachWrapObserver();
      emitIfChanged();
    });
  };

  const attachWrapObserver = () => {
    const wrap = doc.getElementById(PBD_PREVIEW_ID);
    if (wrap === observedWrap) return;

    wrapObserver?.disconnect();
    wrapObserver = null;
    observedWrap = wrap;

    if (wrap) {
      wrapObserver = new MutationObserver(scheduleCheck);
      wrapObserver.observe(wrap, {
        attributes: true,
        attributeFilter: ['style', 'src'],
        childList: true,
        subtree: true,
      });
    }
  };

  attachWrapObserver();
  emitIfChanged();

  if (doc.body) {
    bodyObserver = new MutationObserver(() => {
      attachWrapObserver();
      scheduleCheck();
    });
    bodyObserver.observe(doc.body, { childList: true });
  }

  return () => {
    disposed = true;
    if (rafId !== null) {
      view.cancelAnimationFrame(rafId);
      rafId = null;
    }
    wrapObserver?.disconnect();
    wrapObserver = null;
    bodyObserver?.disconnect();
    bodyObserver = null;
    observedWrap = null;
  };
}
