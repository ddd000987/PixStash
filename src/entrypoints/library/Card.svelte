<script lang="ts">
  import type { Rect } from '../../lib/library/grid';
  import { itemKind } from '../../lib/library/query';
  import type { Item } from '../../lib/types';
  import { isItemR18, pixivUrl, remoteThumbUrl } from './helpers';
  import type { LibraryState } from './state.svelte';

  let {
    app,
    item,
    rect,
    selected,
    focused,
  }: {
    app: LibraryState;
    item: Item;
    rect: Rect;
    selected: boolean;
    focused: boolean;
  } = $props();

  const href = $derived(pixivUrl(item));
  const title = $derived(app.itemTitle(item));
  const author = $derived(item.type === 'user' ? '' : item.snapshot.userName);
  const kind = $derived(itemKind(item));
  const cachedThumb = $derived(app.getThumbUrl(item.key));
  const thumbSrc = $derived(
    typeof cachedThumb === 'string' ? cachedThumb : remoteThumbUrl(item),
  );
  const blurred = $derived(app.settings.blurR18 && isItemR18(item));
  const isAi = $derived(item.type !== 'user' && item.snapshot.aiType === 2);
  const xRestrict = $derived(item.type === 'user' ? 0 : item.snapshot.xRestrict);

  function onClick(ev: MouseEvent) {
    if (ev.button !== 0) return;
    ev.preventDefault();
    app.clickCard(item.key, {
      shift: ev.shiftKey,
      toggle: ev.ctrlKey || ev.metaKey,
    });
  }

  function onDblClick(ev: MouseEvent) {
    ev.preventDefault();
    window.open(href, '_blank', 'noopener,noreferrer');
  }

  function onDragStart(ev: DragEvent) {
    if (!ev.dataTransfer) return;
    const keys = app.selection.selected.has(item.key)
      ? [...app.selection.selected]
      : [item.key];
    ev.dataTransfer.setData(
      'application/x-pixstash-items',
      JSON.stringify(keys),
    );
    ev.dataTransfer.setData('text/uri-list', href);
    ev.dataTransfer.effectAllowed = 'copyMove';

    if (keys.length > 1) {
      const ghost = document.createElement('div');
      ghost.textContent = app.tr('grid.dragCount', { count: keys.length });
      ghost.style.position = 'fixed';
      ghost.style.top = '-9999px';
      ghost.style.left = '-9999px';
      ghost.style.padding = '6px 12px';
      ghost.style.borderRadius = '999px';
      ghost.style.background = '#2563eb';
      ghost.style.color = '#ffffff';
      ghost.style.fontSize = '12px';
      ghost.style.fontWeight = '600';
      ghost.style.fontFamily = 'system-ui, sans-serif';
      document.body.appendChild(ghost);
      ev.dataTransfer.setDragImage(ghost, 20, 14);
      requestAnimationFrame(() => ghost.remove());
    }
  }
</script>

<a
  class="card"
  class:selected
  class:focused
  class:user-card={item.type === 'user'}
  {href}
  target="_blank"
  rel="noopener noreferrer"
  draggable="true"
  style="transform: translate3d({rect.x}px, {rect.y}px, 0); width: {rect.width}px; height: {rect.height}px;"
  onclick={onClick}
  ondblclick={onDblClick}
  ondragstart={onDragStart}
>
  <div class="thumb-wrap" class:user-thumb-wrap={item.type === 'user'}>
    {#if thumbSrc}
      <img
        class="thumb"
        class:avatar={item.type === 'user'}
        class:blurred
        src={thumbSrc}
        alt={title}
        decoding="async"
        draggable="false"
      />
    {:else}
      <div class="thumb-placeholder" class:avatar={item.type === 'user'}></div>
    {/if}

    {#if item.type === 'image'}
      <span class="badge page-badge">p{item.page + 1}</span>
    {/if}

    {#if kind === 'ugoira' || isAi || xRestrict > 0}
      <div class="flags">
        {#if kind === 'ugoira'}
          <span class="badge flag-ugoira">{app.tr('badge.ugoira')}</span>
        {/if}
        {#if isAi}
          <span class="badge flag-ai">{app.tr('badge.ai')}</span>
        {/if}
        {#if xRestrict === 2}
          <span class="badge flag-r18">{app.tr('badge.r18g')}</span>
        {:else if xRestrict === 1}
          <span class="badge flag-r18">{app.tr('badge.r18')}</span>
        {/if}
      </div>
    {/if}

    {#if item.needsRefresh}
      <span
        class="refresh-dot"
        title={app.tr('card.needsRefresh')}
        aria-label={app.tr('card.needsRefresh')}
      ></span>
    {/if}
  </div>

  <div class="meta">
    <div class="title" {title}>{title}</div>
    {#if author}
      <div class="author" title={author}>{author}</div>
    {/if}
  </div>
</a>

<style>
  .card {
    position: absolute;
    top: 0;
    left: 0;
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border: 2px solid var(--border);
    border-radius: 8px;
    overflow: hidden;
    text-decoration: none;
    color: inherit;
    box-shadow: var(--shadow);
    user-select: none;
    will-change: transform;
  }

  .card:hover {
    border-color: var(--accent);
  }

  .card.focused {
    outline: 2px solid var(--text-muted);
    outline-offset: 2px;
  }

  .card.selected {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent);
  }

  .card.selected .thumb-wrap::after {
    content: '✓';
    position: absolute;
    left: 6px;
    bottom: 6px;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--accent);
    color: #fff;
    font: 700 13px/22px system-ui, sans-serif;
    text-align: center;
    pointer-events: none;
  }

  .thumb-wrap {
    position: relative;
    width: 100%;
    aspect-ratio: 1 / 1;
    background: var(--surface-muted);
    overflow: hidden;
    flex-shrink: 0;
  }

  .user-thumb-wrap {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .thumb {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    transition: filter 120ms ease;
  }

  .thumb.avatar,
  .thumb-placeholder.avatar {
    width: 78%;
    height: 78%;
    border-radius: 50%;
    background: var(--border);
  }

  .thumb.blurred {
    filter: blur(18px);
    transform: scale(1.08);
  }

  .thumb-placeholder {
    width: 100%;
    height: 100%;
    background: var(--surface-muted);
  }

  .badge {
    padding: 1px 5px;
    border-radius: 4px;
    font-size: 10px;
    font-weight: 700;
    background: var(--badge-bg);
    color: var(--badge-text);
    line-height: 1.4;
  }

  .page-badge {
    position: absolute;
    top: 6px;
    right: 6px;
  }

  .flags {
    position: absolute;
    left: 6px;
    bottom: 6px;
    display: flex;
    gap: 3px;
    flex-wrap: wrap;
  }

  .flag-r18 {
    background: rgba(220, 38, 38, 0.88);
  }

  .flag-ai {
    background: rgba(124, 58, 237, 0.88);
  }

  .flag-ugoira {
    background: rgba(14, 116, 144, 0.88);
  }

  .refresh-dot {
    position: absolute;
    top: 7px;
    left: 7px;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--warning);
    border: 1.5px solid #ffffff;
  }

  .meta {
    padding: 7px 9px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
    min-width: 0;
    flex: 1;
  }

  .title {
    font-size: 12.5px;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .author {
    font-size: 11.5px;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .user-card .meta {
    align-items: center;
    text-align: center;
  }
</style>
