<script lang="ts">
  import {
    hasActiveFilters,
    type ItemKind,
    type Sort,
    type TriFilter,
  } from '../../lib/library/query';
  import { UNSORTED_FOLDER_ID, type Folder } from '../../lib/types';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();

  const KINDS: ItemKind[] = ['user', 'work', 'image', 'ugoira'];

  // Debounced search text
  let searchDraft = $state('');
  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  $effect(() => {
    const ext = app.filters.text;
    if (!searchTimer && ext !== searchDraft) {
      searchDraft = ext;
    }
  });

  function onSearchInput(ev: Event) {
    const val = (ev.currentTarget as HTMLInputElement).value;
    searchDraft = val;
    if (searchTimer) clearTimeout(searchTimer);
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
  let batchRefreshing = $state(false);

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

  const filtersActive = $derived(hasActiveFilters(app.filters));
  const selectedCount = $derived(app.selection.selected.size);

  async function addSelectedToFolder(folder: Folder) {
    addFolderMenuOpen = false;
    const keys = [...app.selection.selected];
    if (keys.length === 0) return;
    const res = await app.runRequest({
      type: 'batchMemberships',
      keys,
      add: [folder.id],
      remove: [],
    });
    if (res) {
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
        app.pushToast(
          app.tr('selection.refreshResult', {
            refreshed: res.refreshed,
            failed: res.failed,
          }),
        );
      }
    } finally {
      app.dismissToast(toastId);
      batchRefreshing = false;
    }
  }

  export async function deleteSelected() {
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

  async function toggleBlurR18() {
    await app.updateSettings({ blurR18: !app.settings.blurR18 });
  }
</script>

<svelte:window
  onclick={() => {
    tagDropdownOpen = false;
    authorDropdownOpen = false;
    addFolderMenuOpen = false;
  }}
/>

<header class="toolbar">
  <div class="toolbar-row">
    <input
      type="search"
      class="search-input"
      aria-label={app.tr('toolbar.searchAria')}
      placeholder={app.tr('toolbar.searchPlaceholder')}
      value={searchDraft}
      oninput={onSearchInput}
    />

    <div class="chips" role="group">
      {#each KINDS as kind (kind)}
        <button
          type="button"
          class="chip"
          class:active={app.filters.kinds.includes(kind)}
          aria-pressed={app.filters.kinds.includes(kind)}
          onclick={() => toggleKind(kind)}
        >
          {app.tr(`type.${kind}`)}
        </button>
      {/each}
    </div>

    <select
      class="select"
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
      class="select"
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

    <select
      class="select"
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

    <div class="spacer"></div>

    <span class="result-count">
      {app.tr('library.itemCount', { count: app.filteredItems.length })}
    </span>

    <button
      type="button"
      class="tool-btn"
      class:active={app.selectMode}
      aria-pressed={app.selectMode}
      onclick={() => app.setSelectMode(!app.selectMode)}
    >
      {app.tr('toolbar.selectMode')}
    </button>

    <button
      type="button"
      class="tool-btn"
      class:active={app.settings.blurR18}
      aria-pressed={app.settings.blurR18}
      onclick={() => void toggleBlurR18()}
    >
      {app.tr('toolbar.blurR18')}
    </button>

    <button
      type="button"
      class="tool-btn icon-only"
      aria-label={app.tr('toolbar.settings')}
      title={app.tr('toolbar.settings')}
      onclick={() => app.openSettings()}
    >
      ⚙
    </button>
  </div>

  <div class="toolbar-row secondary">
    <!-- Tag filter -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="combo" onclick={(ev) => ev.stopPropagation()}>
      <input
        type="text"
        class="combo-input"
        placeholder={app.tr('toolbar.tagsPlaceholder')}
        bind:value={tagInput}
        onfocus={() => (tagDropdownOpen = true)}
        oninput={() => (tagDropdownOpen = true)}
        onkeydown={onTagKeydown}
      />
      {#if tagDropdownOpen && tagSuggestions.length > 0}
        <div class="combo-list">
          {#each tagSuggestions as entry (entry.tag)}
            <button
              type="button"
              class="combo-item"
              onclick={() => pickTag(entry.tag)}
            >
              <span class="combo-label">{entry.tag}</span>
              <span class="combo-count">{entry.count}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>

    {#each app.filters.tags as tag (tag)}
      <span class="active-chip">
        <span>#{tag}</span>
        <button
          type="button"
          class="chip-x"
          aria-label={app.tr('toolbar.removeTag', { tag })}
          onclick={() => app.removeTagFilter(tag)}
        >
          ×
        </button>
      </span>
    {/each}

    <!-- Author filter -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="combo" onclick={(ev) => ev.stopPropagation()}>
      {#if activeAuthor}
        <span class="active-chip">
          <span>{activeAuthor.name || activeAuthor.userId}</span>
          <button
            type="button"
            class="chip-x"
            aria-label={app.tr('toolbar.clearAuthor')}
            onclick={clearAuthor}
          >
            ×
          </button>
        </span>
      {:else}
        <input
          type="text"
          class="combo-input"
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
          <div class="combo-list">
            {#each authorSuggestions as author (author.userId)}
              <button
                type="button"
                class="combo-item"
                onclick={() => pickAuthor(author.userId)}
              >
                <span class="combo-label">
                  {author.name || app.tr('unknownUser')}
                </span>
                <span class="combo-count">{author.count}</span>
              </button>
            {/each}
          </div>
        {/if}
      {/if}
    </div>

    {#if filtersActive}
      <button
        type="button"
        class="link-btn"
        onclick={() => {
          searchDraft = '';
          app.clearFilters();
        }}
      >
        {app.tr('toolbar.clearFilters')}
      </button>
    {/if}
  </div>

  {#if selectedCount > 0 || app.selectMode}
    <div class="selection-bar">
      <span class="sel-count">
        {selectedCount > 0
          ? app.tr('selection.count', { count: selectedCount })
          : app.tr('selection.hint')}
      </span>

      {#if selectedCount > 0}

      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="dropdown-wrap" onclick={(ev) => ev.stopPropagation()}>
        <button
          type="button"
          class="sel-btn"
          onclick={() => (addFolderMenuOpen = !addFolderMenuOpen)}
        >
          {app.tr('selection.addToFolder')} ▾
        </button>
        {#if addFolderMenuOpen}
          <div class="folder-dropdown">
            {#each groupedFolders as group, idx (idx)}
              {#if group.label}
                <div class="dropdown-heading">{group.label}</div>
              {/if}
              {#each group.folders as folder (folder.id)}
                <button
                  type="button"
                  class="dropdown-item"
                  onclick={() => void addSelectedToFolder(folder)}
                >
                  {app.folderDisplayName(folder)}
                </button>
              {/each}
            {/each}
          </div>
        {/if}
      </div>

      {#if app.view.kind === 'folder' && app.view.id !== UNSORTED_FOLDER_ID}
        <button
          type="button"
          class="sel-btn"
          onclick={() => void removeSelectedFromCurrentFolder()}
        >
          {app.tr('selection.removeFromFolder')}
        </button>
      {/if}

      <button
        type="button"
        class="sel-btn"
        disabled={batchRefreshing}
        onclick={() => void refreshSelected()}
      >
        {app.tr('selection.refresh')}
      </button>

      <button
        type="button"
        class="sel-btn danger"
        onclick={() => void deleteSelected()}
      >
        {app.tr('selection.delete')}
      </button>
      {/if}

      <div class="spacer"></div>

      {#if selectedCount > 0}
        <button
          type="button"
          class="sel-btn"
          onclick={() => app.clearSelection()}
        >
          {app.tr('selection.clear')}
        </button>
      {/if}
      {#if app.selectMode}
        <button
          type="button"
          class="sel-btn"
          onclick={() => app.setSelectMode(false)}
        >
          {app.tr('selection.done')}
        </button>
      {/if}
    </div>
  {/if}
</header>

<style>
  .toolbar {
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    padding: 8px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex-shrink: 0;
  }

  .toolbar-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .search-input {
    min-width: 170px;
    flex: 1 1 200px;
    max-width: 300px;
    font: inherit;
    font-size: 13px;
    padding: 5px 10px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--text);
  }

  .chips {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .chip {
    font: inherit;
    font-size: 12px;
    padding: 4px 8px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    cursor: pointer;
  }

  .chip.active {
    background: var(--accent);
    border-color: var(--accent);
    color: #ffffff;
  }

  .select {
    font: inherit;
    font-size: 12px;
    padding: 5px 8px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
  }

  .spacer {
    flex: 1;
  }

  .result-count {
    font-size: 12px;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .tool-btn {
    font: inherit;
    font-size: 12px;
    padding: 5px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    cursor: pointer;
    white-space: nowrap;
  }

  .tool-btn.active {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }

  .tool-btn.icon-only {
    font-size: 15px;
    padding: 3px 9px;
  }

  .combo {
    position: relative;
  }

  .combo-input {
    width: 150px;
    font: inherit;
    font-size: 12px;
    padding: 4px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--text);
  }

  .combo-list {
    position: absolute;
    left: 0;
    top: 100%;
    margin-top: 4px;
    min-width: 200px;
    max-height: 240px;
    overflow-y: auto;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.2);
    padding: 4px;
    z-index: 40;
    display: flex;
    flex-direction: column;
  }

  .combo-item {
    border: none;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: 12px;
    padding: 5px 8px;
    border-radius: 5px;
    display: flex;
    justify-content: space-between;
    gap: 8px;
    cursor: pointer;
    text-align: left;
  }

  .combo-item:hover {
    background: var(--surface-muted);
  }

  .combo-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .combo-count {
    color: var(--text-muted);
    font-size: 11px;
    flex-shrink: 0;
  }

  .active-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 12px;
    font-weight: 500;
  }

  .chip-x {
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
    padding: 0 2px;
  }

  .link-btn {
    border: none;
    background: transparent;
    color: var(--accent);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
    padding: 2px 4px;
  }

  .link-btn:hover {
    text-decoration: underline;
  }

  .selection-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-radius: 8px;
    background: var(--accent-soft);
    border: 1px solid var(--accent);
  }

  .sel-count {
    font-size: 12px;
    font-weight: 600;
    color: var(--accent);
    margin-right: 4px;
  }

  .sel-btn {
    font: inherit;
    font-size: 12px;
    padding: 4px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
    cursor: pointer;
  }

  .sel-btn:hover:not(:disabled) {
    border-color: var(--accent);
  }

  .sel-btn:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .sel-btn.danger {
    color: var(--danger);
    border-color: var(--danger);
  }

  .dropdown-wrap {
    position: relative;
  }

  .folder-dropdown {
    position: absolute;
    left: 0;
    top: 100%;
    margin-top: 4px;
    min-width: 180px;
    max-height: 280px;
    overflow-y: auto;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.2);
    padding: 4px;
    z-index: 45;
    display: flex;
    flex-direction: column;
  }

  .dropdown-heading {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted);
    padding: 6px 8px 2px;
  }

  .dropdown-item {
    border: none;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: 12px;
    padding: 6px 8px;
    border-radius: 5px;
    text-align: left;
    cursor: pointer;
  }

  .dropdown-item:hover {
    background: var(--surface-muted);
  }
</style>
