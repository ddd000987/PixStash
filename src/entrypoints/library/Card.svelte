<script lang="ts">
  import { onDestroy } from 'svelte';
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
    metaHeight = 0,
    selected,
    focused,
  }: {
    app: LibraryState;
    item: Item;
    rect: Rect;
    metaHeight?: number;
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
  const isDeleted = $derived(
    isDeletedArchive || (isGone && app.isOwnItem(item.key)),
  );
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
  const rating = $derived(item.rating ?? 0);
  const starsText = $derived(rating > 0 ? '★'.repeat(rating) : '');
  const cardInfo = $derived(app.settings.cardInfo);
  const thumbHeight = $derived(Math.max(0, rect.height - metaHeight));

  const isUser = $derived(item.type === 'user');
  const showActionButton = $derived(
    app.settings.showCardActionButton &&
      app.view.kind !== 'subscription' &&
      (app.isOwnItem(item.key) || app.view.kind === 'pixivBookmarks'),
  );

  const hasBadges = $derived(
    (showArchiveBadges &&
      archiveRecord !== null &&
      (archiveRecord.deletedAt !== undefined ||
        archiveRecord.removedAt !== undefined)) ||
      (!showArchiveBadges && isGone && app.isOwnItem(item.key)) ||
      xRestrict > 0 ||
      isAi ||
      kind === 'ugoira',
  );

  let thumbEl = $state<HTMLDivElement | null>(null);
  let actionBtnEl = $state<HTMLButtonElement | null>(null);
  let actionBtnHovered = false;
  let hoveredAuthorEl: HTMLElement | null = null;

  onDestroy(() => {
    if (hoveredAuthorEl) {
      app.authorCard.hoverEnd(hoveredAuthorEl);
      hoveredAuthorEl = null;
    }
  });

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

  // A stashed author: only the round avatar (not the whole box) opens the author card.
  function onAvatarEnter(ev: MouseEvent) {
    if (item.type !== 'user' || !item.pixivId) return;
    const el = ev.currentTarget as HTMLElement;
    hoveredAuthorEl = el;
    app.authorCard.hoverStart(el, item.pixivId, title, ev.buttons);
  }

  function onAvatarLeave(ev: MouseEvent) {
    if (item.type !== 'user') return;
    const el = ev.currentTarget as HTMLElement;
    if (hoveredAuthorEl === el) hoveredAuthorEl = null;
    app.authorCard.hoverEnd(el);
  }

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

  function onSelectClick(ev: MouseEvent) {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    app.clickCard(item.key, {
      shift: ev.shiftKey,
      toggle: true,
    });
  }

  function onAuthorClick(ev: MouseEvent) {
    if (ev.button !== 0) return;
    ev.preventDefault();
    if (ev.shiftKey || ev.ctrlKey || ev.metaKey || app.selectMode) return;
    ev.stopPropagation();
    app.authorCard.hide();
    app.openAuthor(authorId);
  }

  function onAuthorEnter(ev: MouseEvent) {
    if (isUser || !authorId) return;
    const el = ev.currentTarget as HTMLElement;
    hoveredAuthorEl = el;
    app.authorCard.hoverStart(el, authorId, author, ev.buttons);
  }

  function onAuthorLeave(ev: MouseEvent) {
    const el = ev.currentTarget as HTMLElement;
    if (hoveredAuthorEl === el) hoveredAuthorEl = null;
    app.authorCard.hoverEnd(el);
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
      ghost.style.background = 'var(--color-brand)';
      ghost.style.color = '#ffffff';
      ghost.style.fontSize = '12px';
      ghost.style.fontWeight = '600';
      ghost.style.fontFamily = 'var(--font-sans)';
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
  class:user-card={isUser}
  class:is-deleted={isDeleted}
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
    class:user-thumb={isUser}
    style="height: {thumbHeight}px;"
    role="presentation"
    onmouseenter={onThumbEnter}
    onmouseleave={onThumbLeave}
  >
    {#if thumbSrc}
      <img
        class:avatar={isUser}
        class:blurred
        src={thumbSrc}
        alt={title}
        decoding="async"
        draggable="false"
        onmouseenter={isUser ? onAvatarEnter : undefined}
        onmouseleave={isUser ? onAvatarLeave : undefined}
      />
    {:else}
      <div
        class="art-placeholder"
        class:avatar={isUser}
        role="presentation"
        onmouseenter={isUser ? onAvatarEnter : undefined}
        onmouseleave={isUser ? onAvatarLeave : undefined}
      ></div>
    {/if}

    <button
      type="button"
      class="select-btn"
      draggable="false"
      aria-pressed={selected}
      aria-label={app.tr('card.select', { title })}
      onclick={onSelectClick}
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
      {#if selected}
        <Icon name="check" size={14} />
      {/if}
    </button>

    {#if hasBadges}
      <div class="card-badges" class:with-pages={pageCount > 1}>
        {#if showArchiveBadges && archiveRecord}
          {#if archiveRecord.deletedAt !== undefined}
            <span class="bdg bdg-del">{app.tr('badge.deleted')}</span>
          {/if}
          {#if archiveRecord.removedAt !== undefined}
            <span class="bdg bdg-del">{app.tr('badge.removed')}</span>
          {/if}
        {:else if isGone && app.isOwnItem(item.key)}
          <span class="bdg bdg-del">{app.tr('badge.deleted')}</span>
        {/if}

        {#if xRestrict === 2}
          <span class="bdg bdg-r18">{app.tr('badge.r18g')}</span>
        {:else if xRestrict === 1}
          <span class="bdg bdg-r18">{app.tr('badge.r18')}</span>
        {/if}

        {#if isAi}
          <span class="bdg">{app.tr('badge.ai')}</span>
        {/if}

        {#if kind === 'ugoira'}
          <span class="bdg" title={app.tr('badge.ugoira')}>
            <Icon name="play" size={10} />{app.tr('badge.ugoira')}
          </span>
        {/if}

      </div>
    {/if}

    {#if pageCount > 1}
      <div class="card-pages">
        <span class="bdg bdg-num">
          <Icon name="pages" size={12} />{pageCount}
        </span>
      </div>
    {/if}

    {#if cardInfo === 'hover'}
      <div class="cap-over" class:with-action={showActionButton}>
        <div class="cap-title">{title}</div>
        <div class="cap-sub">
          {#if !isUser && author && authorId}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <span
              class="cap-author cap-author-trigger"
              onmouseenter={onAuthorEnter}
              onmouseleave={onAuthorLeave}
            >
              {author}
            </span>
          {:else}
            <span class="cap-author">
              {isUser ? app.tr('type.user') : author}
            </span>
          {/if}
          {#if starsText}
            <span class="stars-mini" aria-label={app.tr(`rating.n${rating}`)}>
              {starsText}
            </span>
          {/if}
        </div>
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
        <Icon name="more" size={16} />
      </button>
    {/if}

    {#if item.needsRefresh && app.isOwnItem(item.key)}
      <span
        class="refresh-dot"
        title={app.tr('card.needsRefresh')}
        aria-label={app.tr('card.needsRefresh')}
      ></span>
    {/if}
  </div>

  {#if cardInfo === 'always'}
    <div class="art-meta">
      <div class="art-title" {title}>{title}</div>
      <div class="art-sub">
        {#if author && authorId}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <span
            class="art-author author-name"
            title={app.tr('author.browseName', { name: author })}
            onclick={onAuthorClick}
            onmouseenter={onAuthorEnter}
            onmouseleave={onAuthorLeave}
            ondblclick={(ev) => {
              ev.preventDefault();
              ev.stopPropagation();
            }}
          >{author}</span>
        {:else if author}
          <span class="art-author" title={author}>{author}</span>
        {:else if isUser}
          <span class="art-author">{app.tr('type.user')}</span>
        {/if}
        {#if starsText}
          <span class="stars-mini" aria-label={app.tr(`rating.n${rating}`)}>
            {starsText}
          </span>
        {/if}
      </div>
    </div>
  {/if}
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
    border-radius: 10px;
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
    aspect-ratio: auto;
    border-radius: 10px;
    transition: box-shadow var(--dur-fast) var(--ease-standard);
  }

  .art-thumb img {
    transition:
      transform var(--dur-standard) var(--ease-standard),
      filter var(--dur-fast) var(--ease-standard),
      border-radius var(--dur-fast) var(--ease-standard);
  }

  .card:hover .art-thumb img:not(.avatar):not(.blurred) {
    transform: scale(1.03);
  }

  .art-thumb img.blurred {
    filter: blur(18px) saturate(0.8);
    transform: scale(1.18);
  }

  .card.is-deleted .art-thumb img {
    filter: grayscale(1) brightness(0.75);
  }

  .card.is-deleted .art-thumb img.blurred {
    filter: blur(18px) grayscale(1) brightness(0.75);
  }

  .card.focused .art-thumb {
    box-shadow:
      0 0 0 2px var(--bg-canvas),
      0 0 0 4px var(--color-brand);
  }

  .card.selected .art-thumb {
    box-shadow: 0 0 0 3px var(--color-brand);
  }

  .card.selected .art-thumb::after {
    background: transparent;
    box-shadow: none;
  }

  .card.selected .art-thumb img:not(.avatar):not(.blurred) {
    transform: scale(0.94);
    border-radius: 8px;
  }

  .user-thumb {
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .user-thumb img.avatar,
  .user-thumb .art-placeholder.avatar {
    width: 64%;
    height: auto;
    aspect-ratio: 1 / 1;
    max-height: 72%;
    border-radius: 50%;
    background: var(--bg-surface-press);
    object-fit: cover;
  }

  /* Top-left selection circle */
  .select-btn {
    position: absolute;
    z-index: 3;
    top: 8px;
    left: 8px;
    width: 26px;
    height: 26px;
    padding: 0;
    border-radius: 50%;
    border: 2px solid #ffffff;
    background: rgba(0, 0, 0, 0.25);
    color: #ffffff;
    display: grid;
    place-items: center;
    cursor: pointer;
    opacity: 0;
    transition:
      opacity var(--dur-fast) var(--ease-standard),
      background-color var(--dur-fast) var(--ease-standard),
      border-color var(--dur-fast) var(--ease-standard);
  }

  /* Hidden (and not clickable) outside select mode; hover alone does not show it. */
  .select-btn {
    pointer-events: none;
  }

  .card.selecting .select-btn,
  .card.selected .select-btn,
  .select-btn:focus-visible {
    opacity: 1;
    pointer-events: auto;
  }

  .card.selected .select-btn {
    background: var(--color-brand);
    border-color: var(--color-brand);
  }

  .select-btn:focus-visible {
    outline: none;
    box-shadow: var(--focus-ring);
  }

  /* Top-left badges in one row; they make room for the select circle when it shows. */
  .card-badges {
    position: absolute;
    z-index: 2;
    top: 8px;
    left: 8px;
    max-width: calc(100% - 16px);
    display: flex;
    align-items: center;
    justify-content: flex-start;
    flex-wrap: nowrap;
    gap: calc(4px * var(--badge-scale, 1));
    overflow: hidden;
    pointer-events: none;
  }

  .card.selecting .card-badges {
    left: 42px;
    max-width: calc(100% - 50px);
  }

  /* Leave room for the top-right page count. */
  .card-badges.with-pages {
    max-width: calc(100% - 16px - 60px * var(--badge-scale, 1));
  }

  .card.selecting .card-badges.with-pages {
    max-width: calc(100% - 50px - 60px * var(--badge-scale, 1));
  }

  /* Top-right page count of a multi-page work */
  .card-pages {
    position: absolute;
    z-index: 2;
    top: 8px;
    right: 8px;
    display: flex;
    pointer-events: none;
  }

  /* Sizes scale with --badge-scale, set by the grid from the grid size. */
  .bdg {
    height: calc(22px * var(--badge-scale, 1));
    padding: 0 calc(7px * var(--badge-scale, 1));
    border-radius: calc(6px * var(--badge-scale, 1));
    background: var(--badge-bg);
    color: var(--badge-text);
    font-size: calc(11px * var(--badge-scale, 1));
    font-weight: 700;
    line-height: calc(22px * var(--badge-scale, 1));
    display: inline-flex;
    align-items: center;
    gap: calc(3px * var(--badge-scale, 1));
    white-space: nowrap;
    flex-shrink: 0;
    backdrop-filter: blur(4px);
  }

  .bdg :global(svg) {
    width: calc(10px * var(--badge-scale, 1));
    height: calc(10px * var(--badge-scale, 1));
  }

  .bdg-num :global(svg) {
    width: calc(12px * var(--badge-scale, 1));
    height: calc(12px * var(--badge-scale, 1));
  }

  .bdg-r18 {
    background: var(--color-r18);
    color: #ffffff;
  }

  .bdg-del {
    background: var(--text-3);
    color: #ffffff;
  }

  .bdg-num {
    font-variant-numeric: tabular-nums;
  }

  /* Hover caption overlay */
  .cap-over {
    position: absolute;
    z-index: 2;
    left: 0;
    right: 0;
    bottom: 0;
    padding: 28px 12px 10px 12px;
    background: linear-gradient(transparent, rgba(0, 0, 0, 0.72));
    color: #ffffff;
    text-align: left;
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--dur-fast) var(--ease-standard);
  }

  .cap-over.with-action {
    padding-right: 48px;
  }

  .cap-title {
    font-size: 13px;
    font-weight: 600;
    line-height: 18px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .cap-sub {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    line-height: 17px;
    opacity: 0.88;
    min-width: 0;
  }

  .cap-author {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .card:hover .cap-over,
  .card:focus-visible .cap-over,
  .card:focus-within .cap-over {
    opacity: 1;
  }

  .card:hover .cap-author-trigger,
  .card:focus-visible .cap-author-trigger,
  .card:focus-within .cap-author-trigger {
    pointer-events: auto;
  }

  .cap-author-trigger:hover {
    text-decoration: underline;
  }

  /* Bottom-right quick-action button */
  .card-action-btn {
    position: absolute;
    z-index: 3;
    right: 8px;
    bottom: 8px;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: var(--badge-bg);
    color: #ffffff;
    display: grid;
    place-items: center;
    cursor: pointer;
    opacity: 0;
    pointer-events: none;
    touch-action: none;
    backdrop-filter: blur(4px);
    transition:
      opacity var(--dur-fast) var(--ease-standard),
      background-color var(--dur-fast) var(--ease-standard);
  }

  .card-action-btn:hover {
    background: var(--color-brand);
  }

  .card-action-btn:focus-visible {
    outline: none;
    box-shadow: var(--focus-ring);
  }

  .card:hover .card-action-btn,
  .card:focus-within .card-action-btn,
  .card-action-btn:focus-visible {
    opacity: 1;
    pointer-events: auto;
  }

  /* Incomplete metadata dot */
  .refresh-dot {
    position: absolute;
    z-index: 2;
    left: 8px;
    bottom: 8px;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--color-warning);
    box-shadow: 0 0 0 2px #ffffff;
    pointer-events: none;
  }

  /* Caption under thumbnail (cardInfo === 'always') */
  .art-meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
    padding: 6px 2px 0;
  }

  .art-title {
    font-size: 13px;
    font-weight: 600;
    line-height: 20px;
    color: var(--text-1);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .art-sub {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .art-author {
    font-size: 12px;
    line-height: 18px;
    color: var(--text-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .stars-mini {
    flex-shrink: 0;
    font-size: 11px;
    line-height: 1;
    color: var(--color-warning);
    letter-spacing: -1px;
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

  .user-card .art-sub {
    justify-content: center;
  }

  @media (hover: none) {
    .cap-over,
    .select-btn,
    .card-action-btn {
      opacity: 1;
      pointer-events: auto;
    }

    .card-badges {
      left: 42px;
      max-width: calc(100% - 50px);
    }

    .card-badges.with-pages {
      max-width: calc(100% - 50px - 60px * var(--badge-scale, 1));
    }
  }
</style>
