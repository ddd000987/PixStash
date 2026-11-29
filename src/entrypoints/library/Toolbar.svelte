<script lang="ts">
  import { onDestroy } from 'svelte';
  import {
    hasActiveArchiveFilters,
    type ArchiveStatusFilter,
    type ArchiveVisibilityFilter,
  } from '../../lib/library/archiveQuery';
  import {
    hasActiveFilters,
    type DeletedFilter,
    type ItemKind,
    type RatingFilter,
    type Sort,
    type TriFilter,
  } from '../../lib/library/query';
  import { pagerItems, type AuthorTab } from '../../lib/pixiv/userWorks';
  import { hasSignIn } from '../../lib/cloud/auth';
  import { getSyncStatus, onSyncStatusChanged } from '../../lib/cloud/status';
  import {
    UNSORTED_FOLDER_ID,
    type Folder,
    type Rating,
  } from '../../lib/types';
  import { runCloudSync } from './cloudSync';
  import Icon from './Icon.svelte';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();

  // "Sync now" next to Settings, shown while signed in to Google Drive.
  const cloudConfigured = hasSignIn();
  const showSync = $derived(cloudConfigured && app.cloudAccount !== null);
  let syncRunning = $state(false);
  let lastSyncedAt = $state<number | undefined>(undefined);

  // Native tooltip: the action on the first line, the last sync time below.
  const syncTitle = $derived(
    syncRunning
      ? app.tr('settings.cloud.syncing')
      : `${app.tr('toolbar.syncNow')}\n${
          lastSyncedAt
            ? app.tr('settings.cloud.lastSynced', {
                time: new Date(lastSyncedAt).toLocaleString(),
              })
            : app.tr('settings.cloud.neverSynced')
        }`,
  );

  $effect(() => {
    if (!showSync) return;
    let alive = true;
    void getSyncStatus().then((status) => {
      if (!alive) return;
      syncRunning = status.running;
      lastSyncedAt = status.lastSuccessAt;
    });
    const stop = onSyncStatusChanged((next) => {
      syncRunning = next.running;
      lastSyncedAt = next.lastSuccessAt;
    });
    return () => {
      alive = false;
      stop();
    };
  });

  function syncNow(): void {
    if (syncRunning) return;
    void runCloudSync(app, { toastErrors: true });
  }

  const KINDS: ItemKind[] = ['user', 'work', 'image', 'ugoira'];
  const RATING_FILTERS: readonly RatingFilter[] = [0, 1, 2, 3, 4, 5];
  const RATING_MENU_STARS: readonly Rating[] = [5, 4, 3, 2, 1];

  // Debounced search text
  let searchDraft = $state('');
  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  function clearSearchTimer() {
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
  }

  onDestroy(clearSearchTimer);

  $effect(() => {
    const ext = app.filters.text;
    if (!searchTimer && ext !== searchDraft) {
      searchDraft = ext;
    }
  });

  function onSearchInput(ev: Event) {
    const val = (ev.currentTarget as HTMLInputElement).value;
    searchDraft = val;
    clearSearchTimer();
    searchTimer = setTimeout(() => {
      searchTimer = null;
      app.filters = { ...app.filters, text: val };
    }, 150);
  }

  function toggleKind(kind: ItemKind) {
    const cur = app.filters.kinds;
    const next = cur.includes(kind)
      ? cur.filter((k) => k !== kind)
      : [...cur, kind];
    app.filters = { ...app.filters, kinds: next };
  }

  function toggleRating(rating: RatingFilter) {
    const cur = app.filters.ratings;
    const next = cur.includes(rating)
      ? cur.filter((r) => r !== rating)
      : [...cur, rating];
    app.filters = { ...app.filters, ratings: next };
  }

  // Tag suggestions dropdown
  let tagInput = $state('');
  let tagDropdownOpen = $state(false);
  const tagSuggestions = $derived.by(() => {
    const q = tagInput.trim().toLowerCase();
    return app.allTags
      .filter(
        (entry) =>
          !app.filters.tags.includes(entry.tag) &&
          (!q || entry.tag.toLowerCase().includes(q)),
      )
      .slice(0, 12);
  });

  function pickTag(tag: string) {
    app.addTagFilter(tag);
    tagInput = '';
    tagDropdownOpen = false;
  }

  function onTagKeydown(ev: KeyboardEvent) {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      const first = tagSuggestions[0];
      if (first) {
        pickTag(first.tag);
      } else if (tagInput.trim()) {
        pickTag(tagInput.trim());
      }
    } else if (ev.key === 'Escape') {
      tagDropdownOpen = false;
    }
  }

  // Author suggestions dropdown
  let authorInput = $state('');
  let authorDropdownOpen = $state(false);
  const activeAuthor = $derived(
    app.filters.authorId
      ? (app.allAuthors.find((a) => a.userId === app.filters.authorId) ?? {
          userId: app.filters.authorId,
          name: app.filters.authorId,
          count: 0,
        })
      : null,
  );
  const authorSuggestions = $derived.by(() => {
    const q = authorInput.trim().toLowerCase();
    return app.allAuthors
      .filter(
        (a) =>
          !q ||
          a.name.toLowerCase().includes(q) ||
          a.userId.includes(q),
      )
      .slice(0, 12);
  });

  function pickAuthor(userId: string) {
    app.filters = { ...app.filters, authorId: userId };
    authorInput = '';
    authorDropdownOpen = false;
  }

  function clearAuthor() {
    app.filters = { ...app.filters, authorId: null };
  }

  // Selection bar actions
  let addFolderMenuOpen = $state(false);
  let rateMenuOpen = $state(false);
  let rateBtnEl = $state<HTMLButtonElement | null>(null);
  let batchRefreshing = $state(false);

  const isArchiveView = $derived(app.view.kind === 'pixivBookmarks');
  const isAuthorView = $derived(app.view.kind === 'author');
  const AUTHOR_TABS: readonly AuthorTab[] = ['all', 'illust', 'manga'];
  const authorTabCounts = $derived.by(() => {
    const p = app.authorProfile;
    const illust = p?.illustIds.length ?? 0;
    const manga = p?.mangaIds.length ?? 0;
    return { all: illust + manga, illust, manga };
  });
  const pager = $derived(pagerItems(app.authorPage, app.authorPageCount));
  const filtersActive = $derived(
    hasActiveFilters(app.filters) ||
      (isArchiveView && hasActiveArchiveFilters(app.archiveFilters)),
  );
  const selectedCount = $derived(app.selection.selected.size);
  const selectionReadOnly = $derived.by(() => {
    if (
      app.view.kind === 'subscription' ||
      app.view.kind === 'pixivBookmarks' ||
      app.view.kind === 'author'
    ) {
      return true;
    }
    for (const key of app.selection.selected) {
      if (!app.isOwnItem(key)) return true;
    }
    return false;
  });

  const groupedFolders = $derived.by(() => {
    const groups: { label: string; folders: Folder[] }[] = [];
    // Unsorted membership is automatic for own items, so only offer it when
    // copying items from subscriptions or the Pixiv bookmarks archive.
    if (selectionReadOnly && app.unsortedFolder) {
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

  async function addSelectedToFolder(folder: Folder) {
    addFolderMenuOpen = false;
    const keys = [...app.selection.selected];
    if (keys.length === 0) return;
    if (app.view.kind === 'author') {
      await app.addAuthorItemsToFolder(keys, folder);
      return;
    }
    if (app.view.kind === 'pixivBookmarks') {
      const illustIds = keys
        .map((k) => (k.startsWith('work:') ? k.slice(5) : ''))
        .filter((id) => id.length > 0);
      if (illustIds.length === 0) return;
      const res = await app.runRequest({
        type: 'addFromArchive',
        folderId: folder.id,
        illustIds,
      });
      if (res) {
        app.pushToast(
          app.tr('sidebar.toastAddedToFolder', {
            count: res.added + res.existing,
            folder: app.folderDisplayName(folder),
          }),
        );
      }
      return;
    }
    if (selectionReadOnly) {
      const res = await app.runRequest({
        type: 'addFromSubscriptions',
        keys,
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
      return;
    }
    if (folder.id === UNSORTED_FOLDER_ID) return;
    const res = await app.runRequest({
      type: 'batchMemberships',
      keys,
      add: [folder.id],
      remove: [],
    });
    if (res && (res.added > 0 || res.removed > 0)) {
      app.pushToast(
        app.tr('sidebar.toastAddedToFolder', {
          count: keys.length,
          folder: app.folderDisplayName(folder),
        }),
      );
    }
  }

  async function removeSelectedFromCurrentFolder() {
    if (app.view.kind !== 'folder') return;
    const folderId = app.view.id;
    const folder = app.folders.find((f) => f.id === folderId);
    const keys = [...app.selection.selected];
    if (keys.length === 0) return;
    const res = await app.runRequest({
      type: 'batchMemberships',
      keys,
      add: [],
      remove: [folderId],
    });
    if (res) {
      app.pushToast(
        app.tr('selection.removedFromFolder', {
          count: keys.length,
          folder: app.folderDisplayName(folder),
        }),
      );
    }
  }

  async function refreshSelected() {
    const keys = [...app.selection.selected];
    if (keys.length === 0 || batchRefreshing) return;
    if (keys.length > 200) {
      app.pushToast(app.tr('error.tooMany'), 'error');
      return;
    }
    batchRefreshing = true;
    const toastId = app.pushToast(app.tr('selection.refreshing'), 'info', 0);
    try {
      const res = await app.runRequest({ type: 'refreshItems', keys });
      app.dismissToast(toastId);
      if (res) {
        const base = app.tr('selection.refreshResult', {
          refreshed: res.refreshed,
          failed: res.failed,
        });
        const msg =
          res.gone > 0
            ? `${base}${app.tr('list.separator')}${app.tr('selection.refreshResultGone', { count: res.gone })}`
            : base;
        app.pushToast(msg);
      }
    } finally {
      app.dismissToast(toastId);
      batchRefreshing = false;
    }
  }

  async function deleteSelectedFromArchive() {
    const ids = [...app.selection.selected]
      .map((k) => (k.startsWith('work:') ? k.slice(5) : ''))
      .filter((id) => id.length > 0);
    if (ids.length === 0) return;
    const ok = await app.confirm({
      title: app.tr('archive.confirmDeleteTitle'),
      body: app.tr('archive.confirmDeleteBody', { count: ids.length }),
      confirmLabel: app.tr('dialog.delete'),
      danger: true,
    });
    if (!ok) return;
    const res = await app.runRequest({ type: 'archiveDelete', ids });
    if (res) {
      app.clearSelection();
      app.pushToast(app.tr('selection.deleted', { count: res.removed }));
    }
  }

  export async function deleteSelected() {
    if (app.view.kind === 'pixivBookmarks') {
      await deleteSelectedFromArchive();
      return;
    }
    if (selectionReadOnly) return;
    const keys = [...app.selection.selected];
    if (keys.length === 0) return;
    const ok = await app.confirm({
      title: app.tr('selection.confirmDeleteTitle'),
      body: app.tr('selection.confirmDeleteBody', { count: keys.length }),
      confirmLabel: app.tr('dialog.delete'),
      danger: true,
    });
    if (!ok) return;
    const res = await app.runRequest({ type: 'removeItems', keys });
    if (res) {
      app.clearSelection();
      app.pushToast(app.tr('selection.deleted', { count: res.removed }));
    }
  }

  async function rateSelected(rating: Rating | null) {
    rateMenuOpen = false;
    const keys = [...app.selection.selected].filter((k) => app.isOwnItem(k));
    if (keys.length === 0) return;
    const res = await app.runRequest({
      type: 'setRating',
      keys,
      rating,
    });
    if (res) {
      app.pushToast(
        rating === null
          ? app.tr('selection.ratingCleared', { count: keys.length })
          : app.tr('selection.rated', {
              count: keys.length,
              rating: app.tr(`rating.n${rating}`),
            }),
      );
    }
  }

  async function toggleBlurR18() {
    await app.updateSettings({ blurR18: !app.settings.blurR18 });
  }
</script>

<svelte:window
  onclick={() => {
    tagDropdownOpen = false;
    authorDropdownOpen = false;
    addFolderMenuOpen = false;
    rateMenuOpen = false;
  }}
  onkeydown={(ev) => {
    if (ev.key === 'Escape') {
      addFolderMenuOpen = false;
      rateMenuOpen = false;
    }
  }}
/>

<header class="toolbar">
  <div class="toolbar-head">
    <div class="view-heading">
      {#if isAuthorView}
        <button
          type="button"
          class="icon-btn icon-btn-sm back-btn"
          aria-label={app.tr('author.back')}
          title={app.tr('author.back')}
          onclick={() => app.closeAuthor()}
        >
          <Icon name="back" size={18} />
        </button>
      {/if}
      <h2 class="page-title" title={app.viewTitle}>{app.viewTitle}</h2>
      <span class="caption">
        {app.tr('library.itemCount', {
          count: isAuthorView ? authorTabCounts.all : app.filteredItems.length,
        })}
      </span>
    </div>

    <div class="head-actions">
      <button
        type="button"
        class="btn btn-sm"
        aria-pressed={app.selectMode}
        onclick={() => app.setSelectMode(!app.selectMode)}
      >
        <Icon name="selectMode" />
        {app.tr('toolbar.selectMode')}
      </button>

      <button
        type="button"
        class="btn btn-sm"
        aria-pressed={app.settings.blurR18}
        onclick={() => void toggleBlurR18()}
      >
        <Icon name="eyeOff" />
        {app.tr('toolbar.blurR18')}
      </button>

      {#if showSync}
        <button
          type="button"
          class="icon-btn"
          aria-label={syncRunning
            ? app.tr('settings.cloud.syncing')
            : app.tr('toolbar.syncNow')}
          title={syncTitle}
          aria-busy={syncRunning}
          disabled={syncRunning}
          onclick={syncNow}
        >
          <Icon name="sync" size={20} class={syncRunning ? 'sync-spin' : ''} />
        </button>
      {/if}

      <button
        type="button"
        class="icon-btn"
        aria-label={app.tr('toolbar.settings')}
        title={app.tr('toolbar.settings')}
        onclick={() => app.openSettings()}
      >
        <Icon name="settings" size={20} />
      </button>
    </div>
  </div>

  {#if isAuthorView}
  <div class="toolbar-row author-row">
    <div class="kind-chips" role="group" aria-label={app.tr('author.tabs')}>
      {#each AUTHOR_TABS as tab (tab)}
        <button
          type="button"
          class="kind-chip"
          aria-pressed={app.authorTab === tab}
          onclick={() => app.setAuthorTab(tab)}
        >
          {app.tr(`author.tab.${tab}`)}
          {#if app.authorProfile}
            <span class="tab-count">{authorTabCounts[tab]}</span>
          {/if}
        </button>
      {/each}
    </div>
    {#if app.authorPageCount > 1}
      <nav class="pager" aria-label={app.tr('author.pages')}>
        <button
          type="button"
          class="icon-btn icon-btn-sm"
          aria-label={app.tr('author.prevPage')}
          title={app.tr('author.prevPage')}
          disabled={app.authorPage <= 1}
          onclick={() => app.setAuthorPage(app.authorPage - 1)}
        >
          <Icon name="chevronLeft" size={16} />
        </button>
        {#each pager as page, idx (page ?? `gap-${idx}`)}
          {#if page === null}
            <span class="pager-gap" aria-hidden="true">…</span>
          {:else}
            <button
              type="button"
              class="pager-btn"
              aria-current={page === app.authorPage ? 'page' : undefined}
              onclick={() => app.setAuthorPage(page)}
            >
              {page}
            </button>
          {/if}
        {/each}
        <button
          type="button"
          class="icon-btn icon-btn-sm"
          aria-label={app.tr('author.nextPage')}
          title={app.tr('author.nextPage')}
          disabled={app.authorPage >= app.authorPageCount}
          onclick={() => app.setAuthorPage(app.authorPage + 1)}
        >
          <Icon name="chevronRight" size={16} />
        </button>
      </nav>
    {/if}
  </div>
  {:else}
  <div class="toolbar-row">
    <div class="search-field search">
      <Icon name="search" class="search-icon" />
      <input
        type="search"
        class="input"
        aria-label={app.tr('toolbar.searchAria')}
        placeholder={app.tr('toolbar.searchPlaceholder')}
        value={searchDraft}
        oninput={onSearchInput}
      />
    </div>

    <div class="kind-chips" role="group">
      {#each KINDS as kind (kind)}
        <button
          type="button"
          class="kind-chip"
          aria-pressed={app.filters.kinds.includes(kind)}
          onclick={() => toggleKind(kind)}
        >
          {app.tr(`type.${kind}`)}
        </button>
      {/each}
    </div>

    {#if !isArchiveView}
      <div
        class="kind-chips rating-chips"
        role="group"
        aria-label={app.tr('toolbar.rating.filter')}
      >
        {#each RATING_FILTERS as rating (rating)}
          {@const label =
            rating === 0
              ? app.tr('rating.notRated')
              : app.tr('rating.short', { count: rating })}
          {@const fullName =
            rating === 0 ? undefined : app.tr(`rating.n${rating}`)}
          <button
            type="button"
            class="kind-chip"
            class:rating-star-chip={rating !== 0}
            aria-pressed={app.filters.ratings.includes(rating)}
            aria-label={fullName}
            title={fullName}
            onclick={() => toggleRating(rating)}
          >
            {label}
          </button>
        {/each}
      </div>
    {/if}

    <select
      class="select select-sm"
      aria-label={app.tr('toolbar.ai.any')}
      value={app.filters.ai}
      onchange={(ev) => {
        app.filters = {
          ...app.filters,
          ai: (ev.currentTarget as HTMLSelectElement).value as TriFilter,
        };
      }}
    >
      <option value="any">{app.tr('toolbar.ai.any')}</option>
      <option value="only">{app.tr('toolbar.ai.only')}</option>
      <option value="exclude">{app.tr('toolbar.ai.exclude')}</option>
    </select>

    <select
      class="select select-sm"
      aria-label={app.tr('toolbar.r18.any')}
      value={app.filters.r18}
      onchange={(ev) => {
        app.filters = {
          ...app.filters,
          r18: (ev.currentTarget as HTMLSelectElement).value as TriFilter,
        };
      }}
    >
      <option value="any">{app.tr('toolbar.r18.any')}</option>
      <option value="only">{app.tr('toolbar.r18.only')}</option>
      <option value="exclude">{app.tr('toolbar.r18.exclude')}</option>
    </select>

    {#if !isArchiveView}
      <select
        class="select select-sm"
        aria-label={app.tr('toolbar.deleted.any')}
        value={app.filters.deleted}
        onchange={(ev) => {
          app.filters = {
            ...app.filters,
            deleted: (ev.currentTarget as HTMLSelectElement)
              .value as DeletedFilter,
          };
        }}
      >
        <option value="any">{app.tr('toolbar.deleted.any')}</option>
        <option value="only">{app.tr('toolbar.deleted.only')}</option>
        <option value="hide">{app.tr('toolbar.deleted.hide')}</option>
      </select>
    {/if}

    {#if isArchiveView}
      <select
        class="select select-sm"
        aria-label={app.tr('archive.filter.statusAll')}
        value={app.archiveFilters.status}
        onchange={(ev) => {
          app.archiveFilters = {
            ...app.archiveFilters,
            status: (ev.currentTarget as HTMLSelectElement)
              .value as ArchiveStatusFilter,
          };
        }}
      >
        <option value="all">{app.tr('archive.filter.statusAll')}</option>
        <option value="deleted">{app.tr('archive.filter.statusDeleted')}</option>
        <option value="removed">{app.tr('archive.filter.statusRemoved')}</option>
      </select>

      <select
        class="select select-sm"
        aria-label={app.tr('archive.filter.visAll')}
        value={app.archiveFilters.visibility}
        onchange={(ev) => {
          app.archiveFilters = {
            ...app.archiveFilters,
            visibility: (ev.currentTarget as HTMLSelectElement)
              .value as ArchiveVisibilityFilter,
          };
        }}
      >
        <option value="all">{app.tr('archive.filter.visAll')}</option>
        <option value="public">{app.tr('archive.filter.visPublic')}</option>
        <option value="private">{app.tr('archive.filter.visPrivate')}</option>
      </select>
    {/if}

    <select
      class="select select-sm"
      aria-label={app.tr('toolbar.sort.addedDesc')}
      value={app.sort}
      onchange={(ev) => {
        app.sort = (ev.currentTarget as HTMLSelectElement).value as Sort;
      }}
    >
      <option value="addedDesc">{app.tr('toolbar.sort.addedDesc')}</option>
      <option value="addedAsc">{app.tr('toolbar.sort.addedAsc')}</option>
      <option value="createdDesc">{app.tr('toolbar.sort.createdDesc')}</option>
      <option value="createdAsc">{app.tr('toolbar.sort.createdAsc')}</option>
    </select>
  </div>

  <div class="toolbar-row">
    <!-- Tag filter -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="combo" onclick={(ev) => ev.stopPropagation()}>
      <input
        type="text"
        class="input input-sm combo-input"
        placeholder={app.tr('toolbar.tagsPlaceholder')}
        bind:value={tagInput}
        onfocus={() => (tagDropdownOpen = true)}
        oninput={() => (tagDropdownOpen = true)}
        onkeydown={onTagKeydown}
      />
      {#if tagDropdownOpen && tagSuggestions.length > 0}
        <div class="menu combo-list">
          {#each tagSuggestions as entry (entry.tag)}
            <button
              type="button"
              class="menu-item"
              onclick={() => pickTag(entry.tag)}
            >
              <span class="menu-label">{entry.tag}</span>
              <span class="menu-item-meta">{entry.count}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>

    <!-- Author filter -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="combo" onclick={(ev) => ev.stopPropagation()}>
      {#if activeAuthor}
        <span class="active-author">
          <span class="menu-label">{activeAuthor.name || activeAuthor.userId}</span>
          <button
            type="button"
            class="icon-btn icon-btn-xs"
            aria-label={app.tr('toolbar.clearAuthor')}
            onclick={clearAuthor}
          >
            <Icon name="close" size={12} />
          </button>
        </span>
      {:else}
        <input
          type="text"
          class="input input-sm combo-input"
          placeholder={app.tr('toolbar.authorPlaceholder')}
          bind:value={authorInput}
          onfocus={() => (authorDropdownOpen = true)}
          oninput={() => (authorDropdownOpen = true)}
          onkeydown={(ev) => {
            if (ev.key === 'Enter' && authorSuggestions[0]) {
              ev.preventDefault();
              pickAuthor(authorSuggestions[0].userId);
            } else if (ev.key === 'Escape') {
              authorDropdownOpen = false;
            }
          }}
        />
        {#if authorDropdownOpen && authorSuggestions.length > 0}
          <div class="menu combo-list">
            {#each authorSuggestions as author (author.userId)}
              <button
                type="button"
                class="menu-item"
                onclick={() => pickAuthor(author.userId)}
              >
                <span class="menu-label">
                  {author.name || app.tr('unknownUser')}
                </span>
                <span class="menu-item-meta">{author.count}</span>
              </button>
            {/each}
          </div>
        {/if}
      {/if}
    </div>

    {#each app.filters.tags as tag (tag)}
      <span class="tag active-tag">
        {tag}
        <button
          type="button"
          class="tag-x"
          aria-label={app.tr('toolbar.removeTag', { tag })}
          onclick={() => app.removeTagFilter(tag)}
        >
          <Icon name="close" size={12} />
        </button>
      </span>
    {/each}

    {#if filtersActive}
      <button
        type="button"
        class="btn-link"
        onclick={() => {
          clearSearchTimer();
          searchDraft = '';
          app.clearFilters();
        }}
      >
        {app.tr('toolbar.clearFilters')}
      </button>
    {/if}
  </div>
  {/if}

  {#if selectedCount > 0 || app.selectMode}
    <div class="selection-bar">
      <span class="sel-count">
        {#if selectedCount > 0}
          <Icon name="check" />
          {app.tr('selection.count', { count: selectedCount })}
        {:else}
          {app.tr('selection.hint')}
        {/if}
      </span>

      {#if selectedCount > 0}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="dropdown-wrap" onclick={(ev) => ev.stopPropagation()}>
          <button
            type="button"
            class="btn btn-sm btn-primary"
            disabled={groupedFolders.length === 0}
            aria-expanded={addFolderMenuOpen}
            onclick={() => {
              addFolderMenuOpen = !addFolderMenuOpen;
              if (addFolderMenuOpen) rateMenuOpen = false;
            }}
          >
            <Icon name="folderPlus" />
            {app.tr('selection.addToFolder')}
            <Icon name="chevronDown" size={14} />
          </button>
          {#if addFolderMenuOpen}
            <div class="menu folder-dropdown">
              {#each groupedFolders as group, idx (idx)}
                {#if group.label}
                  <div class="menu-heading">{group.label}</div>
                {/if}
                {#each group.folders as folder (folder.id)}
                  <button
                    type="button"
                    class="menu-item"
                    onclick={() => void addSelectedToFolder(folder)}
                  >
                    <span class="menu-label">{app.folderDisplayName(folder)}</span>
                  </button>
                {/each}
              {/each}
            </div>
          {/if}
        </div>

        {#if !selectionReadOnly}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="dropdown-wrap"
            onclick={(ev) => ev.stopPropagation()}
            onkeydown={(ev) => {
              if (ev.key === 'Escape' && rateMenuOpen) {
                ev.preventDefault();
                ev.stopPropagation();
                rateMenuOpen = false;
                rateBtnEl?.focus();
              }
            }}
          >
            <button
              bind:this={rateBtnEl}
              type="button"
              class="btn btn-sm sel-btn"
              aria-haspopup="menu"
              aria-expanded={rateMenuOpen}
              onclick={() => {
                rateMenuOpen = !rateMenuOpen;
                if (rateMenuOpen) addFolderMenuOpen = false;
              }}
            >
              <Icon name="star" />
              {app.tr('selection.rate')}
              <Icon name="chevronDown" size={14} />
            </button>
            {#if rateMenuOpen}
              <div class="menu rate-dropdown" role="menu">
                {#each RATING_MENU_STARS as star (star)}
                  <button
                    type="button"
                    class="menu-item"
                    role="menuitem"
                    onclick={() => void rateSelected(star)}
                  >
                    <span class="menu-label">{app.tr(`rating.n${star}`)}</span>
                    <span class="menu-item-meta" aria-hidden="true">
                      {app.tr('rating.short', { count: star })}
                    </span>
                  </button>
                {/each}
                <div class="menu-sep" role="separator"></div>
                <button
                  type="button"
                  class="menu-item"
                  role="menuitem"
                  onclick={() => void rateSelected(null)}
                >
                  <span class="menu-label">{app.tr('rating.clear')}</span>
                </button>
              </div>
            {/if}
          </div>

          {#if app.view.kind === 'folder' && app.view.id !== UNSORTED_FOLDER_ID}
            <button
              type="button"
              class="btn btn-sm sel-btn"
              onclick={() => void removeSelectedFromCurrentFolder()}
            >
              {app.tr('selection.removeFromFolder')}
            </button>
          {/if}

          <button
            type="button"
            class="btn btn-sm sel-btn"
            disabled={batchRefreshing}
            onclick={() => void refreshSelected()}
          >
            <Icon name="refresh" />
            {app.tr('selection.refresh')}
          </button>

          <button
            type="button"
            class="btn btn-sm sel-btn btn-danger-soft"
            onclick={() => void deleteSelected()}
          >
            <Icon name="trash" />
            {app.tr('selection.delete')}
          </button>
        {:else if isArchiveView}
          <button
            type="button"
            class="btn btn-sm sel-btn btn-danger-soft"
            onclick={() => void deleteSelectedFromArchive()}
          >
            <Icon name="trash" />
            {app.tr('archive.deleteFromArchive')}
          </button>
        {/if}
      {/if}

      <div class="spacer"></div>

      {#if selectedCount > 0}
        <button
          type="button"
          class="btn-link"
          onclick={() => app.clearSelection()}
        >
          {app.tr('selection.clear')}
        </button>
      {/if}
      {#if app.selectMode}
        <button
          type="button"
          class="btn btn-sm sel-btn"
          onclick={() => app.setSelectMode(false)}
        >
          {app.tr('selection.done')}
        </button>
      {/if}
    </div>
  {/if}
</header>

<style>
  .toolbar :global(.sync-spin) {
    animation: spin 1s linear infinite;
  }

  @media (prefers-reduced-motion: reduce) {
    .toolbar :global(.sync-spin) {
      animation: none;
    }
  }

  .toolbar {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px 24px 12px;
    background: var(--bg-canvas);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .toolbar-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }

  .view-heading {
    display: flex;
    align-items: baseline;
    gap: 12px;
    min-width: 0;
  }

  .head-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .toolbar-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .search {
    flex: 1 1 240px;
    min-width: 200px;
    max-width: 400px;
  }

  .search .input {
    height: 36px;
  }

  .kind-chips {
    display: flex;
    gap: 2px;
    padding: 2px;
    border-radius: var(--radius-full);
    background: var(--fill);
  }

  .kind-chip {
    height: 32px;
    padding: 0 14px;
    border: none;
    border-radius: var(--radius-full);
    background: transparent;
    color: var(--text-2);
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
    white-space: nowrap;
    transition:
      background-color var(--dur-fast) var(--ease-standard),
      color var(--dur-fast) var(--ease-standard);
  }

  .kind-chip:hover {
    color: var(--text-1);
    background: var(--fill-hover);
  }

  .kind-chip[aria-pressed='true'] {
    background: var(--color-brand);
    color: var(--color-on-brand);
  }

  .view-heading .back-btn {
    align-self: center;
    margin-right: -4px;
  }

  .author-row {
    justify-content: space-between;
  }

  .tab-count {
    margin-left: 6px;
    font-weight: 400;
    opacity: 0.8;
  }

  .pager {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .pager-btn {
    min-width: 32px;
    height: 32px;
    padding: 0 8px;
    border: none;
    border-radius: var(--radius-full);
    background: transparent;
    color: var(--text-2);
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
  }

  .pager-btn:hover {
    color: var(--text-1);
    background: var(--fill-hover);
  }

  .pager-btn[aria-current='page'] {
    background: var(--text-1);
    color: var(--bg-canvas);
  }

  .pager-gap {
    min-width: 20px;
    text-align: center;
    color: var(--text-3);
  }

  .rating-chips {
    flex-wrap: wrap;
    max-width: 100%;
  }

  .rating-star-chip {
    padding: 0 10px;
  }

  .combo {
    position: relative;
  }

  .combo-input {
    width: 180px;
  }

  .combo-list {
    left: 0;
    top: 100%;
    margin-top: 4px;
    min-width: 220px;
    max-height: 260px;
  }

  .active-author {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    height: 32px;
    max-width: 220px;
    padding: 0 4px 0 12px;
    border-radius: var(--radius-full);
    background: var(--color-brand-tint);
    color: var(--color-brand);
    font-size: 13px;
    font-weight: 700;
  }

  .active-author .icon-btn {
    color: inherit;
  }

  .active-tag {
    cursor: default;
    background: var(--color-brand-tint);
  }

  .selection-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 6px 8px 6px 16px;
    border-radius: var(--radius-full);
    background: var(--color-brand-tint);
  }

  .sel-count {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-right: 4px;
    font-size: 14px;
    font-weight: 700;
    color: var(--color-brand);
  }

  .sel-btn {
    background: var(--bg-raised);
  }

  .sel-btn:hover:not(:disabled) {
    background: var(--bg-surface);
  }

  .spacer {
    flex: 1;
  }

  .dropdown-wrap {
    position: relative;
  }

  .folder-dropdown {
    left: 0;
    top: 100%;
    margin-top: 4px;
    min-width: 220px;
  }

  .rate-dropdown {
    left: 0;
    top: 100%;
    margin-top: 4px;
    min-width: 168px;
  }

  .menu-sep {
    height: 1px;
    margin: 4px 8px;
    background: var(--border);
  }
</style>
