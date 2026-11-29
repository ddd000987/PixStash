<script lang="ts">
  import type { Rect } from '../../lib/library/grid';
  import { itemKind } from '../../lib/library/query';
  import { attachPressGesture } from '../../lib/radial/pressGesture';
  import type { RadialMenuController } from '../../lib/radial/radialMenu';
  import type { Item } from '../../lib/types';
  import { openCardPicker, openCardRadialMenu } from './cardRadial';
  import { isItemR18, pixivUrl, remoteThumbUrl } from './helpers';
  import Icon from './Icon.svelte';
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
  const authorId = $derived(item.type === 'user' ? '' : item.snapshot.userId);
  const kind = $derived(itemKind(item));
  const cachedThumb = $derived(app.getThumbUrl(item.key));
  const archiveRecord = $derived(app.archiveOfItem(item.key));
  const showArchiveBadges = $derived(
    app.view.kind === 'pixivBookmarks' && archiveRecord !== null,
  );
  const isDeletedArchive = $derived(archiveRecord?.deletedAt !== undefined);
  const isGone = $derived(item.type !== 'user' && item.goneAt !== undefined);
  const thumbSrc = $derived(
    typeof cachedThumb === 'string'
      ? cachedThumb
      : isDeletedArchive || isGone
        ? ''
        : remoteThumbUrl(item),
  );
  const blurred = $derived(app.settings.blurR18 && isItemR18(item));
  const isAi = $derived(item.type !== 'user' && item.snapshot.aiType === 2);
  const xRestrict = $derived(item.type === 'user' ? 0 : item.snapshot.xRestrict);
  const pageCount = $derived(item.type === 'work' ? item.snapshot.pageCount : 0);

  const isUser = $derived(item.type === 'user');
  const showActionButton = $derived(
    app.settings.showCardActionButton &&
      app.view.kind !== 'subscription' &&
      (app.isOwnItem(item.key) || app.view.kind === 'pixivBookmarks'),
  );

  let thumbEl = $state<HTMLDivElement | null>(null);
  let actionBtnEl = $state<HTMLButtonElement | null>(null);
  let actionBtnHovered = false;

  $effect(() => {
    const el = actionBtnEl;
    if (!el) return;
    let menu: RadialMenuController | null = null;

    const detach = attachPressGesture(el, {
      holdMs: () => app.settings.radialHoldMs,
      onPress: () => {
        app.preview.hide();
      },
      onTap: () => {
        void openCardPicker(app, item, el.getBoundingClientRect());
      },
      onOpen: (point) => {
        menu = openCardRadialMenu(app, item, point);
      },
      onMove: (point) => {
        menu?.move(point);
      },
      onRelease: (point) => {
        menu?.release(point);
        menu = null;
      },
      onCancel: () => {
        menu?.close();
        menu = null;
      },
    });

    return () => {
      detach();
      menu?.close();
      menu = null;
      if (actionBtnHovered) {
        actionBtnHovered = false;
        app.preview.setSuppressed(false);
      }
    };
  });

  function onActionBtnEnter() {
    if (!actionBtnHovered) {
      actionBtnHovered = true;
      app.preview.setSuppressed(true);
    }
  }

  function onActionBtnLeave() {
    if (actionBtnHovered) {
      actionBtnHovered = false;
      app.preview.setSuppressed(false);
    }
  }

  $effect(() => {
    const el = thumbEl;
    if (!el || isUser) return;
    const onWheel = (ev: WheelEvent) => {
      app.preview.wheel(ev);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      app.preview.leave(el);
    };
  });

  function onThumbEnter(ev: MouseEvent) {
    if (item.type === 'user') return;
    const el = ev.currentTarget as HTMLElement;
    app.preview.enter(
      {
        illustId: item.pixivId,
        snapshot: item.snapshot,
        fixedPage: item.type === 'image' ? item.page : null,
        posterSrc: thumbSrc || null,
        gone: isGone || isDeletedArchive,
      },
      el,
      ev.buttons,
    );
  }

  function onThumbLeave(ev: MouseEvent) {
    if (item.type === 'user') return;
    app.preview.leave(ev.currentTarget as HTMLElement);
  }

  function onClick(ev: MouseEvent) {
    if (ev.button !== 0) return;
    ev.preventDefault();
    app.clickCard(item.key, {
      shift: ev.shiftKey,
      toggle: ev.ctrlKey || ev.metaKey,
    });
  }

  function onAuthorClick(ev: MouseEvent) {
    if (ev.button !== 0) return;
    ev.preventDefault();
    if (ev.shiftKey || ev.ctrlKey || ev.metaKey || app.selectMode) return;
    ev.stopPropagation();
    app.openAuthor(authorId);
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
  class:selecting={app.selectMode || app.selection.selected.size > 0}
  class:user-card={item.type === 'user'}
  class:has-action-btn={showActionButton}
  {href}
  target="_blank"
  rel="noopener noreferrer"
  draggable="true"
  style="transform: translate3d({rect.x}px, {rect.y}px, 0); width: {rect.width}px; height: {rect.height}px;"
  onclick={onClick}
  ondblclick={onDblClick}
  ondragstart={onDragStart}
>
  <div
    bind:this={thumbEl}
    class="art-thumb"
    class:user-thumb={item.type === 'user'}
    role="presentation"
    onmouseenter={onThumbEnter}
    onmouseleave={onThumbLeave}
  >
    {#if thumbSrc}
      <img
        class:avatar={item.type === 'user'}
        class:blurred
        src={thumbSrc}
        alt={title}
        decoding="async"
        draggable="false"
      />
    {:else}
      <div class="art-placeholder" class:avatar={item.type === 'user'}></div>
    {/if}

    {#if isAi || xRestrict > 0}
      <div class="art-badges-tl">
        {#if xRestrict === 2}
          <span class="badge badge-r18">{app.tr('badge.r18g')}</span>
        {:else if xRestrict === 1}
          <span class="badge badge-r18">{app.tr('badge.r18')}</span>
        {/if}
        {#if isAi}
          <span class="badge">{app.tr('badge.ai')}</span>
        {/if}
      </div>
    {/if}

    {#if pageCount > 1}
      <div class="art-badges-tr">
        <span class="badge"><Icon name="pages" size={12} />{pageCount}</span>
      </div>
    {/if}

    {#if showActionButton}
      <button
        bind:this={actionBtnEl}
        type="button"
        class="card-action-btn"
        draggable="false"
        aria-label={app.tr('card.quickActions')}
        title={app.tr('card.quickActionsTitle')}
        onmouseenter={onActionBtnEnter}
        onmouseleave={onActionBtnLeave}
        onpointerdown={(ev) => ev.stopPropagation()}
        onmousedown={(ev) => ev.stopPropagation()}
        ondblclick={(ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        }}
        ondragstart={(ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        }}
      >
        <Icon name="more" size={14} />
      </button>
    {/if}

    {#if kind === 'ugoira'}
      <span class="art-ugoira" title={app.tr('badge.ugoira')}>
        <Icon name="play" size={18} />
      </span>
    {/if}

    {#if item.needsRefresh && app.isOwnItem(item.key)}
      <span
        class="refresh-dot"
        title={app.tr('card.needsRefresh')}
        aria-label={app.tr('card.needsRefresh')}
      ></span>
    {/if}

    {#if showArchiveBadges && archiveRecord && (archiveRecord.deletedAt !== undefined || archiveRecord.removedAt !== undefined)}
      <div class="art-badges-bl">
        {#if archiveRecord.deletedAt !== undefined}
          <span class="badge">{app.tr('badge.deleted')}</span>
        {/if}
        {#if archiveRecord.removedAt !== undefined}
          <span class="badge">{app.tr('badge.removed')}</span>
        {/if}
      </div>
    {:else if isGone && app.isOwnItem(item.key)}
      <div class="art-badges-bl">
        <span class="badge">{app.tr('badge.deleted')}</span>
      </div>
    {/if}

    <span class="select-mark" aria-hidden="true">
      <Icon name="check" size={14} />
    </span>
  </div>

  <div class="art-meta">
    <div class="art-title" {title}>{title}</div>
    {#if author && authorId}
      <div class="art-author">
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <span
          class="author-name"
          title={app.tr('author.browseName', { name: author })}
          onclick={onAuthorClick}
          ondblclick={(ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          }}
        >{author}</span>
      </div>
    {:else if author}
      <div class="art-author" title={author}>{author}</div>
    {:else if item.type === 'user'}
      <div class="art-author">{app.tr('type.user')}</div>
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
    color: inherit;
    text-decoration: none;
    border-radius: var(--radius-md);
    user-select: none;
    will-change: transform;
  }

  .card:focus-visible {
    box-shadow: none;
  }

  .card:focus-visible .art-thumb {
    box-shadow: var(--focus-ring);
  }

  .art-thumb {
    transition: box-shadow var(--dur-fast) var(--ease-standard);
  }

  .card:hover .art-thumb {
    box-shadow: var(--shadow-hover);
  }

  .card:hover .art-thumb::after {
    background: rgba(0, 0, 0, 0.04);
  }

  .card.focused .art-thumb {
    box-shadow:
      0 0 0 2px var(--bg-canvas),
      0 0 0 4px var(--text-3);
  }

  .card.selected .art-thumb::after {
    background: rgba(0, 150, 250, 0.12);
    box-shadow: inset 0 0 0 3px var(--color-brand);
  }

  .user-thumb {
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .user-thumb img.avatar,
  .user-thumb .art-placeholder.avatar {
    width: 72%;
    height: 72%;
    border-radius: 50%;
    background: var(--bg-surface-press);
  }

  .refresh-dot {
    position: absolute;
    z-index: 1;
    right: 8px;
    bottom: 8px;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--color-warning);
    box-shadow: 0 0 0 2px #ffffff;
  }

  /* Selection checkmark, shown while selecting or on hover in that mode. */
  .select-mark {
    position: absolute;
    z-index: 2;
    left: 8px;
    bottom: 8px;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    border: 2px solid #ffffff;
    background: rgba(0, 0, 0, 0.32);
    color: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0;
    transform: scale(0.85);
    pointer-events: none;
    transition:
      opacity var(--dur-fast) var(--ease-standard),
      transform var(--dur-fast) var(--ease-standard),
      background-color var(--dur-fast) var(--ease-standard);
  }

  .card.selecting .select-mark {
    opacity: 1;
    transform: scale(1);
  }

  .card.selecting .art-badges-bl {
    left: 38px;
  }

  .card.selected .select-mark {
    opacity: 1;
    transform: scale(1);
    border-color: var(--color-brand);
    background: var(--color-brand);
    color: #ffffff;
  }

  .author-name {
    cursor: pointer;
  }

  .author-name:hover {
    color: var(--text-1);
    text-decoration: underline;
  }

  .user-card .art-meta {
    align-items: center;
    text-align: center;
  }

  .card.has-action-btn .art-badges-tr {
    transition: right var(--dur-fast) var(--ease-standard);
  }

  .card-action-btn {
    position: absolute;
    z-index: 3;
    top: 8px;
    right: 8px;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 50%;
    background: rgba(17, 24, 39, 0.72);
    color: #ffffff;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    opacity: 0;
    transform: scale(0.9);
    pointer-events: none;
    touch-action: none;
    transition:
      opacity var(--dur-fast) var(--ease-standard),
      transform var(--dur-fast) var(--ease-standard),
      background-color var(--dur-fast) var(--ease-standard);
  }

  .card-action-btn:hover {
    background: var(--color-brand);
    border-color: var(--color-brand);
  }

  .card-action-btn:focus-visible {
    outline: none;
    box-shadow: var(--focus-ring);
  }

  .card:hover .card-action-btn,
  .card:focus-within .card-action-btn {
    opacity: 1;
    transform: scale(1);
    pointer-events: auto;
  }

  .card.has-action-btn:hover .art-badges-tr,
  .card.has-action-btn:focus-within .art-badges-tr {
    right: 40px;
  }

  @media (hover: none) {
    .card-action-btn {
      opacity: 1;
      transform: scale(1);
      pointer-events: auto;
    }

    .card.has-action-btn .art-badges-tr {
      right: 40px;
    }
  }
</style>
