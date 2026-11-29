<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { itemKind } from '../../lib/library/query';
  import { sendRequest } from '../../lib/messages';
  import {
    itemKey,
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
  let folderPickerOpen = $state(false);
  let folderSearch = $state('');
  let folderSearchInput = $state<HTMLInputElement | null>(null);
  let hoverRating = $state<Rating | null>(null);
  let hoveredAuthorEl: HTMLElement | null = null;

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

  const orderedKeys = $derived(app.orderedKeys);
  const currentIndex = $derived(orderedKeys.indexOf(currentKey));
  const hasPrev = $derived(currentIndex > 0);
  const hasNext = $derived(
    currentIndex >= 0 && currentIndex < orderedKeys.length - 1,
  );
  const pinned = $derived(app.settings.detailPinned);

  // Reset per-item UI state only when the focused item key changes; flush any
  // pending debounced note save for the previous item before switching.
  $effect(() => {
    const key = currentKey;
    const initialNote = untrack(() => item.note ?? '');
    noteDraft = initialNote;
    lastSavedNote = initialNote;
    noteSavedVisible = false;
    addFolderMenuOpen = false;
    folderPickerOpen = false;
    folderSearch = '';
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
    if (hoveredAuthorEl) {
      app.authorCard.hoverEnd(hoveredAuthorEl);
      hoveredAuthorEl = null;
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
  const authorAvatarSrc = $derived.by(() => {
    if (item.type === 'user' || !item.snapshot.userId) return '';
    const uKey = itemKey.user(item.snapshot.userId);
    const cached = app.getThumbUrl(uKey);
    if (typeof cached === 'string') return cached;
    const userItem = app.itemByKey.get(uKey);
    return userItem?.type === 'user' ? userItem.snapshot.avatarUrl : '';
  });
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
  const categoryById = $derived(
    new Map(app.categories.map((c) => [c.id, c])),
  );

  const itemFolders = $derived.by(() => {
    const list: { folder: Folder; categoryName: string | null }[] = [];
    for (const folder of app.folders) {
      if (folder.id === UNSORTED_FOLDER_ID) continue;
      if (!memberSet.has(folder.id)) continue;
      const cat = folder.categoryId
        ? (categoryById.get(folder.categoryId) ?? null)
        : null;
      list.push({ folder, categoryName: cat?.name ?? null });
    }
    return list;
  });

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

  const pickerGroupedFolders = $derived.by(() => {
    const q = folderSearch.trim().toLowerCase();
    const groups: { label: string; folders: Folder[] }[] = [];
    for (const cat of app.categories) {
      const list = app.folders.filter((f) => {
        if (f.categoryId !== cat.id || f.id === UNSORTED_FOLDER_ID) return false;
        if (!q) return true;
        return `${cat.name} ${app.folderDisplayName(f)}`
          .toLowerCase()
          .includes(q);
      });
      if (list.length > 0) {
        groups.push({ label: cat.name, folders: list });
      }
    }
    const uncatLabel = app.tr('sidebar.noCategory');
    const uncat = app.folders.filter((f) => {
      if (f.categoryId !== null || f.id === UNSORTED_FOLDER_ID) return false;
      if (!q) return true;
      return `${uncatLabel} ${app.folderDisplayName(f)}`
        .toLowerCase()
        .includes(q);
    });
    if (uncat.length > 0) {
      groups.push({ label: uncatLabel, folders: uncat });
    }
    return groups;
  });

  function step(delta: -1 | 1) {
    const nextKey = orderedKeys[currentIndex + delta];
    if (nextKey) {
      app.focusedKey = nextKey;
    }
  }

  function togglePin() {
    void app.updateSettings({ detailPinned: !pinned });
  }

  async function toggleFolderPicker() {
    folderPickerOpen = !folderPickerOpen;
    folderSearch = '';
    if (folderPickerOpen) {
      await tick();
      folderSearchInput?.focus();
    }
  }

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
    class="stars"
    role="group"
    aria-label={ratingGroupLabel}
    onmouseleave={() => (hoverRating = null)}
  >
    {#each STARS as star (star)}
      {@const filled = star <= displayedRating}
      <button
        type="button"
        class:on={filled}
        aria-label={app.tr(`rating.n${star}`)}
        aria-pressed={currentRating === star}
        onmouseenter={() => (hoverRating = star)}
        onfocus={() => (hoverRating = star)}
        onblur={() => (hoverRating = null)}
        onclick={() => void setStar(star)}
      >
        <Icon name={filled ? 'starFilled' : 'star'} size={20} />
      </button>
    {/each}
  </div>
{/snippet}

<aside class="drawer" class:pinned aria-label={app.itemTitle(item)}>
  <div class="dr-head">
    <button
      type="button"
      class="icon-btn icon-btn-sm dr-head-btn"
      aria-label={app.tr('detail.prev')}
      title={app.tr('detail.prev')}
      disabled={!hasPrev}
      onclick={() => step(-1)}
    >
      <Icon name="chevronLeft" size={18} />
    </button>
    <button
      type="button"
      class="icon-btn icon-btn-sm dr-head-btn"
      aria-label={app.tr('detail.next')}
      title={app.tr('detail.next')}
      disabled={!hasNext}
      onclick={() => step(1)}
    >
      <Icon name="chevronRight" size={18} />
    </button>
    {#if currentIndex >= 0 && orderedKeys.length > 0}
      <span class="dr-pos">
        {app.tr('detail.position', {
          index: currentIndex + 1,
          total: orderedKeys.length,
        })}
      </span>
    {/if}
    <span class="dr-spacer"></span>
    <button
      type="button"
      class="icon-btn icon-btn-sm dr-head-btn pin-btn"
      aria-pressed={pinned}
      aria-label={pinned ? app.tr('detail.unpin') : app.tr('detail.pin')}
      title={pinned ? app.tr('detail.unpin') : app.tr('detail.pin')}
      onclick={togglePin}
    >
      <Icon name="pin" size={18} />
    </button>
    <a
      class="icon-btn icon-btn-sm dr-head-btn"
      {href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={app.tr('detail.openPixiv')}
      title={app.tr('detail.openPixiv')}
    >
      <Icon name="external" size={18} />
    </a>
    <button
      type="button"
      class="icon-btn icon-btn-sm dr-head-btn"
      aria-label={app.tr('detail.close')}
      title={app.tr('detail.close')}
      onclick={() => app.closeDetail()}
    >
      <Icon name="close" size={18} />
    </button>
  </div>

  <div class="dr-body">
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
        <h2 class="dr-title">
          <a class="title-link" {href} target="_blank" rel="noopener noreferrer">
            {app.itemTitle(item)}
          </a>
        </h2>
        <div class="dr-meta-strip">
          <span class="dr-badge">{app.tr(`type.${kind}`)}</span>
        </div>
        {#if isOwn}
          {@render ownRatingRow()}
        {/if}
      </div>

      {#if item.snapshot.comment}
        <p class="comment">{item.snapshot.comment}</p>
      {/if}

      {#if isOwn}
        <dl class="meta">
          <dt>{app.tr('detail.added')}</dt>
          <dd>{formatDate(item.addedAt, app.activeLang)}</dd>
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
      <div class="dr-preview">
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
          {#if blurred}
            <span class="blur-label" aria-hidden="true">
              {item.snapshot.xRestrict === 2
                ? app.tr('badge.r18g')
                : app.tr('badge.r18')}
            </span>
          {/if}
        {:else}
          <div class="preview-placeholder"></div>
        {/if}
      </div>

      <div class="dr-heading">
        <h2 class="dr-title">
          <a class="title-link" {href} target="_blank" rel="noopener noreferrer">
            {app.itemTitle(item)}
          </a>
        </h2>

        <div class="dr-meta-strip">
          {#if item.snapshot.userId}
            <a
              class="dr-author"
              href={pixivAuthorUrl(item.snapshot.userId)}
              target="_blank"
              rel="noopener noreferrer"
              onmouseenter={(ev) => {
                const el = ev.currentTarget as HTMLElement;
                hoveredAuthorEl = el;
                app.authorCard.hoverStart(
                  el,
                  item.snapshot.userId,
                  item.snapshot.userName,
                  ev.buttons,
                );
              }}
              onmouseleave={(ev) => {
                const el = ev.currentTarget as HTMLElement;
                if (hoveredAuthorEl === el) hoveredAuthorEl = null;
                app.authorCard.hoverEnd(el);
              }}
            >
              {#if authorAvatarSrc}
                <img class="av" src={authorAvatarSrc} alt="" />
              {:else}
                <span class="av av-fallback" aria-hidden="true">
                  <Icon name="users" size={12} />
                </span>
              {/if}
              <span class="dr-author-name">
                {item.snapshot.userName || app.tr('unknownUser')}
              </span>
            </a>
          {/if}

          <span class="dr-badge">
            {app.tr(`type.${kind}`)}{#if item.snapshot.pageCount > 1}
              {' · '}
              {item.type === 'image'
                ? app.tr('detail.page', {
                    page: item.page + 1,
                    total: Math.max(1, item.snapshot.pageCount),
                  })
                : item.snapshot.pageCount}
            {/if}
          </span>

          {#if item.snapshot.xRestrict === 2}
            <span class="badge badge-r18">{app.tr('badge.r18g')}</span>
          {:else if item.snapshot.xRestrict === 1}
            <span class="badge badge-r18">{app.tr('badge.r18')}</span>
          {/if}

          {#if item.snapshot.aiType === 2}
            <span class="dr-badge">{app.tr('badge.ai')}</span>
          {/if}

          {#if (isOwn && isGone) || (isArchiveDetail && archiveRecord?.deletedAt !== undefined)}
            <span class="dr-badge dr-badge-del">{app.tr('badge.deleted')}</span>
          {/if}

          {#if isArchiveDetail && archiveRecord?.removedAt !== undefined}
            <span class="dr-badge dr-badge-del">{app.tr('badge.removed')}</span>
          {/if}
        </div>

        {#if isOwn}
          {@render ownRatingRow()}
        {/if}
      </div>

      <dl class="meta">
        {#if item.type === 'image'}
          <dt>{app.tr('type.image')}</dt>
          <dd>
            {app.tr('detail.page', {
              page: item.page + 1,
              total: Math.max(1, item.snapshot.pageCount),
            })}
          </dd>
        {/if}
        {#if item.snapshot.width > 0 && item.snapshot.height > 0}
          <dt>px</dt>
          <dd>
            {app.tr('detail.size', {
              width: item.snapshot.width,
              height: item.snapshot.height,
            })}
          </dd>
        {/if}
        {#if item.snapshot.createDate}
          <dt>{app.tr('detail.created')}</dt>
          <dd>{formatDate(item.snapshot.createDate, app.activeLang)}</dd>
        {/if}
        {#if isArchiveDetail && archiveRecord}
          <dt>{app.tr('detail.firstSeen')}</dt>
          <dd>{formatDate(archiveRecord.firstSeenAt, app.activeLang)}</dd>
          <dt>{app.tr('detail.lastSeen')}</dt>
          <dd>{formatDate(archiveRecord.lastSeenAt, app.activeLang)}</dd>
          {#if archiveRecord.deletedAt !== undefined}
            <dt>{app.tr('detail.deletedAt')}</dt>
            <dd>{formatDate(archiveRecord.deletedAt, app.activeLang)}</dd>
          {/if}
          {#if archiveRecord.removedAt !== undefined}
            <dt>{app.tr('detail.removedAt')}</dt>
            <dd>{formatDate(archiveRecord.removedAt, app.activeLang)}</dd>
          {/if}
        {:else if isOwn || item.addedAt > 0}
          <dt>{app.tr('detail.added')}</dt>
          <dd>{formatDate(item.addedAt, app.activeLang)}</dd>
          {#if item.goneAt !== undefined}
            <dt>{app.tr('detail.foundDeleted')}</dt>
            <dd>{formatDate(item.goneAt, app.activeLang)}</dd>
          {/if}
        {/if}
      </dl>

      {#if item.snapshot.tags.length > 0}
        <section class="dr-sec">
          <h3>{app.tr('detail.tags')}</h3>
          <div class="chip-set">
            {#each item.snapshot.tags as tag (tag)}
              <button
                type="button"
                class="dr-tag"
                onclick={() => app.addTagFilter(tag)}
              >
                #{tag}
              </button>
            {/each}
          </div>
        </section>
      {/if}
    {/if}

    {#if isOwn}
      <section class="dr-sec">
        <h3>
          <label for="detail-note">{app.tr('detail.note')}</label>
          {#if noteSavedVisible}
            <span class="saved-badge">
              <Icon name="check" size={12} />
              {app.tr('detail.noteSaved')}
            </span>
          {/if}
        </h3>
        <textarea
          id="detail-note"
          class="note"
          rows="3"
          placeholder={app.tr('detail.notePlaceholder')}
          value={noteDraft}
          oninput={onNoteInput}
          onblur={() => void saveNoteNow(item.key, noteDraft)}
        ></textarea>
      </section>

      <section class="dr-sec">
        <h3>
          <span>{app.tr('detail.folders')}</span>
          <button
            type="button"
            class="btn-link"
            aria-expanded={folderPickerOpen}
            onclick={() => void toggleFolderPicker()}
          >
            {folderPickerOpen
              ? app.tr('detail.folderPickerDone')
              : `+ ${app.tr('detail.addToFolder')}`}
          </button>
        </h3>

        <div class="chip-set">
          {#each itemFolders as entry (entry.folder.id)}
            <span class="folder-chip">
              <span class="folder-chip-label">
                {#if entry.categoryName}
                  <span class="path">{entry.categoryName} › </span>
                {/if}
                {app.folderDisplayName(entry.folder)}
              </span>
              <button
                type="button"
                aria-label={app.tr('detail.removeFromFolder', {
                  folder: app.folderDisplayName(entry.folder),
                })}
                onclick={() => void toggleFolder(entry.folder.id, false)}
              >
                <Icon name="close" size={14} />
              </button>
            </span>
          {:else}
            <span class="dr-empty">{app.tr('detail.noFolders')}</span>
          {/each}
        </div>

        {#if folderPickerOpen}
          <div class="fpicker">
            <label class="visually-hidden" for="detail-folder-search">
              {app.tr('detail.folderSearch')}
            </label>
            <input
              id="detail-folder-search"
              bind:this={folderSearchInput}
              class="fpicker-field"
              type="search"
              placeholder={app.tr('detail.folderSearch')}
              bind:value={folderSearch}
            />
            <div class="fpicker-list">
              {#each pickerGroupedFolders as group, idx (idx)}
                {#if group.label}
                  <div class="fpicker-cat">{group.label}</div>
                {/if}
                {#each group.folders as folder (folder.id)}
                  <label>
                    <input
                      type="checkbox"
                      checked={memberSet.has(folder.id)}
                      onchange={(ev) =>
                        void toggleFolder(
                          folder.id,
                          (ev.currentTarget as HTMLInputElement).checked,
                        )}
                    />
                    <span class="fpicker-name">
                      {app.folderDisplayName(folder)}
                    </span>
                  </label>
                {/each}
              {:else}
                <div class="fpicker-empty">{app.tr('picker.empty')}</div>
              {/each}
            </div>
          </div>
        {/if}
      </section>
    {:else}
      {#if item.rating !== undefined}
        <section class="dr-sec">
          <h3>{app.tr('rating.publisher')}</h3>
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
        <section class="dr-sec">
          <h3>{app.tr('detail.publisherNote')}</h3>
          <p class="readonly-note">{item.note}</p>
        </section>
      {/if}
    {/if}
  </div>

  <div class="dr-foot">
    {#if isOwn}
      <button
        type="button"
        class="btn btn-sm dr-btn-outline"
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
        class="btn btn-sm dr-btn-danger"
        onclick={() => void deleteItem()}
      >
        <Icon name="trash" />
        {app.tr('detail.delete')}
      </button>
    {:else}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="add-folder-wrap" onclick={(ev) => ev.stopPropagation()}>
        <button
          type="button"
          class="btn btn-sm dr-btn-outline"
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
          class="btn btn-sm dr-btn-danger"
          onclick={() => void deleteFromArchive()}
        >
          <Icon name="trash" />
          {app.tr('archive.deleteFromArchive')}
        </button>
      {/if}
    {/if}
  </div>
</aside>

<style>
  .drawer {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 25;
    width: 400px;
    max-width: 100%;
    background: var(--bg-raised);
    border-left: 1px solid var(--border);
    box-shadow: var(--shadow-modal);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .drawer.pinned {
    position: relative;
    box-shadow: none;
    flex: none;
    z-index: 1;
  }

  .dr-head {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 10px 10px 10px 14px;
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .dr-head-btn {
    border-radius: var(--radius-md);
  }

  .dr-head-btn[aria-pressed='true'] {
    background: var(--color-brand-tint);
    color: var(--color-brand);
  }

  .dr-head-btn[aria-pressed='true']:hover:not(:disabled) {
    background: var(--color-brand-tint-strong);
  }

  .dr-pos {
    font-size: 12px;
    color: var(--text-3);
    margin: 0 8px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .dr-spacer {
    flex: 1;
  }

  .dr-body {
    flex: 1;
    overflow-y: auto;
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }

  .dr-preview {
    position: relative;
    width: 100%;
    max-height: 380px;
    border-radius: var(--radius-md);
    overflow: hidden;
    background: var(--bg-surface);
    margin: 0 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .preview-img {
    display: block;
    max-width: 100%;
    max-height: 380px;
    width: auto;
    height: auto;
    object-fit: contain;
    transition: filter var(--dur-fast) var(--ease-standard);
  }

  .preview-img.blurred {
    filter: blur(22px);
    transform: scale(1.08);
  }

  .blur-label {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: #ffffff;
    font-weight: 700;
    font-size: 13px;
    letter-spacing: 0.08em;
    text-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
    pointer-events: none;
  }

  .preview-placeholder {
    width: 100%;
    height: 200px;
  }

  .user-preview {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding-top: 4px;
    text-align: center;
  }

  .user-avatar {
    width: 112px;
    height: 112px;
    border-radius: 50%;
    object-fit: cover;
    background: var(--bg-surface);
  }

  .dr-heading {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .dr-title {
    margin: 0;
    font-size: 18px;
    font-weight: 700;
    line-height: 1.35;
    text-wrap: balance;
    word-break: break-word;
  }

  .title-link {
    color: var(--text-1);
    text-decoration: none;
  }

  .title-link:hover {
    text-decoration: underline;
  }

  .dr-meta-strip {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .dr-author {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    max-width: 100%;
    padding: 0;
    color: var(--text-2);
    text-decoration: none;
    font-size: 14px;
  }

  .dr-author:hover {
    color: var(--color-brand);
  }

  .dr-author-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dr-author .av {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    object-fit: cover;
    flex-shrink: 0;
    background: var(--bg-surface);
  }

  .dr-author .av-fallback {
    display: inline-grid;
    place-items: center;
    background: var(--fill-hover);
    color: var(--text-3);
  }

  .dr-badge {
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 7px;
    border-radius: var(--radius-sm);
    background: var(--fill);
    color: var(--text-2);
    font-size: 11px;
    font-weight: 700;
    line-height: 22px;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .dr-badge-del {
    background: var(--fill-hover);
    color: var(--text-3);
  }

  .stars {
    display: flex;
    gap: 2px;
  }

  .stars button {
    width: 32px;
    height: 32px;
    border: 0;
    background: transparent;
    padding: 0;
    display: grid;
    place-items: center;
    color: var(--text-4);
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition:
      color var(--dur-fast) var(--ease-standard),
      background-color var(--dur-fast) var(--ease-standard);
  }

  .stars button.on {
    color: var(--color-warning);
  }

  .stars button:hover {
    background: var(--fill-hover);
  }

  .comment {
    font-size: 13px;
    line-height: 20px;
    color: var(--text-2);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .meta {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 6px 16px;
    margin: 0;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }

  .meta dt {
    color: var(--text-3);
  }

  .meta dd {
    margin: 0;
    color: var(--text-2);
    text-align: right;
  }

  .dr-sec {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .dr-sec h3 {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
    color: var(--text-3);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .saved-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--color-brand);
    font-weight: 700;
  }

  .chip-set {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .dr-tag {
    height: 28px;
    padding: 0 10px;
    border-radius: var(--radius-full);
    border: 0;
    background: var(--fill);
    color: var(--text-2);
    font-size: 13px;
    cursor: pointer;
    transition:
      background-color var(--dur-fast) var(--ease-standard),
      color var(--dur-fast) var(--ease-standard);
  }

  .dr-tag:hover {
    background: var(--color-brand-tint);
    color: var(--color-brand);
  }

  .note {
    width: 100%;
    min-height: 72px;
    resize: vertical;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--bg-canvas);
    color: var(--text-1);
    font-size: 13px;
    line-height: 20px;
    outline: none;
    transition:
      border-color var(--dur-fast) var(--ease-standard),
      box-shadow var(--dur-fast) var(--ease-standard);
  }

  .note::placeholder {
    color: var(--text-3);
  }

  .note:focus {
    border-color: var(--color-brand);
    box-shadow: var(--focus-ring);
  }

  .folder-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 30px;
    max-width: 100%;
    padding: 2px 4px 2px 10px;
    border-radius: var(--radius-md);
    background: var(--fill);
    color: var(--text-1);
    font-size: 13px;
  }

  .folder-chip-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .folder-chip .path {
    color: var(--text-3);
  }

  .folder-chip button {
    width: 22px;
    height: 22px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-3);
    display: grid;
    place-items: center;
    padding: 0;
    flex-shrink: 0;
    cursor: pointer;
  }

  .folder-chip button:hover {
    background: var(--fill-hover);
    color: var(--text-1);
  }

  .dr-empty {
    color: var(--text-3);
    font-size: 13px;
  }

  .fpicker {
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    overflow: hidden;
    background: var(--bg-canvas);
  }

  .fpicker-field {
    width: 100%;
    height: 34px;
    padding: 0 12px;
    border: 0;
    border-bottom: 1px solid var(--border);
    border-radius: 0;
    background: var(--bg-canvas);
    color: var(--text-1);
    font-size: 13px;
    outline: none;
  }

  .fpicker-field::placeholder {
    color: var(--text-3);
  }

  .fpicker-field:focus {
    border-bottom-color: var(--color-brand);
    box-shadow: none;
  }

  .fpicker-list {
    max-height: 220px;
    overflow-y: auto;
    padding: 4px;
  }

  .fpicker-cat {
    font-size: 12px;
    color: var(--text-3);
    padding: 8px 8px 2px;
  }

  .fpicker label {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 34px;
    padding: 0 8px;
    border-radius: var(--radius-sm);
    cursor: pointer;
    font-size: 13px;
  }

  .fpicker label:hover {
    background: var(--fill-hover);
  }

  .fpicker-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .fpicker-empty {
    padding: 12px 8px;
    font-size: 13px;
    color: var(--text-3);
    text-align: center;
  }

  .dr-foot {
    padding: 12px 18px;
    border-top: 1px solid var(--border);
    display: flex;
    align-items: center;
    gap: 8px;
    justify-content: space-between;
    flex-shrink: 0;
  }

  .dr-btn-outline {
    background: transparent;
    border: 1px solid var(--border-strong);
    color: var(--text-1);
  }

  .dr-btn-outline:hover:not(:disabled) {
    background: var(--fill-hover);
  }

  .dr-btn-danger {
    background: transparent;
    border: 1px solid color-mix(in srgb, var(--color-danger) 40%, transparent);
    color: var(--color-danger);
  }

  .dr-btn-danger:hover:not(:disabled) {
    background: var(--color-danger-tint);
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
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    color: var(--text-2);
    font-size: 13px;
    line-height: 20px;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .rating-readonly {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .rating-star-static {
    display: inline-flex;
    color: var(--text-4);
  }

  .rating-star-static.filled {
    color: var(--color-warning);
  }

  .add-folder-wrap {
    position: relative;
  }

  .detail-folder-menu {
    left: 0;
    min-width: 220px;
    bottom: 100%;
    margin-bottom: 4px;
  }

  @media (max-width: 1100px) {
    .pin-btn {
      display: none;
    }

    .drawer.pinned {
      position: absolute;
      box-shadow: var(--shadow-modal);
      z-index: 25;
    }
  }

  @media (max-width: 760px) {
    .drawer {
      width: 100%;
    }
  }
</style>
