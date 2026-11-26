<script lang="ts">
  import { itemKind } from '../../lib/library/query';
  import { UNSORTED_FOLDER_ID, type Folder, type Item } from '../../lib/types';
  import {
    formatDate,
    isItemR18,
    pixivAuthorUrl,
    pixivUrl,
    remoteThumbUrl,
  } from './helpers';
  import type { LibraryState } from './state.svelte';
  import UgoiraPlayer from './UgoiraPlayer.svelte';

  let { app, item }: { app: LibraryState; item: Item } = $props();

  let noteDraft = $state('');
  let lastSavedNote = $state('');
  let noteSavedVisible = $state(false);
  let noteTimer: ReturnType<typeof setTimeout> | null = null;
  let savedIndicatorTimer: ReturnType<typeof setTimeout> | null = null;
  let refreshing = $state(false);
  let followBusy = $state(false);

  // Sync note draft whenever focused item changes
  $effect(() => {
    const key = item.key;
    const serverNote = item.note ?? '';
    void key;
    noteDraft = serverNote;
    lastSavedNote = serverNote;
    noteSavedVisible = false;
    if (noteTimer) {
      clearTimeout(noteTimer);
      noteTimer = null;
    }
    app.thumbLoader.request([item.key]);
  });

  const cachedThumb = $derived(app.getThumbUrl(item.key));
  const thumbSrc = $derived(
    typeof cachedThumb === 'string' ? cachedThumb : remoteThumbUrl(item),
  );
  const blurred = $derived(app.settings.blurR18 && isItemR18(item));
  const kind = $derived(itemKind(item));
  const href = $derived(pixivUrl(item));
  const memberSet = $derived(
    new Set(app.membershipIndex.byItem.get(item.key) ?? []),
  );
  const followUserId = $derived(
    item.type === 'user' ? item.pixivId : item.snapshot.userId || null,
  );
  const followUserName = $derived(
    item.type === 'user'
      ? item.snapshot.name || item.pixivId
      : item.snapshot.userName || item.snapshot.userId || app.tr('unknownUser'),
  );
  const isFollowing = $derived(
    followUserId ? app.followedIds.has(followUserId) : false,
  );

  const groupedFolders = $derived.by(() => {
    const groups: { label: string; folders: Folder[] }[] = [];
    if (app.unsortedFolder) {
      groups.push({ label: '', folders: [app.unsortedFolder] });
    }
    for (const cat of app.categories) {
      const list = app.folders.filter(
        (f) => f.categoryId === cat.id && f.id !== UNSORTED_FOLDER_ID,
      );
      if (list.length > 0) {
        groups.push({ label: cat.name, folders: list });
      }
    }
    const uncat = app.folders.filter(
      (f) => f.categoryId === null && f.id !== UNSORTED_FOLDER_ID,
    );
    if (uncat.length > 0) {
      groups.push({ label: app.tr('sidebar.noCategory'), folders: uncat });
    }
    return groups;
  });

  async function saveNoteNow(targetKey: string, value: string) {
    if (noteTimer) {
      clearTimeout(noteTimer);
      noteTimer = null;
    }
    const trimmed = value.trim();
    if (trimmed === lastSavedNote.trim()) return;
    const res = await app.runRequest({
      type: 'updateNote',
      key: targetKey,
      note: value,
    });
    if (res) {
      lastSavedNote = trimmed;
      noteSavedVisible = true;
      if (savedIndicatorTimer) clearTimeout(savedIndicatorTimer);
      savedIndicatorTimer = setTimeout(() => {
        noteSavedVisible = false;
      }, 2000);
    }
  }

  function onNoteInput(ev: Event) {
    const val = (ev.currentTarget as HTMLTextAreaElement).value;
    noteDraft = val;
    noteSavedVisible = false;
    const key = item.key;
    if (noteTimer) clearTimeout(noteTimer);
    noteTimer = setTimeout(() => {
      void saveNoteNow(key, val);
    }, 600);
  }

  async function toggleFolder(folderId: string, checked: boolean) {
    await app.runRequest({
      type: 'updateMemberships',
      key: item.key,
      add: checked ? [folderId] : [],
      remove: checked ? [] : [folderId],
    });
  }

  async function toggleFollow() {
    if (!followUserId || followBusy) return;
    followBusy = true;
    try {
      if (isFollowing) {
        const res = await app.runRequest({
          type: 'unfollowUser',
          userId: followUserId,
        });
        if (res) {
          app.pushToast(
            app.tr('toast.unfollowed', { name: followUserName }),
          );
        }
      } else {
        const res = await app.runRequest(
          item.type === 'user'
            ? {
                type: 'followUser',
                userId: followUserId,
                snapshot: item.snapshot,
              }
            : {
                type: 'followUser',
                userId: followUserId,
              },
        );
        if (res) {
          const name = res.follow.snapshot.name || followUserName;
          app.pushToast(app.tr('toast.followed', { name }));
        }
      }
    } finally {
      followBusy = false;
    }
  }

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      const res = await app.runRequest({ type: 'refreshItem', key: item.key });
      if (res) {
        app.pushToast(app.tr('detail.refreshed'));
      }
    } finally {
      refreshing = false;
    }
  }

  async function deleteItem() {
    const ok = await app.confirm({
      title: app.tr('selection.confirmDeleteTitle'),
      body: app.tr('detail.confirmDeleteBody', { name: app.itemTitle(item) }),
      confirmLabel: app.tr('dialog.delete'),
      danger: true,
    });
    if (!ok) return;
    const res = await app.runRequest({ type: 'removeItems', keys: [item.key] });
    if (res) {
      app.closeDetail();
      app.pushToast(app.tr('selection.deleted', { count: res.removed }));
    }
  }
</script>

<aside class="detail">
  <div class="detail-header">
    <span class="kind-pill">{app.tr(`type.${kind}`)}</span>
    <button
      type="button"
      class="close-btn"
      aria-label={app.tr('detail.close')}
      onclick={() => app.closeDetail()}
    >
      ×
    </button>
  </div>

  <div class="detail-body">
    {#if item.needsRefresh}
      <div class="warning-box">
        {app.tr('detail.needsRefreshWarning')}
      </div>
    {/if}

    {#if item.type === 'user'}
      <div class="user-preview">
        {#if thumbSrc}
          <img class="user-avatar" src={thumbSrc} alt={app.itemTitle(item)} />
        {:else}
          <div class="user-avatar placeholder"></div>
        {/if}
        <a
          class="title-link"
          {href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {app.itemTitle(item)}
        </a>
      </div>

      {#if item.snapshot.comment}
        <p class="comment">{item.snapshot.comment}</p>
      {/if}

      <dl class="meta-list">
        <div class="meta-row">
          <dt>{app.tr('detail.added')}</dt>
          <dd>{formatDate(item.addedAt, app.activeLang)}</dd>
        </div>
      </dl>
    {:else}
      <div class="preview-box">
        {#if kind === 'ugoira'}
          {#key item.key}
            <UgoiraPlayer
              {app}
              illustId={item.pixivId}
              posterSrc={thumbSrc ?? null}
              alt={app.itemTitle(item)}
              {blurred}
            />
          {/key}
        {:else if thumbSrc}
          <img
            class="preview-img"
            class:blurred
            src={thumbSrc}
            alt={app.itemTitle(item)}
          />
        {:else}
          <div class="preview-placeholder"></div>
        {/if}
      </div>

      <div class="heading">
        <a
          class="title-link"
          {href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {app.itemTitle(item)}
        </a>
        {#if item.snapshot.userId}
          <a
            class="author-link"
            href={pixivAuthorUrl(item.snapshot.userId)}
            target="_blank"
            rel="noopener noreferrer"
          >
            {item.snapshot.userName || app.tr('unknownUser')}
          </a>
        {/if}
      </div>

      <div class="flags-row">
        <span class="flag">{app.tr(`type.${kind}`)}</span>
        {#if item.snapshot.aiType === 2}
          <span class="flag flag-ai">{app.tr('badge.ai')}</span>
        {/if}
        {#if item.snapshot.xRestrict === 2}
          <span class="flag flag-r18">{app.tr('badge.r18g')}</span>
        {:else if item.snapshot.xRestrict === 1}
          <span class="flag flag-r18">{app.tr('badge.r18')}</span>
        {/if}
      </div>

      <dl class="meta-list">
        {#if item.type === 'image'}
          <div class="meta-row">
            <dt>{app.tr('type.image')}</dt>
            <dd>
              {app.tr('detail.page', {
                page: item.page + 1,
                total: Math.max(1, item.snapshot.pageCount),
              })}
            </dd>
          </div>
        {/if}
        {#if item.snapshot.width > 0 && item.snapshot.height > 0}
          <div class="meta-row">
            <dt>px</dt>
            <dd>
              {app.tr('detail.size', {
                width: item.snapshot.width,
                height: item.snapshot.height,
              })}
            </dd>
          </div>
        {/if}
        {#if item.snapshot.createDate}
          <div class="meta-row">
            <dt>{app.tr('detail.created')}</dt>
            <dd>{formatDate(item.snapshot.createDate, app.activeLang)}</dd>
          </div>
        {/if}
        <div class="meta-row">
          <dt>{app.tr('detail.added')}</dt>
          <dd>{formatDate(item.addedAt, app.activeLang)}</dd>
        </div>
      </dl>

      {#if item.snapshot.tags.length > 0}
        <section class="section">
          <h3 class="section-title">{app.tr('detail.tags')}</h3>
          <div class="tags">
            {#each item.snapshot.tags as tag (tag)}
              <button
                type="button"
                class="tag-btn"
                onclick={() => app.addTagFilter(tag)}
              >
                #{tag}
              </button>
            {/each}
          </div>
        </section>
      {/if}
    {/if}

    <section class="section">
      <div class="section-header">
        <label class="section-title" for="detail-note">{app.tr('detail.note')}</label>
        {#if noteSavedVisible}
          <span class="saved-badge">{app.tr('detail.noteSaved')}</span>
        {/if}
      </div>
      <textarea
        id="detail-note"
        class="note-input"
        rows="3"
        placeholder={app.tr('detail.notePlaceholder')}
        value={noteDraft}
        oninput={onNoteInput}
        onblur={() => void saveNoteNow(item.key, noteDraft)}
      ></textarea>
    </section>

    <section class="section">
      <h3 class="section-title">{app.tr('detail.folders')}</h3>
      <div class="folder-checks">
        {#each groupedFolders as group, idx (idx)}
          {#if group.label}
            <div class="folder-group-label">{group.label}</div>
          {/if}
          {#each group.folders as folder (folder.id)}
            <label class="folder-check">
              <input
                type="checkbox"
                checked={memberSet.has(folder.id)}
                disabled={folder.id === UNSORTED_FOLDER_ID}
                onchange={(ev) =>
                  void toggleFolder(
                    folder.id,
                    (ev.currentTarget as HTMLInputElement).checked,
                  )}
              />
              <span>{app.folderDisplayName(folder)}</span>
            </label>
          {/each}
        {/each}
      </div>
    </section>

    <div class="actions">
      {#if followUserId}
        <button
          type="button"
          class="action-btn"
          class:following={isFollowing}
          aria-pressed={isFollowing}
          disabled={followBusy}
          onclick={() => void toggleFollow()}
        >
          {isFollowing ? app.tr('detail.following') : app.tr('detail.followAuthor')}
        </button>
      {/if}

      <button
        type="button"
        class="action-btn"
        disabled={refreshing}
        onclick={() => void refresh()}
      >
        {#if refreshing}
          <span class="spinner" aria-hidden="true"></span>
          {app.tr('detail.refreshing')}
        {:else}
          {app.tr('detail.refresh')}
        {/if}
      </button>

      <a
        class="action-btn"
        {href}
        target="_blank"
        rel="noopener noreferrer"
      >
        {app.tr('detail.openPixiv')}
      </a>

      <button
        type="button"
        class="action-btn danger"
        onclick={() => void deleteItem()}
      >
        {app.tr('detail.delete')}
      </button>
    </div>
  </div>
</aside>

<style>
  .detail {
    width: 340px;
    flex-shrink: 0;
    background: var(--surface);
    border-left: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }

  .detail-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
  }

  .kind-pill {
    font-size: 11px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--surface-muted);
    color: var(--text);
  }

  .close-btn {
    border: none;
    background: transparent;
    color: var(--text-muted);
    font-size: 20px;
    line-height: 1;
    width: 28px;
    height: 28px;
    border-radius: 6px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .close-btn:hover {
    background: var(--surface-muted);
    color: var(--text);
  }

  .detail-body {
    flex: 1;
    overflow-y: auto;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .warning-box {
    padding: 8px 10px;
    border-radius: 6px;
    background: rgba(245, 158, 11, 0.14);
    border: 1px solid var(--warning);
    font-size: 12px;
    line-height: 1.4;
  }

  .preview-box {
    width: 100%;
    max-height: 260px;
    border-radius: 8px;
    overflow: hidden;
    background: var(--surface-muted);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .preview-img {
    width: 100%;
    max-height: 260px;
    object-fit: contain;
    display: block;
    transition: filter 120ms ease;
  }

  .preview-img.blurred {
    filter: blur(22px);
    transform: scale(1.06);
  }

  .preview-placeholder {
    width: 100%;
    height: 180px;
    background: var(--surface-muted);
  }

  .user-preview {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 12px 0;
  }

  .user-avatar {
    width: 96px;
    height: 96px;
    border-radius: 50%;
    object-fit: cover;
    background: var(--surface-muted);
  }

  .heading {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .title-link {
    font-size: 15px;
    font-weight: 600;
    color: var(--text);
    text-decoration: none;
    word-break: break-word;
  }

  .title-link:hover {
    color: var(--accent);
    text-decoration: underline;
  }

  .author-link {
    font-size: 13px;
    color: var(--text-muted);
    text-decoration: none;
  }

  .author-link:hover {
    color: var(--accent);
    text-decoration: underline;
  }

  .comment {
    margin: 0;
    font-size: 12.5px;
    color: var(--text-muted);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .flags-row {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .flag {
    font-size: 11px;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: 4px;
    background: var(--surface-muted);
    color: var(--text);
  }

  .flag-r18 {
    background: rgba(220, 38, 38, 0.16);
    color: var(--danger);
  }

  .flag-ai {
    background: rgba(124, 58, 237, 0.16);
    color: #8b5cf6;
  }

  .meta-list {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
  }

  .meta-row {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }

  .meta-row dt {
    color: var(--text-muted);
  }

  .meta-row dd {
    margin: 0;
    text-align: right;
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .section-title {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
  }

  .saved-badge {
    font-size: 11px;
    color: var(--accent);
    font-weight: 500;
  }

  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .tag-btn {
    font: inherit;
    font-size: 11.5px;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    cursor: pointer;
  }

  .tag-btn:hover {
    border-color: var(--accent);
    color: var(--accent);
  }

  .note-input {
    width: 100%;
    font: inherit;
    font-size: 12.5px;
    padding: 7px 9px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    resize: vertical;
  }

  .folder-checks {
    display: flex;
    flex-direction: column;
    gap: 3px;
    max-height: 200px;
    overflow-y: auto;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
  }

  .folder-group-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted);
    margin-top: 4px;
  }

  .folder-check {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    cursor: pointer;
    padding: 2px 0;
  }

  .actions {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 4px;
  }

  .action-btn {
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
    padding: 7px 12px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    text-align: center;
    text-decoration: none;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
  }

  .action-btn:hover:not(:disabled) {
    border-color: var(--accent);
    color: var(--accent);
  }

  .action-btn:disabled {
    opacity: 0.65;
    cursor: default;
  }

  .action-btn.danger {
    color: var(--danger);
    border-color: var(--danger);
  }

  .action-btn.following {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
  }

  .spinner {
    width: 12px;
    height: 12px;
    border: 2px solid currentColor;
    border-top-color: transparent;
    border-radius: 50%;
    animation: spin 700ms linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
