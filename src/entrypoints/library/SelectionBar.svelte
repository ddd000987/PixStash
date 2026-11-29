<script lang="ts">
  import {
    UNSORTED_FOLDER_ID,
    type Folder,
    type Rating,
  } from '../../lib/types';
  import Icon from './Icon.svelte';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();

  const RATING_MENU_STARS: readonly Rating[] = [5, 4, 3, 2, 1];

  let addFolderMenuOpen = $state(false);
  let rateMenuOpen = $state(false);
  let folderBtnEl = $state<HTMLButtonElement | null>(null);
  let rateBtnEl = $state<HTMLButtonElement | null>(null);
  let batchRefreshing = $state(false);

  const isArchiveView = $derived(app.view.kind === 'pixivBookmarks');
  const selectedCount = $derived(app.selection.selected.size);
  const visible = $derived(selectedCount > 0 || app.selectMode);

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

  $effect(() => {
    if (selectedCount === 0) {
      addFolderMenuOpen = false;
      rateMenuOpen = false;
    }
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
</script>

<svelte:window
  onclick={() => {
    addFolderMenuOpen = false;
    rateMenuOpen = false;
  }}
  onkeydown={(ev) => {
    if (ev.key === 'Escape') {
      if (addFolderMenuOpen) {
        addFolderMenuOpen = false;
        folderBtnEl?.focus();
      }
      if (rateMenuOpen) {
        rateMenuOpen = false;
        rateBtnEl?.focus();
      }
    }
  }}
/>

{#if visible}
  <div class="selbar" role="toolbar" aria-label={app.tr('toolbar.selectMode')}>
    <span class="what num">
      {#if selectedCount > 0}
        {app.tr('selection.count', { count: selectedCount })}
      {:else}
        {app.tr('selection.hint')}
      {/if}
    </span>

    <button
      type="button"
      class="sel-btn"
      disabled={app.orderedKeys.length === 0}
      onclick={() => app.selectAllVisible()}
    >
      {app.tr('selection.selectAll')}
    </button>

    <span class="sep" aria-hidden="true"></span>

    <!-- Add to folder -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="dropdown-wrap"
      onclick={(ev) => ev.stopPropagation()}
      onkeydown={(ev) => {
        if (ev.key === 'Escape' && addFolderMenuOpen) {
          ev.preventDefault();
          ev.stopPropagation();
          addFolderMenuOpen = false;
          folderBtnEl?.focus();
        }
      }}
    >
      <button
        bind:this={folderBtnEl}
        type="button"
        class="sel-btn"
        disabled={selectedCount === 0 || groupedFolders.length === 0}
        aria-expanded={addFolderMenuOpen}
        onclick={() => {
          addFolderMenuOpen = !addFolderMenuOpen;
          if (addFolderMenuOpen) rateMenuOpen = false;
        }}
      >
        <Icon name="folderPlus" size={16} />
        <span>{app.tr('selection.addToFolder')}</span>
      </button>
      {#if addFolderMenuOpen}
        <div class="menu upward folder-dropdown">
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
      <!-- Rate -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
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
          class="sel-btn"
          disabled={selectedCount === 0}
          aria-haspopup="menu"
          aria-expanded={rateMenuOpen}
          onclick={() => {
            rateMenuOpen = !rateMenuOpen;
            if (rateMenuOpen) addFolderMenuOpen = false;
          }}
        >
          <Icon name="star" size={16} />
          <span>{app.tr('selection.rate')}</span>
        </button>
        {#if rateMenuOpen}
          <div class="menu upward rate-dropdown" role="menu">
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
          class="sel-btn"
          disabled={selectedCount === 0}
          onclick={() => void removeSelectedFromCurrentFolder()}
        >
          {app.tr('selection.removeFromFolder')}
        </button>
      {/if}

      <button
        type="button"
        class="sel-btn"
        disabled={selectedCount === 0 || batchRefreshing}
        onclick={() => void refreshSelected()}
      >
        <Icon name="refresh" size={16} />
        <span>{app.tr('selection.refresh')}</span>
      </button>

      <button
        type="button"
        class="sel-btn danger"
        disabled={selectedCount === 0}
        onclick={() => void deleteSelected()}
      >
        <Icon name="trash" size={16} />
        <span>{app.tr('selection.delete')}</span>
      </button>
    {:else if isArchiveView}
      <button
        type="button"
        class="sel-btn danger"
        disabled={selectedCount === 0}
        onclick={() => void deleteSelectedFromArchive()}
      >
        <Icon name="trash" size={16} />
        <span>{app.tr('archive.deleteFromArchive')}</span>
      </button>
    {/if}

    <button
      type="button"
      class="sel-icon-btn"
      aria-label={app.tr('selection.exit')}
      title={app.tr('selection.exit')}
      onclick={() => app.setSelectMode(false)}
    >
      <Icon name="close" size={18} />
    </button>
  </div>
{/if}

<style>
  .num {
    font-variant-numeric: tabular-nums;
  }

  .selbar {
    position: absolute;
    left: 50%;
    bottom: 20px;
    transform: translateX(-50%);
    z-index: 20;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 6px 6px 16px;
    border-radius: var(--radius-full);
    background: var(--bg-raised);
    border: 1px solid var(--border);
    box-shadow: var(--shadow-pop);
    max-width: calc(100% - 32px);
    flex-wrap: wrap;
  }

  .selbar .what {
    font-weight: 600;
    margin-right: 6px;
    white-space: nowrap;
    color: var(--text-1);
  }

  .selbar .sep {
    width: 1px;
    height: 22px;
    background: var(--border-strong);
    margin: 0 2px;
  }

  .sel-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 34px;
    padding: 0 14px;
    border-radius: var(--radius-full);
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-1);
    font-size: 14px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    user-select: none;
    transition:
      background-color var(--dur-fast) var(--ease-standard),
      color var(--dur-fast) var(--ease-standard);
  }

  .sel-btn:hover:not(:disabled) {
    background: var(--fill-hover);
  }

  .sel-btn[aria-expanded='true'] {
    background: var(--color-brand-tint);
    color: var(--color-brand);
  }

  .sel-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .sel-btn.danger {
    color: var(--color-danger);
  }

  .sel-btn.danger:hover:not(:disabled) {
    background: var(--color-danger-tint);
  }

  .sel-icon-btn {
    width: 32px;
    height: 32px;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: var(--radius-full);
    background: transparent;
    color: var(--text-3);
    flex: none;
    cursor: pointer;
    transition:
      background-color var(--dur-fast) var(--ease-standard),
      color var(--dur-fast) var(--ease-standard);
  }

  .sel-icon-btn:hover {
    background: var(--fill-hover);
    color: var(--text-1);
  }

  .dropdown-wrap {
    position: relative;
  }

  .upward {
    top: auto;
    bottom: calc(100% + 8px);
    left: 0;
  }

  .folder-dropdown {
    min-width: 220px;
  }

  .rate-dropdown {
    min-width: 168px;
  }

  .menu-sep {
    height: 1px;
    margin: 4px 8px;
    background: var(--border);
  }
</style>
