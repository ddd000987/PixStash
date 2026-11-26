<script lang="ts">
  import { FEED_DRAG_MIME } from '../../lib/library/feed';
  import type { FeedWork, NewItem } from '../../lib/messages';
  import { itemKey, UNSORTED_FOLDER_ID } from '../../lib/types';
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
  <div class="thumb-wrap">
    {#if work.snapshot.thumbUrl}
      <img
        class="thumb"
        class:blurred
        src={work.snapshot.thumbUrl}
        alt={title}
        loading="lazy"
        decoding="async"
        draggable="false"
      />
    {:else}
      <div class="thumb-placeholder"></div>
    {/if}

    <div class="top-left">
      {#if isNew}
        <span class="badge badge-new">{app.tr('feed.badgeNew')}</span>
      {/if}
      {#if stashed}
        <span class="badge badge-stashed">{app.tr('feed.badgeStashed')}</span>
      {/if}
    </div>

    {#if pageCount > 1}
      <span class="badge page-badge">{pageCount}P</span>
    {/if}

    {#if isUgoira || isAi || xRestrict > 0}
      <div class="flags">
        {#if isUgoira}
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

    <button
      type="button"
      class="stash-btn"
      disabled={stashing}
      onclick={(ev) => void onStashClick(ev)}
    >
      {app.tr('feed.stash')}
    </button>
  </div>

  <div class="meta">
    <div class="title" {title}>{title}</div>
    <div class="author" title={author}>{author}</div>
  </div>
</a>

<style>
  .feed-card {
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
    content-visibility: auto;
    contain-intrinsic-size: 200px 260px;
  }

  .feed-card:hover {
    border-color: var(--accent);
  }

  .thumb-wrap {
    position: relative;
    width: 100%;
    aspect-ratio: 1 / 1;
    background: var(--surface-muted);
    overflow: hidden;
    flex-shrink: 0;
  }

  .thumb {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    transition: filter 120ms ease;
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

  .top-left {
    position: absolute;
    top: 6px;
    left: 6px;
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    max-width: calc(100% - 48px);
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

  .badge-new {
    background: var(--accent);
    color: #ffffff;
  }

  .badge-stashed {
    background: rgba(16, 185, 129, 0.9);
    color: #ffffff;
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

  .stash-btn {
    position: absolute;
    right: 6px;
    bottom: 6px;
    padding: 4px 9px;
    border-radius: 6px;
    border: 1px solid rgba(255, 255, 255, 0.25);
    background: var(--accent);
    color: #ffffff;
    font: inherit;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.28);
    opacity: 0;
    pointer-events: none;
    transition: opacity 120ms ease;
  }

  .feed-card:hover .stash-btn,
  .feed-card:focus-within .stash-btn,
  .stash-btn:focus-visible {
    opacity: 1;
    pointer-events: auto;
  }

  .stash-btn:disabled {
    opacity: 0.6;
    cursor: default;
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
</style>
