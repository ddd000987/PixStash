<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { itemKind } from '../../lib/library/query';
  import { sendRequest } from '../../lib/messages';
  import {
    UNSORTED_FOLDER_ID,
    type Folder,
    type Item,
    type Rating,
  } from '../../lib/types';
  import {
    formatDate,
    isItemR18,
    pixivAuthorUrl,
    pixivUrl,
    remoteThumbUrl,
  } from './helpers';
  import Icon from './Icon.svelte';
  import type { LibraryState } from './state.svelte';
  import UgoiraPlayer from './UgoiraPlayer.svelte';

  let { app, item }: { app: LibraryState; item: Item } = $props();

  const STARS: readonly Rating[] = [1, 2, 3, 4, 5];

  let noteDraft = $state('');
  let lastSavedNote = $state('');
  let noteSavedVisible = $state(false);
  let noteTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingNote: { key: string; value: string } | null = null;
  let savedIndicatorTimer: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;
  let refreshingKeys = $state<ReadonlySet<string>>(new Set());
  let addFolderMenuOpen = $state(false);
  let hoverRating = $state<Rating | null>(null);

  const currentKey = $derived(item.key);
  const serverNote = $derived(item.note ?? '');
  const refreshing = $derived(refreshingKeys.has(currentKey));
  const isOwn = $derived(app.isOwnItem(currentKey));
  const canRequestThumb = $derived(isOwn || app.isArchiveItem(currentKey));
  const subscriptionName = $derived(
    isOwn ? null : app.subscriptionOfItem(currentKey),
  );
  const archiveRecord = $derived(app.archiveOfItem(currentKey));
  const isArchiveDetail = $derived(
    !isOwn &&
      archiveRecord !== null &&
      (app.view.kind === 'pixivBookmarks' ||
        (app.view.kind !== 'author' && subscriptionName === null)),
  );
  const isDeletedArchive = $derived(archiveRecord?.deletedAt !== undefined);
  const isGone = $derived(item.type !== 'user' && item.goneAt !== undefined);

  // Reset per-item UI state only when the focused item key changes; flush any
  // pending debounced note save for the previous item before switching.
  $effect(() => {
    const key = currentKey;
    const initialNote = untrack(() => item.note ?? '');
    noteDraft = initialNote;
    lastSavedNote = initialNote;
    noteSavedVisible = false;
    addFolderMenuOpen = false;
    hoverRating = null;
    if (savedIndicatorTimer) {
      clearTimeout(savedIndicatorTimer);
      savedIndicatorTimer = null;
    }

    return () => {
      if (noteTimer) {
        clearTimeout(noteTimer);
        noteTimer = null;
      }
      if (pendingNote && pendingNote.key === key) {
        const { value } = pendingNote;
        pendingNote = null;
        void saveNoteNow(key, value);
      }
    };
  });

  // Sync external note updates for the same item only when there are no unsaved edits.
  $effect(() => {
    const next = serverNote;
    untrack(() => {
      if (noteDraft === lastSavedNote) {
        noteDraft = next;
      }
      lastSavedNote = next;
    });
  });

  $effect(() => {
    const key = currentKey;
    if (canRequestThumb) {
      app.thumbLoader.request([key]);
    }
  });

  onDestroy(() => {
    destroyed = true;
    if (noteTimer) {
      clearTimeout(noteTimer);
      noteTimer = null;
    }
    if (savedIndicatorTimer) {
      clearTimeout(savedIndicatorTimer);
      savedIndicatorTimer = null;
    }
  });

  const cachedThumb = $derived(app.getThumbUrl(item.key));
  const thumbSrc = $derived(
    typeof cachedThumb === 'string'
      ? cachedThumb
      : isDeletedArchive || isGone
        ? ''
        : remoteThumbUrl(item),
  );
  const blurred = $derived(app.settings.blurR18 && isItemR18(item));
  const kind = $derived(itemKind(item));
  const href = $derived(pixivUrl(item));
  const currentRating = $derived(item.rating ?? null);
  const displayedRating = $derived(hoverRating ?? currentRating ?? 0);
  const ratingGroupLabel = $derived(
    app.tr('rating.current', {
      rating: currentRating
        ? app.tr(`rating.n${currentRating}`)
        : app.tr('rating.notRated'),
    }),
  );
  const memberSet = $derived(
    new Set(app.membershipIndex.byItem.get(item.key) ?? []),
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
    if (pendingNote?.key === targetKey) {
      pendingNote = null;
    }
    const trimmed = value.trim();
    if (trimmed === lastSavedNote.trim()) return;
    const res = await app.runRequest({
      type: 'updateNote',
      key: targetKey,
      note: value,
    });
    if (res && !destroyed && currentKey === targetKey) {
      lastSavedNote = trimmed;
      noteSavedVisible = true;
      if (savedIndicatorTimer) clearTimeout(savedIndicatorTimer);
      savedIndicatorTimer = setTimeout(() => {
        savedIndicatorTimer = null;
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
    pendingNote = { key, value: val };
    noteTimer = setTimeout(() => {
      noteTimer = null;
      pendingNote = null;
      void saveNoteNow(key, val);
    }, 600);
  }

  async function setStar(star: Rating) {
    const next = item.rating === star ? null : star;
    hoverRating = null;
    await app.runRequest({
      type: 'setRating',
      keys: [item.key],
      rating: next,
    });
  }

  async function toggleFolder(folderId: string, checked: boolean) {
    await app.runRequest({
      type: 'updateMemberships',
      key: item.key,
      add: checked ? [folderId] : [],
      remove: checked ? [] : [folderId],
    });
  }

  async function refresh() {
    const key = item.key;
    if (refreshingKeys.has(key)) return;
    const next = new Set(refreshingKeys);
    next.add(key);
    refreshingKeys = next;
    try {
      const res = await sendRequest({ type: 'refreshItem', key });
      if (!res) {
        app.pushToast(app.tr('error.generic'), 'error');
      } else if (res.ok) {
        app.pushToast(app.tr('detail.refreshed'));
      } else if (res.error === 'gone') {
        app.pushToast(app.tr('detail.refreshGone'));
      } else {
        app.pushToast(app.formatError(res), 'error');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      app.pushToast(app.tr('error.genericDetail', { message }), 'error');
    } finally {
      const after = new Set(refreshingKeys);
      after.delete(key);
      refreshingKeys = after;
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
  async function addToFolder(folder: Folder) {
    addFolderMenuOpen = false;
    if (app.view.kind === 'author') {
      await app.addAuthorItemsToFolder([item.key], folder);
      return;
    }
    const res =
      isArchiveDetail && archiveRecord
        ? await app.runRequest({
            type: 'addFromArchive',
            folderId: folder.id,
            illustIds: [archiveRecord.illustId],
          })
        : await app.runRequest({
            type: 'addFromSubscriptions',
            keys: [item.key],
            folderId: folder.id,
          });
    if (res) {
      app.pushToast(
        app.tr('sidebar.toastAddedToFolder', {
          count: res.added + res.existing,
          folder: app.folderDisplayName(folder),
        }),
      );
    }
  }

  async function deleteFromArchive() {
    if (!archiveRecord) return;
    const ok = await app.confirm({
      title: app.tr('archive.confirmDeleteTitle'),
      body: app.tr('archive.confirmDeleteBody', { count: 1 }),
      confirmLabel: app.tr('dialog.delete'),
      danger: true,
    });
    if (!ok) return;
    const res = await app.runRequest({
      type: 'archiveDelete',
      ids: [archiveRecord.illustId],
    });
    if (res) {
      app.closeDetail();
      app.pushToast(app.tr('selection.deleted', { count: res.removed }));
    }
  }
</script>

<svelte:window onclick={() => (addFolderMenuOpen = false)} />

{#snippet ownRatingRow()}
  <div
    class="rating-row"
    role="group"
    aria-label={ratingGroupLabel}
    onmouseleave={() => (hoverRating = null)}
  >
    {#each STARS as star (star)}
      {@const filled = star <= displayedRating}
      <button
        type="button"
        class="rating-star"
        class:filled
        aria-label={app.tr(`rating.n${star}`)}
        aria-pressed={currentRating === star}
        onmouseenter={() => (hoverRating = star)}
        onfocus={() => (hoverRating = star)}
        onblur={() => (hoverRating = null)}
        onclick={() => void setStar(star)}
      >
        <Icon name={filled ? 'starFilled' : 'star'} size={18} />
      </button>
    {/each}
  </div>
{/snippet}

<aside class="detail">
  <div class="detail-header">
    <span class="caption kind-label">{app.tr(`type.${kind}`)}</span>
    <button
      type="button"
      class="icon-btn icon-btn-sm"
      aria-label={app.tr('detail.close')}
      title={app.tr('detail.close')}
      onclick={() => app.closeDetail()}
    >
      <Icon name="close" size={18} />
    </button>
  </div>

  <div class="detail-body">
    {#if isArchiveDetail}
      <div class="sub-origin">
        <Icon name="bookmark" size={14} />
        <span>{app.tr('detail.pixivBookmark')}</span>
      </div>
    {:else if !isOwn && subscriptionName}
      <div class="sub-origin">
        <Icon name="cloud" size={14} />
        <span>{app.tr('detail.fromSubscription', { name: subscriptionName })}</span>
      </div>
    {/if}

    {#if isOwn && item.needsRefresh}
      <div class="banner banner-warning">
        <Icon name="alert" class="banner-icon" />
        <span>{app.tr('detail.needsRefreshWarning')}</span>
      </div>
    {/if}

    {#if item.type === 'user'}
      <div class="user-preview">
        {#if thumbSrc}
          <img class="user-avatar" src={thumbSrc} alt={app.itemTitle(item)} />
        {:else}
          <div class="user-avatar placeholder"></div>
        {/if}
        <a class="title-link" {href} target="_blank" rel="noopener noreferrer">
          {app.itemTitle(item)}
        </a>
        {#if isOwn}
          {@render ownRatingRow()}
        {/if}
      </div>

      {#if item.snapshot.comment}
        <p class="comment">{item.snapshot.comment}</p>
      {/if}

      {#if isOwn}
        <dl class="meta-list">
          <div class="meta-row">
            <dt>{app.tr('detail.added')}</dt>
            <dd>{formatDate(item.addedAt, app.activeLang)}</dd>
          </div>
        </dl>
      {/if}

      {#if !(app.view.kind === 'author' && app.view.userId === item.pixivId)}
        <button
          type="button"
          class="btn btn-sm btn-block"
          onclick={() => app.openAuthor(item.pixivId)}
        >
          <Icon name="users" />
          {app.tr('author.browse')}
        </button>
      {/if}
    {:else}
      <div class="preview-box">
        {#if kind === 'ugoira'}
          {#key item.key}
            <UgoiraPlayer
              {app}
              illustId={item.pixivId}
              posterSrc={thumbSrc || null}
              alt={app.itemTitle(item)}
              {blurred}
              disabled={isGone || isDeletedArchive}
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
        {#if item.snapshot.xRestrict > 0 || item.snapshot.aiType === 2 || (isOwn && isGone) || (isArchiveDetail && archiveRecord && (archiveRecord.deletedAt !== undefined || archiveRecord.removedAt !== undefined))}
          <div class="flags-row">
            {#if item.snapshot.xRestrict === 2}
              <span class="badge badge-r18">{app.tr('badge.r18g')}</span>
            {:else if item.snapshot.xRestrict === 1}
              <span class="badge badge-r18">{app.tr('badge.r18')}</span>
            {/if}
            {#if item.snapshot.aiType === 2}
              <span class="badge ai-badge">{app.tr('badge.ai')}</span>
            {/if}
            {#if (isOwn && isGone) || (isArchiveDetail && archiveRecord?.deletedAt !== undefined)}
              <span class="badge ai-badge">{app.tr('badge.deleted')}</span>
            {/if}
            {#if isArchiveDetail && archiveRecord?.removedAt !== undefined}
              <span class="badge ai-badge">{app.tr('badge.removed')}</span>
            {/if}
          </div>
        {/if}
        <a class="title-link" {href} target="_blank" rel="noopener noreferrer">
          {app.itemTitle(item)}
        </a>
        {#if item.snapshot.userId}
          <div class="author-row">
            <a
              class="author-link"
              href={pixivAuthorUrl(item.snapshot.userId)}
              target="_blank"
              rel="noopener noreferrer"
            >
              {item.snapshot.userName || app.tr('unknownUser')}
            </a>
          </div>
        {/if}
        {#if isOwn}
          {@render ownRatingRow()}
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
        {#if isArchiveDetail && archiveRecord}
          <div class="meta-row">
            <dt>{app.tr('detail.firstSeen')}</dt>
            <dd>{formatDate(archiveRecord.firstSeenAt, app.activeLang)}</dd>
          </div>
          <div class="meta-row">
            <dt>{app.tr('detail.lastSeen')}</dt>
            <dd>{formatDate(archiveRecord.lastSeenAt, app.activeLang)}</dd>
          </div>
          {#if archiveRecord.deletedAt !== undefined}
            <div class="meta-row">
              <dt>{app.tr('detail.deletedAt')}</dt>
              <dd>{formatDate(archiveRecord.deletedAt, app.activeLang)}</dd>
            </div>
          {/if}
          {#if archiveRecord.removedAt !== undefined}
            <div class="meta-row">
              <dt>{app.tr('detail.removedAt')}</dt>
              <dd>{formatDate(archiveRecord.removedAt, app.activeLang)}</dd>
            </div>
          {/if}
        {:else if isOwn || item.addedAt > 0}
          <div class="meta-row">
            <dt>{app.tr('detail.added')}</dt>
            <dd>{formatDate(item.addedAt, app.activeLang)}</dd>
          </div>
          {#if item.goneAt !== undefined}
            <div class="meta-row">
              <dt>{app.tr('detail.foundDeleted')}</dt>
              <dd>{formatDate(item.goneAt, app.activeLang)}</dd>
            </div>
          {/if}
        {/if}
      </dl>

      {#if item.snapshot.tags.length > 0}
        <section class="section">
          <h3 class="section-title">{app.tr('detail.tags')}</h3>
          <div class="tags">
            {#each item.snapshot.tags as tag (tag)}
              <button type="button" class="tag" onclick={() => app.addTagFilter(tag)}>
                {tag}
              </button>
            {/each}
          </div>
        </section>
      {/if}
    {/if}

    {#if isOwn}
      <section class="section">
        <div class="section-header">
          <label class="section-title" for="detail-note">{app.tr('detail.note')}</label>
          {#if noteSavedVisible}
            <span class="saved-badge">
              <Icon name="check" size={12} />
              {app.tr('detail.noteSaved')}
            </span>
          {/if}
        </div>
        <textarea
          id="detail-note"
          class="textarea note-input"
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
              <label class="check-row folder-check">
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
                <span class="folder-check-name">{app.folderDisplayName(folder)}</span>
              </label>
            {/each}
          {/each}
        </div>
      </section>
    {:else}
      {#if item.rating !== undefined}
        <section class="section">
          <h3 class="section-title">{app.tr('rating.publisher')}</h3>
          <div
            class="rating-readonly"
            role="img"
            aria-label={app.tr(`rating.n${item.rating}`)}
          >
            {#each STARS as star (star)}
              {@const filled = star <= item.rating}
              <span class="rating-star-static" class:filled aria-hidden="true">
                <Icon name={filled ? 'starFilled' : 'star'} size={18} />
              </span>
            {/each}
          </div>
        </section>
      {/if}

      {#if item.note}
        <section class="section">
          <h3 class="section-title">{app.tr('detail.publisherNote')}</h3>
          <p class="readonly-note">{item.note}</p>
        </section>
      {/if}
    {/if}

    <div class="actions">
      <a class="btn btn-sm btn-primary btn-block" {href} target="_blank" rel="noopener noreferrer">
        <Icon name="external" />
        {app.tr('detail.openPixiv')}
      </a>

      {#if isOwn}
        <div class="actions-row">
          <button
            type="button"
            class="btn btn-sm"
            disabled={refreshing}
            onclick={() => void refresh()}
          >
            {#if refreshing}
              <span class="spinner" aria-hidden="true"></span>
              {app.tr('detail.refreshing')}
            {:else}
              <Icon name="refresh" />
              {app.tr('detail.refresh')}
            {/if}
          </button>

          <button
            type="button"
            class="btn btn-sm btn-danger-soft"
            onclick={() => void deleteItem()}
          >
            <Icon name="trash" />
            {app.tr('detail.delete')}
          </button>
        </div>
      {:else}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="add-folder-wrap" onclick={(ev) => ev.stopPropagation()}>
          <button
            type="button"
            class="btn btn-sm btn-block"
            aria-expanded={addFolderMenuOpen}
            onclick={() => (addFolderMenuOpen = !addFolderMenuOpen)}
          >
            <Icon name="folderPlus" />
            {app.tr('selection.addToFolder')}
            <Icon name="chevronDown" size={14} />
          </button>
          {#if addFolderMenuOpen}
            <div class="menu detail-folder-menu">
              {#each groupedFolders as group, idx (idx)}
                {#if group.label}
                  <div class="menu-heading">{group.label}</div>
                {/if}
                {#each group.folders as folder (folder.id)}
                  <button
                    type="button"
                    class="menu-item"
                    onclick={() => void addToFolder(folder)}
                  >
                    <span class="menu-label">{app.folderDisplayName(folder)}</span>
                  </button>
                {/each}
              {/each}
            </div>
          {/if}
        </div>

        {#if isArchiveDetail && archiveRecord}
          <button
            type="button"
            class="btn btn-sm btn-block btn-danger-soft"
            onclick={() => void deleteFromArchive()}
          >
            <Icon name="trash" />
            {app.tr('archive.deleteFromArchive')}
          </button>
        {/if}
      {/if}
    </div>
  </div>
</aside>

<style>
  .detail {
    width: 360px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
    background: var(--bg-canvas);
    border-left: 1px solid var(--border);
  }

  .detail-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 56px;
    padding: 0 12px 0 24px;
    flex-shrink: 0;
  }

  .kind-label {
    font-weight: 700;
  }

  .detail-body {
    flex: 1;
    overflow-y: auto;
    padding: 0 24px 24px;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }

  .preview-box {
    width: 100%;
    max-height: 320px;
    overflow: hidden;
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .preview-img {
    display: block;
    width: 100%;
    max-height: 320px;
    object-fit: contain;
    transition: filter var(--dur-fast) var(--ease-standard);
  }

  .preview-img.blurred {
    filter: blur(22px);
    transform: scale(1.06);
  }

  .preview-placeholder {
    width: 100%;
    height: 200px;
  }

  .user-preview {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    padding-top: 8px;
    text-align: center;
  }

  .user-avatar {
    width: 112px;
    height: 112px;
    border-radius: 50%;
    object-fit: cover;
    background: var(--bg-surface);
  }

  .heading {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .title-link {
    font-size: 18px;
    font-weight: 700;
    line-height: 26px;
    color: var(--text-1);
    text-decoration: none;
    word-break: break-word;
  }

  .title-link:hover {
    text-decoration: underline;
  }

  .author-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .author-link {
    min-width: 0;
    font-size: 14px;
    color: var(--text-2);
    text-decoration: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .author-link:hover {
    color: var(--text-1);
    text-decoration: underline;
  }

  .comment {
    font-size: 13px;
    line-height: 20px;
    color: var(--text-2);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .flags-row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .ai-badge {
    border-radius: var(--radius-sm);
    background: var(--fill-hover);
    color: var(--text-2);
  }

  .meta-list {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 12px;
    line-height: 20px;
  }

  .meta-row {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }

  .meta-row dt {
    color: var(--text-3);
  }

  .meta-row dd {
    margin: 0;
    color: var(--text-2);
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .section-title {
    font-size: 14px;
    font-weight: 700;
    line-height: 22px;
    color: var(--text-1);
  }

  .saved-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--color-brand);
    font-weight: 700;
  }

  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .note-input {
    font-size: 13px;
    line-height: 20px;
  }

  .folder-checks {
    display: flex;
    flex-direction: column;
    max-height: 240px;
    overflow-y: auto;
    padding: 4px 0;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
  }

  .folder-group-label {
    padding: 8px 12px 2px;
    font-size: 12px;
    font-weight: 700;
    line-height: 20px;
    color: var(--text-3);
  }

  .folder-check {
    min-height: 36px;
    padding: 0 12px;
    font-size: 14px;
  }

  .folder-check:hover {
    background: var(--fill);
  }

  .folder-check-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .actions {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .actions-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .sub-origin {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    color: var(--text-2);
    font-size: 12px;
    line-height: 18px;
  }

  .readonly-note {
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    color: var(--text-2);
    font-size: 13px;
    line-height: 20px;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .rating-row {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    margin-top: 2px;
  }

  .rating-star {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: none;
    border-radius: var(--radius-full);
    background: transparent;
    color: var(--text-3);
    cursor: pointer;
    transition:
      color var(--dur-fast) var(--ease-standard),
      background-color var(--dur-fast) var(--ease-standard);
  }

  .rating-star:hover {
    background: var(--fill-hover);
  }

  .rating-star.filled {
    color: var(--color-brand);
  }

  .rating-readonly {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .rating-star-static {
    display: inline-flex;
    color: var(--text-3);
  }

  .rating-star-static.filled {
    color: var(--color-brand);
  }

  .add-folder-wrap {
    position: relative;
  }

  .detail-folder-menu {
    left: 0;
    right: 0;
    bottom: 100%;
    margin-bottom: 4px;
  }
</style>
