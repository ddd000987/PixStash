<script lang="ts">
  import { FEED_DRAG_MIME } from '../../lib/library/feed';
  import type { FeedWork, NewItem } from '../../lib/messages';
  import { itemKey, UNSORTED_FOLDER_ID } from '../../lib/types';
  import Icon from './Icon.svelte';
  import type { LibraryState } from './state.svelte';

  let {
    app,
    work,
    isNew = false,
  }: {
    app: LibraryState;
    work: FeedWork;
    isNew?: boolean;
  } = $props();

  let stashing = $state(false);
  let thumbEl = $state<HTMLDivElement | null>(null);

  $effect(() => {
    const el = thumbEl;
    if (!el) return;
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
    app.preview.enter(
      {
        illustId: work.illustId,
        snapshot: work.snapshot,
        fixedPage: null,
        posterSrc: work.snapshot.thumbUrl || null,
      },
      ev.currentTarget as HTMLElement,
      ev.buttons,
    );
  }

  function onThumbLeave(ev: MouseEvent) {
    app.preview.leave(ev.currentTarget as HTMLElement);
  }

  const href = $derived(`https://www.pixiv.net/artworks/${work.illustId}`);
  const title = $derived(work.snapshot.title || app.tr('untitled'));
  const author = $derived(work.snapshot.userName || app.tr('unknownUser'));
  const blurred = $derived(
    app.settings.blurR18 && work.snapshot.xRestrict > 0,
  );
  const isAi = $derived(work.snapshot.aiType === 2);
  const isUgoira = $derived(work.snapshot.illustType === 2);
  const xRestrict = $derived(work.snapshot.xRestrict);
  const pageCount = $derived(work.snapshot.pageCount);
  const stashed = $derived(app.itemByKey.has(itemKey.work(work.illustId)));

  function buildNewItem(): NewItem {
    return {
      key: itemKey.work(work.illustId),
      type: 'work',
      pixivId: work.illustId,
      snapshot: work.snapshot,
    };
  }

  async function onStashClick(ev: MouseEvent): Promise<void> {
    ev.preventDefault();
    ev.stopPropagation();
    if (stashing) return;
    stashing = true;
    try {
      const res = await app.runRequest({
        type: 'stash',
        item: buildNewItem(),
        folderIds: [UNSORTED_FOLDER_ID],
      });
      if (res) {
        if (res.status === 'created') {
          app.pushToast(app.tr('feed.toastSavedUnsorted'));
        } else {
          app.pushToast(app.tr('feed.toastAlreadyInLibrary'));
        }
      }
    } finally {
      stashing = false;
    }
  }

  function onDragStart(ev: DragEvent): void {
    if (!ev.dataTransfer) return;
    ev.dataTransfer.setData(FEED_DRAG_MIME, JSON.stringify([buildNewItem()]));
    ev.dataTransfer.setData('text/uri-list', href);
    ev.dataTransfer.effectAllowed = 'copy';
  }
</script>

<a
  class="feed-card"
  {href}
  target="_blank"
  rel="noopener noreferrer"
  draggable="true"
  ondragstart={onDragStart}
>
  <div
    bind:this={thumbEl}
    class="art-thumb"
    role="presentation"
    onmouseenter={onThumbEnter}
    onmouseleave={onThumbLeave}
  >
    {#if work.snapshot.thumbUrl}
      <img
        class:blurred
        src={work.snapshot.thumbUrl}
        alt={title}
        loading="lazy"
        decoding="async"
        draggable="false"
      />
    {:else}
      <div class="art-placeholder"></div>
    {/if}

    <div class="art-badges-tl">
      {#if isNew}
        <span class="badge badge-brand">{app.tr('feed.badgeNew')}</span>
      {/if}
      {#if xRestrict === 2}
        <span class="badge badge-r18">{app.tr('badge.r18g')}</span>
      {:else if xRestrict === 1}
        <span class="badge badge-r18">{app.tr('badge.r18')}</span>
      {/if}
      {#if isAi}
        <span class="badge">{app.tr('badge.ai')}</span>
      {/if}
    </div>

    {#if pageCount > 1}
      <div class="art-badges-tr">
        <span class="badge"><Icon name="pages" size={12} />{pageCount}</span>
      </div>
    {/if}

    {#if isUgoira}
      <span class="art-ugoira" title={app.tr('badge.ugoira')}>
        <Icon name="play" size={18} />
      </span>
    {/if}

    {#if stashed}
      <div class="art-badges-bl">
        <span class="badge stashed-badge">
          <Icon name="check" size={12} />
          {app.tr('feed.badgeStashed')}
        </span>
      </div>
    {/if}

    <button
      type="button"
      class="btn btn-xs btn-primary stash-btn"
      disabled={stashing}
      onclick={(ev) => void onStashClick(ev)}
    >
      <Icon name="plus" size={12} />
      {app.tr('feed.stash')}
    </button>
  </div>

  <div class="art-meta">
    <div class="art-title" {title}>{title}</div>
    <div class="art-author" title={author}>{author}</div>
  </div>
</a>

<style>
  .feed-card {
    display: flex;
    flex-direction: column;
    min-width: 0;
    color: inherit;
    text-decoration: none;
    border-radius: var(--radius-md);
    user-select: none;
    content-visibility: auto;
    contain-intrinsic-size: 200px 260px;
  }

  .feed-card:focus-visible {
    box-shadow: none;
  }

  .feed-card:focus-visible .art-thumb {
    box-shadow: var(--focus-ring);
  }

  .art-thumb {
    transition: box-shadow var(--dur-fast) var(--ease-standard);
  }

  .feed-card:hover .art-thumb {
    box-shadow: var(--shadow-hover);
  }

  .feed-card:hover .art-thumb::after {
    background: rgba(0, 0, 0, 0.04);
  }

  .stashed-badge {
    background: rgba(0, 0, 0, 0.6);
  }

  .stash-btn {
    position: absolute;
    z-index: 2;
    right: 8px;
    bottom: 8px;
    box-shadow: var(--shadow-hover);
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--dur-fast) var(--ease-standard);
  }

  .feed-card:hover .stash-btn,
  .feed-card:focus-within .stash-btn,
  .stash-btn:focus-visible {
    opacity: 1;
    pointer-events: auto;
  }

  .feed-card:hover .stash-btn:disabled {
    opacity: 0.6;
  }
</style>
