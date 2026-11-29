<script lang="ts">
  import {
    cardRect,
    computeLayout,
    indicesInRect,
    itemAspectRatio,
    visibleRange,
    type Rect,
  } from '../../lib/library/grid';
  import type { SelectionState } from '../../lib/library/selection';
  import Card from './Card.svelte';
  import Icon from './Icon.svelte';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();

  const META_HEIGHT = 56;
  const OVERSCAN_ROWS = 2;

  let scrollerEl = $state<HTMLDivElement | null>(null);
  let containerWidth = $state(800);
  let viewportHeight = $state(600);
  let padTop = $state(16);
  let scrollTop = $state(0);

  // Marquee selection state
  let marquee = $state<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    additive: boolean;
    base: SelectionState;
    pointerId: number;
    moved: boolean;
  } | null>(null);

  let autoScrollRaf: number | null = null;
  let lastClientX = 0;
  let lastClientY = 0;

  $effect(() => {
    const el = scrollerEl;
    if (!el) return;
    const updateSize = () => {
      const style = getComputedStyle(el);
      const padLeft = parseFloat(style.paddingLeft) || 0;
      const padRight = parseFloat(style.paddingRight) || 0;
      padTop = parseFloat(style.paddingTop) || 0;
      containerWidth = Math.max(0, el.clientWidth - padLeft - padRight);
      viewportHeight = el.clientHeight;
    };
    updateSize();
    // Apply size changes on the next frame: relayout can toggle the scrollbar,
    // which resizes the scroller again within the same frame and makes Chrome
    // report "ResizeObserver loop completed with undelivered notifications".
    let raf: number | null = null;
    const ro = new ResizeObserver(() => {
      if (raf !== null) return;
      raf = requestAnimationFrame(() => {
        raf = null;
        updateSize();
      });
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (raf !== null) cancelAnimationFrame(raf);
    };
  });

  const ratios = $derived(app.filteredItems.map(itemAspectRatio));
  const metaHeight = $derived(app.settings.cardInfo === 'always' ? META_HEIGHT : 0);

  const layout = $derived(
    computeLayout({
      mode: app.settings.gridLayout,
      width: containerWidth,
      size: app.settings.gridSize,
      metaHeight,
      ratios,
    }),
  );

  // Card badges follow the grid size (default 200 px = scale 1), within a readable range.
  const badgeScale = $derived(
    Math.min(1.5, Math.max(0.65, app.settings.gridSize / 200)).toFixed(3),
  );

  const range = $derived(
    visibleRange(
      layout,
      Math.max(0, scrollTop - padTop),
      viewportHeight,
      OVERSCAN_ROWS,
    ),
  );

  const visibleSlice = $derived.by(() => {
    const out: {
      index: number;
      item: (typeof app.filteredItems)[number];
      rect: Rect;
    }[] = [];
    for (let i = range.start; i < range.end; i++) {
      const item = app.filteredItems[i];
      if (!item) break;
      out.push({ index: i, item, rect: cardRect(layout, i) });
    }
    return out;
  });

  // Request thumbnails for visible own and archive cards in one microtask batch
  $effect(() => {
    void app.thumbKeys;
    void app.archiveThumbKeys;
    const keys: string[] = [];
    for (let i = range.start; i < range.end; i++) {
      const item = app.filteredItems[i];
      if (item && (app.isOwnItem(item.key) || app.isArchiveItem(item.key))) {
        keys.push(item.key);
      }
    }
    if (keys.length > 0) {
      app.thumbLoader.request(keys);
    }
  });

  // Reset scroll to top when view (or author page / tab) changes
  $effect(() => {
    void app.view;
    void app.authorPage;
    void app.authorTab;
    if (scrollerEl) {
      scrollerEl.scrollTop = 0;
      scrollTop = 0;
    }
  });

  function onScroll() {
    if (!scrollerEl) return;
    scrollTop = scrollerEl.scrollTop;
    if (marquee) {
      updateMarqueeFromClient(lastClientX, lastClientY);
    }
  }

  function clientToContent(
    clientX: number,
    clientY: number,
  ): { x: number; y: number } {
    if (!scrollerEl) return { x: 0, y: 0 };
    const box = scrollerEl.getBoundingClientRect();
    const style = getComputedStyle(scrollerEl);
    const padLeft = parseFloat(style.paddingLeft) || 0;
    const currentPadTop = parseFloat(style.paddingTop) || 0;
    return {
      x: clientX - box.left - padLeft + scrollerEl.scrollLeft,
      y: clientY - box.top - currentPadTop + scrollerEl.scrollTop,
    };
  }

  function updateMarqueeFromClient(clientX: number, clientY: number) {
    if (!marquee) return;
    const pt = clientToContent(clientX, clientY);
    const dx = pt.x - marquee.startX;
    const dy = pt.y - marquee.startY;
    const moved = marquee.moved || Math.hypot(dx, dy) > 4;
    marquee = {
      ...marquee,
      curX: pt.x,
      curY: pt.y,
      moved,
    };
    if (!moved) return;

    const rect: Rect = {
      x: Math.min(marquee.startX, pt.x),
      y: Math.min(marquee.startY, pt.y),
      width: Math.abs(pt.x - marquee.startX),
      height: Math.abs(pt.y - marquee.startY),
    };
    const indices = indicesInRect(layout, rect);
    const keys: string[] = [];
    for (const idx of indices) {
      const it = app.filteredItems[idx];
      if (it) keys.push(it.key);
    }
    app.applyMarquee(marquee.base, keys, marquee.additive);
  }

  function startAutoScroll() {
    if (autoScrollRaf !== null) return;
    const step = () => {
      if (!marquee || !scrollerEl) {
        autoScrollRaf = null;
        return;
      }
      const box = scrollerEl.getBoundingClientRect();
      const edge = 40;
      let delta = 0;
      if (lastClientY < box.top + edge) {
        delta = -Math.ceil(((box.top + edge - lastClientY) / edge) * 16);
      } else if (lastClientY > box.bottom - edge) {
        delta = Math.ceil(((lastClientY - (box.bottom - edge)) / edge) * 16);
      }
      if (delta !== 0) {
        scrollerEl.scrollTop += delta;
        scrollTop = scrollerEl.scrollTop;
        updateMarqueeFromClient(lastClientX, lastClientY);
      }
      autoScrollRaf = requestAnimationFrame(step);
    };
    autoScrollRaf = requestAnimationFrame(step);
  }

  function stopAutoScroll() {
    if (autoScrollRaf !== null) {
      cancelAnimationFrame(autoScrollRaf);
      autoScrollRaf = null;
    }
  }

  function onPointerDown(ev: PointerEvent) {
    if (ev.button !== 0 || !scrollerEl) return;
    const target = ev.target as HTMLElement | null;
    if (target?.closest('.card') || target?.closest('button')) return;

    const pt = clientToContent(ev.clientX, ev.clientY);
    lastClientX = ev.clientX;
    lastClientY = ev.clientY;

    const additive = ev.shiftKey || ev.ctrlKey || ev.metaKey;
    const base: SelectionState = {
      selected: new Set(app.selection.selected),
      anchor: app.selection.anchor,
    };

    marquee = {
      startX: pt.x,
      startY: pt.y,
      curX: pt.x,
      curY: pt.y,
      additive,
      base,
      pointerId: ev.pointerId,
      moved: false,
    };

    try {
      scrollerEl.setPointerCapture(ev.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
    startAutoScroll();
  }

  function onPointerMove(ev: PointerEvent) {
    if (!marquee || ev.pointerId !== marquee.pointerId) return;
    lastClientX = ev.clientX;
    lastClientY = ev.clientY;
    updateMarqueeFromClient(ev.clientX, ev.clientY);
  }

  function onPointerUp(ev: PointerEvent) {
    if (!marquee || ev.pointerId !== marquee.pointerId) return;
    const wasMoved = marquee.moved;
    const additive = marquee.additive;
    marquee = null;
    stopAutoScroll();
    try {
      scrollerEl?.releasePointerCapture(ev.pointerId);
    } catch {
      // Ignore
    }
    if (!wasMoved && !additive) {
      app.clearSelection();
    }
  }

  function clearFiltersAndSearch() {
    app.clearFilters();
    app.filters.text = '';
  }

  const marqueeBox = $derived.by(() => {
    if (!marquee || !marquee.moved) return null;
    return {
      x: Math.min(marquee.startX, marquee.curX),
      y: Math.min(marquee.startY, marquee.curY),
      width: Math.abs(marquee.curX - marquee.startX),
      height: Math.abs(marquee.curY - marquee.startY),
    };
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={scrollerEl}
  class="grid-scroller"
  onscroll={onScroll}
  onpointerdown={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onpointercancel={onPointerUp}
>
  {#if app.view.kind === 'author' && app.filteredItems.length === 0}
    <div class="empty">
      {#if app.authorError}
        <span class="empty-ring"><Icon name="alert" size={28} /></span>
        <p>{app.authorError}</p>
        <button type="button" class="btn btn-sm" onclick={() => void app.loadAuthor()}>
          {app.tr('author.retry')}
        </button>
      {:else if app.authorLoading}
        <span class="empty-ring"><span class="spinner" aria-hidden="true"></span></span>
        <p>{app.tr('author.loading')}</p>
      {:else}
        <span class="empty-ring"><Icon name="image" size={28} /></span>
        <p>{app.tr('author.empty')}</p>
      {/if}
    </div>
  {:else if app.view.kind === 'pixivBookmarks' && app.pixivBookmarks.length === 0}
    <div class="empty">
      <span class="empty-ring"><Icon name="bookmark" size={28} /></span>
      <p>{app.tr('archive.empty')}</p>
    </div>
  {:else if app.allVisibleItems.length === 0 && app.view.kind !== 'subscription' && app.view.kind !== 'pixivBookmarks' && app.view.kind !== 'author'}
    <div class="empty">
      <span class="empty-ring"><Icon name="inbox" size={28} /></span>
      <p>{app.tr('library.empty')}</p>
    </div>
  {:else if app.filteredItems.length === 0}
    <div class="empty">
      <span class="empty-ring"><Icon name="filter" size={28} /></span>
      <h2>{app.tr('library.noMatches')}</h2>
      <p>{app.tr('library.noMatchesHint')}</p>
      <button type="button" class="btn btn-sm" onclick={clearFiltersAndSearch}>
        {app.tr('library.clearFiltersAndSearch')}
      </button>
    </div>
  {:else}
    <div
      class="grid-canvas"
      style="height: {layout.totalHeight}px; --badge-scale: {badgeScale};"
    >
      {#each visibleSlice as entry (entry.item.key)}
        <Card
          {app}
          item={entry.item}
          rect={entry.rect}
          metaHeight={layout.metaHeight}
          selected={app.selection.selected.has(entry.item.key)}
          focused={app.focusedKey === entry.item.key}
        />
      {/each}

      {#if marqueeBox}
        <div
          class="marquee"
          style="left: {marqueeBox.x}px; top: {marqueeBox.y}px; width: {marqueeBox.width}px; height: {marqueeBox.height}px;"
        ></div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .grid-scroller {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    /* Reserve the scrollbar space so the width doesn't flip-flop. */
    scrollbar-gutter: stable;
    padding: 16px 24px 96px;
    position: relative;
    user-select: none;
  }

  .grid-canvas {
    position: relative;
    width: 100%;
  }

  .marquee {
    position: absolute;
    border: 1px solid var(--color-brand);
    background: var(--color-brand-tint);
    opacity: 0.7;
    pointer-events: none;
    z-index: 20;
    border-radius: var(--radius-sm);
  }

  .empty {
    max-width: 380px;
    margin: 12vh auto 0;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    color: var(--text-2);
    user-select: text;
  }

  .empty-ring {
    width: 64px;
    height: 64px;
    border-radius: 50%;
    background: var(--fill);
    display: grid;
    place-items: center;
    color: var(--text-3);
  }

  .empty h2 {
    margin: 6px 0 0;
    font-size: 17px;
    font-weight: 700;
    color: var(--text-1);
  }

  .empty p {
    margin: 0;
    color: var(--text-3);
  }

  @media (max-width: 760px) {
    .grid-scroller {
      padding: 12px 16px 96px;
    }
  }
</style>
