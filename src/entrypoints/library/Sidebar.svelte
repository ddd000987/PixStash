<script lang="ts">
  import { FEED_DRAG_MIME, parseFeedDragData } from '../../lib/library/feed';
  import { UNSORTED_FOLDER_ID, type Category, type Folder } from '../../lib/types';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();

  const COLLAPSED_KEY = 'pixstash.collapsedCategories';
  const MIME_FOLDER = 'application/x-pixstash-folder';
  const MIME_CATEGORY = 'application/x-pixstash-category';
  const MIME_ITEMS = 'application/x-pixstash-items';

  function loadCollapsed(): Set<string> {
    try {
      const raw = localStorage.getItem(COLLAPSED_KEY);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        return new Set(arr.filter((x): x is string => typeof x === 'string'));
      }
    } catch {
      // Ignore storage errors
    }
    return new Set();
  }

  function saveCollapsed(set: Set<string>): void {
    try {
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...set]));
    } catch {
      // Ignore storage errors
    }
  }

  let collapsed = $state<Set<string>>(loadCollapsed());

  // Inline editor state
  type InlineEdit =
    | { mode: 'newCategory' }
    | { mode: 'renameCategory'; id: string }
    | { mode: 'newFolder'; categoryId: string | null }
    | { mode: 'renameFolder'; id: string };

  let inlineEdit = $state<InlineEdit | null>(null);
  let inlineValue = $state('');
  let inlineCommitted = false;

  // Open context menu id: `cat:{id}` or `folder:{id}`
  let openMenu = $state<string | null>(null);
  let partImportInputEl = $state<HTMLInputElement | null>(null);

  function onPartImportFileChange(ev: Event): void {
    const input = ev.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      app.openPartImport(file);
    }
  }

  // Drag-and-drop visual indicators
  let itemDropFolderId = $state<string | null>(null);
  let folderDropTarget = $state<{
    categoryId: string | null;
    folderId: string | null;
    position: 'before' | 'after' | 'into';
  } | null>(null);
  let categoryDropTarget = $state<{
    categoryId: string;
    position: 'before' | 'after';
  } | null>(null);

  const foldersByCategory = $derived.by(() => {
    const map = new Map<string | null, Folder[]>();
    for (const folder of app.folders) {
      if (folder.id === UNSORTED_FOLDER_ID) continue;
      const list = map.get(folder.categoryId) ?? [];
      list.push(folder);
      map.set(folder.categoryId, list);
    }
    return map;
  });

  const uncategorizedFolders = $derived(foldersByCategory.get(null) ?? []);

  function folderCount(folderId: string): number {
    return app.membershipIndex.byFolder.get(folderId)?.size ?? 0;
  }

  function toggleCategory(catId: string): void {
    const next = new Set(collapsed);
    if (next.has(catId)) next.delete(catId);
    else next.add(catId);
    collapsed = next;
    saveCollapsed(next);
  }

  function startInline(edit: InlineEdit, initial = ''): void {
    openMenu = null;
    inlineCommitted = false;
    inlineEdit = edit;
    inlineValue = initial;
    if (edit.mode === 'newFolder' && edit.categoryId) {
      if (collapsed.has(edit.categoryId)) {
        toggleCategory(edit.categoryId);
      }
    }
  }

  function cancelInline(): void {
    inlineCommitted = true;
    inlineEdit = null;
    inlineValue = '';
  }

  async function commitInline(): Promise<void> {
    if (inlineCommitted || !inlineEdit) return;
    inlineCommitted = true;
    const current = inlineEdit;
    const name = inlineValue.trim();
    inlineEdit = null;
    inlineValue = '';

    if (!name) return;

    if (current.mode === 'newCategory') {
      await app.runRequest({ type: 'createCategory', name });
    } else if (current.mode === 'renameCategory') {
      await app.runRequest({ type: 'renameCategory', id: current.id, name });
    } else if (current.mode === 'newFolder') {
      await app.runRequest({
        type: 'createFolder',
        name,
        categoryId: current.categoryId,
      });
    } else if (current.mode === 'renameFolder') {
      await app.runRequest({ type: 'renameFolder', id: current.id, name });
    }
  }

  function focusOnMount(node: HTMLInputElement) {
    node.focus();
    node.select();
  }

  function onInlineKeydown(ev: KeyboardEvent): void {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      void commitInline();
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      cancelInline();
    }
  }

  async function deleteCategory(cat: Category): Promise<void> {
    openMenu = null;
    const ok = await app.confirm({
      title: app.tr('sidebar.confirmDeleteCategoryTitle'),
      body: app.tr('sidebar.confirmDeleteCategoryBody', { name: cat.name }),
      confirmLabel: app.tr('dialog.delete'),
      danger: true,
    });
    if (!ok) return;
    await app.runRequest({ type: 'deleteCategory', id: cat.id });
  }

  async function deleteFolder(folder: Folder): Promise<void> {
    openMenu = null;
    const ok = await app.confirm({
      title: app.tr('sidebar.confirmDeleteFolderTitle'),
      body: app.tr('sidebar.confirmDeleteFolderBody', { name: folder.name }),
      confirmLabel: app.tr('dialog.delete'),
      danger: true,
    });
    if (!ok) return;
    await app.runRequest({ type: 'deleteFolder', id: folder.id });
  }

  function hasMime(ev: DragEvent, type: string): boolean {
    return Boolean(ev.dataTransfer?.types.includes(type));
  }

  // ---- Folder drag & drop ----
  function onFolderDragStart(ev: DragEvent, folder: Folder): void {
    if (folder.id === UNSORTED_FOLDER_ID || !ev.dataTransfer) return;
    ev.dataTransfer.setData(MIME_FOLDER, folder.id);
    ev.dataTransfer.effectAllowed = 'move';
  }

  function onFolderDragOver(
    ev: DragEvent,
    folder: Folder,
    allowReorder: boolean,
  ): void {
    if (hasMime(ev, MIME_ITEMS)) {
      ev.preventDefault();
      if (ev.dataTransfer) {
        ev.dataTransfer.dropEffect = ev.altKey ? 'move' : 'copy';
      }
      itemDropFolderId = folder.id;
      folderDropTarget = null;
      return;
    }

    if (hasMime(ev, FEED_DRAG_MIME)) {
      ev.preventDefault();
      if (ev.dataTransfer) {
        ev.dataTransfer.dropEffect = 'copy';
      }
      itemDropFolderId = folder.id;
      folderDropTarget = null;
      return;
    }

    if (allowReorder && hasMime(ev, MIME_FOLDER)) {
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
      const position =
        ev.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
      folderDropTarget = {
        categoryId: folder.categoryId,
        folderId: folder.id,
        position,
      };
      itemDropFolderId = null;
    }
  }

  function onFolderDragLeave(folderId: string): void {
    if (itemDropFolderId === folderId) itemDropFolderId = null;
    if (folderDropTarget?.folderId === folderId) folderDropTarget = null;
  }

  async function onFolderDrop(
    ev: DragEvent,
    targetFolder: Folder,
    allowReorder: boolean,
  ): Promise<void> {
    ev.preventDefault();
    const dropPos = folderDropTarget?.position ?? 'after';
    itemDropFolderId = null;
    folderDropTarget = null;

    if (!ev.dataTransfer) return;

    if (hasMime(ev, MIME_ITEMS)) {
      const raw = ev.dataTransfer.getData(MIME_ITEMS);
      let keys: string[] = [];
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          keys = parsed.filter((k): k is string => typeof k === 'string');
        }
      } catch {
        return;
      }
      if (keys.length === 0) return;

      const isMove = ev.altKey;
      const folderName = app.folderDisplayName(targetFolder);

      if (isMove) {
        if (app.view.kind === 'folder') {
          if (app.view.id === targetFolder.id) return;
          const res = await app.runRequest({
            type: 'batchMemberships',
            keys,
            add: [targetFolder.id],
            remove: [app.view.id],
          });
          if (res) {
            app.pushToast(
              app.tr('sidebar.toastMovedToFolder', {
                count: keys.length,
                folder: folderName,
              }),
            );
          }
        } else {
          const res = await app.runRequest({
            type: 'batchMemberships',
            keys,
            add: [targetFolder.id],
            remove: [],
            removeOthers: true,
          });
          if (res) {
            app.pushToast(
              app.tr('sidebar.toastMovedToFolder', {
                count: keys.length,
                folder: folderName,
              }),
            );
          }
        }
      } else {
        const res = await app.runRequest({
          type: 'batchMemberships',
          keys,
          add: [targetFolder.id],
          remove: [],
        });
        if (res) {
          app.pushToast(
            app.tr('sidebar.toastAddedToFolder', {
              count: keys.length,
              folder: folderName,
            }),
          );
        }
      }
      return;
    }

    if (hasMime(ev, FEED_DRAG_MIME)) {
      const items = parseFeedDragData(ev.dataTransfer.getData(FEED_DRAG_MIME));
      if (items.length === 0) return;
      let okCount = 0;
      for (const item of items) {
        const res = await app.runRequest({
          type: 'stash',
          item,
          folderIds: [targetFolder.id],
        });
        if (res) okCount += 1;
      }
      if (okCount > 0) {
        app.pushToast(
          app.tr('sidebar.toastAddedToFolder', {
            count: okCount,
            folder: app.folderDisplayName(targetFolder),
          }),
        );
      }
      return;
    }

    if (allowReorder && hasMime(ev, MIME_FOLDER)) {
      const draggedId = ev.dataTransfer.getData(MIME_FOLDER);
      if (!draggedId || draggedId === targetFolder.id) return;
      await arrangeFolderInto(
        draggedId,
        targetFolder.categoryId,
        targetFolder.id,
        dropPos,
      );
    }
  }

  async function arrangeFolderInto(
    draggedId: string,
    targetCategoryId: string | null,
    anchorFolderId: string | null,
    position: 'before' | 'after' | 'into',
  ): Promise<void> {
    const existing = (foldersByCategory.get(targetCategoryId) ?? [])
      .map((f) => f.id)
      .filter((id) => id !== draggedId);

    if (anchorFolderId && position !== 'into') {
      const idx = existing.indexOf(anchorFolderId);
      if (idx !== -1) {
        const insertAt = position === 'before' ? idx : idx + 1;
        existing.splice(insertAt, 0, draggedId);
      } else {
        existing.push(draggedId);
      }
    } else {
      existing.push(draggedId);
    }

    await app.runRequest({
      type: 'arrangeFolders',
      categoryId: targetCategoryId,
      folderIds: existing,
    });
  }

  // ---- Category drag & drop ----
  function onCategoryDragStart(ev: DragEvent, cat: Category): void {
    if (!ev.dataTransfer) return;
    ev.dataTransfer.setData(MIME_CATEGORY, cat.id);
    ev.dataTransfer.effectAllowed = 'move';
  }

  function onCategoryHeaderDragOver(
    ev: DragEvent,
    catId: string | null,
  ): void {
    if (hasMime(ev, MIME_FOLDER)) {
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      folderDropTarget = { categoryId: catId, folderId: null, position: 'into' };
      categoryDropTarget = null;
      return;
    }
    if (catId !== null && hasMime(ev, MIME_CATEGORY)) {
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
      const position =
        ev.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
      categoryDropTarget = { categoryId: catId, position };
      folderDropTarget = null;
    }
  }

  function onCategoryHeaderDragLeave(catId: string | null): void {
    if (
      folderDropTarget?.categoryId === catId &&
      folderDropTarget.folderId === null
    ) {
      folderDropTarget = null;
    }
    if (categoryDropTarget?.categoryId === catId) {
      categoryDropTarget = null;
    }
  }

  async function onCategoryHeaderDrop(
    ev: DragEvent,
    catId: string | null,
  ): Promise<void> {
    ev.preventDefault();
    const catDropPos = categoryDropTarget?.position ?? 'after';
    folderDropTarget = null;
    categoryDropTarget = null;
    if (!ev.dataTransfer) return;

    if (hasMime(ev, MIME_FOLDER)) {
      const draggedId = ev.dataTransfer.getData(MIME_FOLDER);
      if (!draggedId) return;
      await arrangeFolderInto(draggedId, catId, null, 'into');
      return;
    }

    if (catId !== null && hasMime(ev, MIME_CATEGORY)) {
      const draggedCatId = ev.dataTransfer.getData(MIME_CATEGORY);
      if (!draggedCatId || draggedCatId === catId) return;
      const ids = app.categories
        .map((c) => c.id)
        .filter((id) => id !== draggedCatId);
      const targetIdx = ids.indexOf(catId);
      if (targetIdx === -1) return;
      ids.splice(catDropPos === 'before' ? targetIdx : targetIdx + 1, 0, draggedCatId);
      await app.runRequest({ type: 'reorderCategories', ids });
    }
  }

  function clearDragState(): void {
    itemDropFolderId = null;
    folderDropTarget = null;
    categoryDropTarget = null;
  }

  function onWindowClick(): void {
    if (openMenu) openMenu = null;
  }
</script>

<svelte:window onclick={onWindowClick} ondragend={clearDragState} />

<aside class="sidebar">
  <div class="brand">
    <h1 class="brand-title">{app.tr('library.title')}</h1>
  </div>

  <nav class="nav">
    <div class="nav-section">
      <button
        type="button"
        class="nav-item"
        class:active={!app.settingsOpen && app.view.kind === 'all'}
        onclick={() => app.setView({ kind: 'all' })}
      >
        <span class="nav-label">{app.tr('sidebar.all')}</span>
        <span class="nav-count">{app.items.length}</span>
      </button>

      {#if app.unsortedFolder}
        {@const unsorted = app.unsortedFolder}
        <button
          type="button"
          class="nav-item"
          class:active={!app.settingsOpen &&
            app.view.kind === 'folder' &&
            app.view.id === UNSORTED_FOLDER_ID}
          class:drop-highlight={itemDropFolderId === UNSORTED_FOLDER_ID}
          onclick={() =>
            app.setView({ kind: 'folder', id: UNSORTED_FOLDER_ID })}
          ondragover={(ev) => onFolderDragOver(ev, unsorted, false)}
          ondragleave={() => onFolderDragLeave(UNSORTED_FOLDER_ID)}
          ondrop={(ev) => void onFolderDrop(ev, unsorted, false)}
        >
          <span class="nav-label">{app.folderDisplayName(unsorted)}</span>
          <span class="nav-count">{folderCount(UNSORTED_FOLDER_ID)}</span>
        </button>
      {/if}

      <button
        type="button"
        class="nav-item"
        class:active={!app.settingsOpen && app.view.kind === 'users'}
        onclick={() => app.setView({ kind: 'users' })}
      >
        <span class="nav-label">{app.tr('sidebar.users')}</span>
        <span class="nav-count">{app.userCount}</span>
      </button>

      <button
        type="button"
        class="nav-item"
        class:active={!app.settingsOpen && app.view.kind === 'following'}
        onclick={() => app.setView({ kind: 'following' })}
      >
        <span class="nav-label">{app.tr('sidebar.following')}</span>
        {#if app.feed.totalNew > 0}
          <span class="nav-badge">{app.feed.totalNew}</span>
        {:else}
          <span class="nav-count">{app.follows.length}</span>
        {/if}
      </button>
    </div>

    <div class="section-bar">
      <div class="section-bar-row">
        <button
          type="button"
          class="small-action"
          onclick={() => startInline({ mode: 'newCategory' })}
        >
          + {app.tr('sidebar.newCategory')}
        </button>
        <button
          type="button"
          class="small-action"
          onclick={() => startInline({ mode: 'newFolder', categoryId: null })}
        >
          + {app.tr('sidebar.newFolder')}
        </button>
      </div>
      <button
        type="button"
        class="small-action full-width"
        onclick={() => partImportInputEl?.click()}
      >
        {app.tr('sidebar.importPart')}
      </button>
      <input
        bind:this={partImportInputEl}
        type="file"
        accept=".json,.zip,application/json,application/zip"
        hidden
        onchange={onPartImportFileChange}
      />
    </div>

    {#if inlineEdit?.mode === 'newCategory'}
      <div class="inline-row">
        <input
          use:focusOnMount
          type="text"
          class="inline-input"
          placeholder={app.tr('sidebar.categoryName')}
          bind:value={inlineValue}
          onkeydown={onInlineKeydown}
          onblur={() => void commitInline()}
        />
      </div>
    {/if}

    {#each app.categories as cat (cat.id)}
      {@const isCollapsed = collapsed.has(cat.id)}
      {@const catFolders = foldersByCategory.get(cat.id) ?? []}
      <div
        class="group"
        class:drop-before={categoryDropTarget?.categoryId === cat.id &&
          categoryDropTarget.position === 'before'}
        class:drop-after={categoryDropTarget?.categoryId === cat.id &&
          categoryDropTarget.position === 'after'}
      >
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="group-header"
          class:drop-highlight={folderDropTarget?.categoryId === cat.id &&
            folderDropTarget.position === 'into'}
          draggable="true"
          ondragstart={(ev) => onCategoryDragStart(ev, cat)}
          ondragover={(ev) => onCategoryHeaderDragOver(ev, cat.id)}
          ondragleave={() => onCategoryHeaderDragLeave(cat.id)}
          ondrop={(ev) => void onCategoryHeaderDrop(ev, cat.id)}
        >
          {#if inlineEdit?.mode === 'renameCategory' && inlineEdit.id === cat.id}
            <input
              use:focusOnMount
              type="text"
              class="inline-input"
              bind:value={inlineValue}
              onkeydown={onInlineKeydown}
              onblur={() => void commitInline()}
            />
          {:else}
            <button
              type="button"
              class="group-toggle"
              aria-label={app.tr('sidebar.toggleCategory')}
              aria-expanded={!isCollapsed}
              onclick={() => toggleCategory(cat.id)}
            >
              <span class="chevron" class:rotated={!isCollapsed}>▸</span>
              <span class="group-name" title={cat.name}>{cat.name}</span>
            </button>

            <div class="menu-wrap">
              <button
                type="button"
                class="icon-btn"
                aria-label={app.tr('sidebar.menu')}
                onclick={(ev) => {
                  ev.stopPropagation();
                  openMenu = openMenu === `cat:${cat.id}` ? null : `cat:${cat.id}`;
                }}
              >
                ⋯
              </button>
              {#if openMenu === `cat:${cat.id}`}
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div class="menu" onclick={(ev) => ev.stopPropagation()}>
                  <button
                    type="button"
                    class="menu-item"
                    onclick={() =>
                      startInline({ mode: 'renameCategory', id: cat.id }, cat.name)}
                  >
                    {app.tr('sidebar.rename')}
                  </button>
                  <button
                    type="button"
                    class="menu-item"
                    onclick={() =>
                      startInline({ mode: 'newFolder', categoryId: cat.id })}
                  >
                    {app.tr('sidebar.newFolderHere')}
                  </button>
                  <button
                    type="button"
                    class="menu-item"
                    onclick={() => {
                      openMenu = null;
                      app.openExport(
                        { type: 'category', categoryId: cat.id },
                        app.tr('export.scope.category', { name: cat.name }),
                      );
                    }}
                  >
                    {app.tr('sidebar.export')}
                  </button>
                  <button
                    type="button"
                    class="menu-item danger"
                    onclick={() => void deleteCategory(cat)}
                  >
                    {app.tr('sidebar.delete')}
                  </button>
                </div>
              {/if}
            </div>
          {/if}
        </div>

        {#if !isCollapsed}
          <div class="folder-list">
            {#if inlineEdit?.mode === 'newFolder' && inlineEdit.categoryId === cat.id}
              <div class="inline-row indented">
                <input
                  use:focusOnMount
                  type="text"
                  class="inline-input"
                  placeholder={app.tr('sidebar.folderName')}
                  bind:value={inlineValue}
                  onkeydown={onInlineKeydown}
                  onblur={() => void commitInline()}
                />
              </div>
            {/if}

            {#each catFolders as folder (folder.id)}
              <div
                class="folder-row"
                class:drop-before={folderDropTarget?.folderId === folder.id &&
                  folderDropTarget.position === 'before'}
                class:drop-after={folderDropTarget?.folderId === folder.id &&
                  folderDropTarget.position === 'after'}
              >
                {#if inlineEdit?.mode === 'renameFolder' && inlineEdit.id === folder.id}
                  <div class="inline-row indented">
                    <input
                      use:focusOnMount
                      type="text"
                      class="inline-input"
                      bind:value={inlineValue}
                      onkeydown={onInlineKeydown}
                      onblur={() => void commitInline()}
                    />
                  </div>
                {:else}
                  <div
                    class="nav-item indented"
                    class:active={!app.settingsOpen &&
                      app.view.kind === 'folder' &&
                      app.view.id === folder.id}
                    class:drop-highlight={itemDropFolderId === folder.id}
                    draggable="true"
                    ondragstart={(ev) => onFolderDragStart(ev, folder)}
                    ondragover={(ev) => onFolderDragOver(ev, folder, true)}
                    ondragleave={() => onFolderDragLeave(folder.id)}
                    ondrop={(ev) => void onFolderDrop(ev, folder, true)}
                    role="group"
                  >
                    <button
                      type="button"
                      class="folder-select"
                      onclick={() =>
                        app.setView({ kind: 'folder', id: folder.id })}
                    >
                      <span class="nav-label" title={folder.name}>
                        {folder.name}
                      </span>
                      <span class="nav-count">{folderCount(folder.id)}</span>
                    </button>
                    <div class="menu-wrap">
                      <button
                        type="button"
                        class="icon-btn"
                        aria-label={app.tr('sidebar.menu')}
                        onclick={(ev) => {
                          ev.stopPropagation();
                          openMenu =
                            openMenu === `folder:${folder.id}`
                              ? null
                              : `folder:${folder.id}`;
                        }}
                      >
                        ⋯
                      </button>
                      {#if openMenu === `folder:${folder.id}`}
                        <!-- svelte-ignore a11y_click_events_have_key_events -->
                        <!-- svelte-ignore a11y_no_static_element_interactions -->
                        <div class="menu" onclick={(ev) => ev.stopPropagation()}>
                          <button
                            type="button"
                            class="menu-item"
                            onclick={() =>
                              startInline(
                                { mode: 'renameFolder', id: folder.id },
                                folder.name,
                              )}
                          >
                            {app.tr('sidebar.rename')}
                          </button>
                          <button
                            type="button"
                            class="menu-item"
                            onclick={() => {
                              openMenu = null;
                              app.openExport(
                                { type: 'folder', folderId: folder.id },
                                app.tr('export.scope.folder', { name: folder.name }),
                              );
                            }}
                          >
                            {app.tr('sidebar.export')}
                          </button>
                          <button
                            type="button"
                            class="menu-item danger"
                            onclick={() => void deleteFolder(folder)}
                          >
                            {app.tr('sidebar.delete')}
                          </button>
                        </div>
                      {/if}
                    </div>
                  </div>
                {/if}
              </div>
            {/each}
          </div>
        {/if}
      </div>
    {/each}

    <!-- No category group -->
    <div class="group">
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="group-header uncategorized"
        class:drop-highlight={folderDropTarget?.categoryId === null &&
          folderDropTarget.position === 'into'}
        ondragover={(ev) => onCategoryHeaderDragOver(ev, null)}
        ondragleave={() => onCategoryHeaderDragLeave(null)}
        ondrop={(ev) => void onCategoryHeaderDrop(ev, null)}
      >
        <span class="group-name muted">{app.tr('sidebar.noCategory')}</span>
        <button
          type="button"
          class="icon-btn"
          aria-label={app.tr('sidebar.newFolderHere')}
          onclick={() => startInline({ mode: 'newFolder', categoryId: null })}
        >
          +
        </button>
      </div>

      <div class="folder-list">
        {#if inlineEdit?.mode === 'newFolder' && inlineEdit.categoryId === null}
          <div class="inline-row indented">
            <input
              use:focusOnMount
              type="text"
              class="inline-input"
              placeholder={app.tr('sidebar.folderName')}
              bind:value={inlineValue}
              onkeydown={onInlineKeydown}
              onblur={() => void commitInline()}
            />
          </div>
        {/if}

        {#each uncategorizedFolders as folder (folder.id)}
          <div
            class="folder-row"
            class:drop-before={folderDropTarget?.folderId === folder.id &&
              folderDropTarget.position === 'before'}
            class:drop-after={folderDropTarget?.folderId === folder.id &&
              folderDropTarget.position === 'after'}
          >
            {#if inlineEdit?.mode === 'renameFolder' && inlineEdit.id === folder.id}
              <div class="inline-row indented">
                <input
                  use:focusOnMount
                  type="text"
                  class="inline-input"
                  bind:value={inlineValue}
                  onkeydown={onInlineKeydown}
                  onblur={() => void commitInline()}
                />
              </div>
            {:else}
              <div
                class="nav-item indented"
                class:active={!app.settingsOpen &&
                  app.view.kind === 'folder' &&
                  app.view.id === folder.id}
                class:drop-highlight={itemDropFolderId === folder.id}
                draggable="true"
                ondragstart={(ev) => onFolderDragStart(ev, folder)}
                ondragover={(ev) => onFolderDragOver(ev, folder, true)}
                ondragleave={() => onFolderDragLeave(folder.id)}
                ondrop={(ev) => void onFolderDrop(ev, folder, true)}
                role="group"
              >
                <button
                  type="button"
                  class="folder-select"
                  onclick={() => app.setView({ kind: 'folder', id: folder.id })}
                >
                  <span class="nav-label" title={folder.name}>{folder.name}</span>
                  <span class="nav-count">{folderCount(folder.id)}</span>
                </button>
                <div class="menu-wrap">
                  <button
                    type="button"
                    class="icon-btn"
                    aria-label={app.tr('sidebar.menu')}
                    onclick={(ev) => {
                      ev.stopPropagation();
                      openMenu =
                        openMenu === `folder:${folder.id}`
                          ? null
                          : `folder:${folder.id}`;
                    }}
                  >
                    ⋯
                  </button>
                  {#if openMenu === `folder:${folder.id}`}
                    <!-- svelte-ignore a11y_click_events_have_key_events -->
                    <!-- svelte-ignore a11y_no_static_element_interactions -->
                    <div class="menu" onclick={(ev) => ev.stopPropagation()}>
                      <button
                        type="button"
                        class="menu-item"
                        onclick={() =>
                          startInline(
                            { mode: 'renameFolder', id: folder.id },
                            folder.name,
                          )}
                      >
                        {app.tr('sidebar.rename')}
                      </button>
                      <button
                        type="button"
                        class="menu-item"
                        onclick={() => {
                          openMenu = null;
                          app.openExport(
                            { type: 'folder', folderId: folder.id },
                            app.tr('export.scope.folder', { name: folder.name }),
                          );
                        }}
                      >
                        {app.tr('sidebar.export')}
                      </button>
                      <button
                        type="button"
                        class="menu-item danger"
                        onclick={() => void deleteFolder(folder)}
                      >
                        {app.tr('sidebar.delete')}
                      </button>
                    </div>
                  {/if}
                </div>
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  </nav>
</aside>

<style>
  .sidebar {
    width: 240px;
    flex-shrink: 0;
    background: var(--surface);
    border-right: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }

  .brand {
    padding: 12px 14px;
    border-bottom: 1px solid var(--border);
  }

  .brand-title {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
    letter-spacing: -0.01em;
  }

  .nav {
    flex: 1;
    overflow-y: auto;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .nav-section {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .section-bar {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 2px 4px;
    margin-top: 4px;
    border-top: 1px solid var(--border);
  }

  .section-bar-row {
    display: flex;
    gap: 6px;
  }

  .small-action.full-width {
    width: 100%;
    flex: none;
  }

  .small-action {
    flex: 1;
    font: inherit;
    font-size: 12px;
    padding: 4px 6px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .small-action:hover {
    border-color: var(--accent);
    color: var(--accent);
  }

  .nav-item {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 6px 8px;
    border: 1px solid transparent;
    border-radius: 6px;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: 13px;
    text-align: left;
    cursor: pointer;
    position: relative;
  }

  .nav-item.indented {
    padding: 2px 4px 2px 14px;
  }

  .nav-item:hover {
    background: var(--surface-muted);
  }

  .nav-item.active {
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 600;
  }

  .folder-select {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 4px 2px;
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .nav-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .nav-count {
    font-size: 11px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }

  .nav-badge {
    font-size: 11px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--accent);
    color: #ffffff;
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }

  .group {
    margin-top: 4px;
    position: relative;
  }

  .group-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    padding: 4px 4px 4px 6px;
    border-radius: 6px;
    border: 1px solid transparent;
  }

  .group-header.uncategorized {
    padding-left: 8px;
  }

  .group-toggle {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 4px;
    border: none;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    padding: 2px 0;
    cursor: pointer;
    text-align: left;
  }

  .chevron {
    display: inline-block;
    width: 12px;
    font-size: 11px;
    transition: transform 120ms ease;
    color: var(--text-muted);
  }

  .chevron.rotated {
    transform: rotate(90deg);
  }

  .group-name {
    font-size: 12px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .group-name.muted {
    color: var(--text-muted);
  }

  .folder-list {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .folder-row {
    position: relative;
  }

  .drop-before::before {
    content: '';
    position: absolute;
    left: 6px;
    right: 6px;
    top: -1px;
    height: 2px;
    background: var(--accent);
    border-radius: 1px;
    pointer-events: none;
    z-index: 5;
  }

  .drop-after::after {
    content: '';
    position: absolute;
    left: 6px;
    right: 6px;
    bottom: -1px;
    height: 2px;
    background: var(--accent);
    border-radius: 1px;
    pointer-events: none;
    z-index: 5;
  }

  .drop-highlight {
    background: var(--accent-soft) !important;
    border-color: var(--accent) !important;
  }

  .inline-row {
    padding: 2px 4px;
  }

  .inline-row.indented {
    padding-left: 16px;
  }

  .inline-input {
    width: 100%;
    font: inherit;
    font-size: 13px;
    padding: 4px 8px;
    border-radius: 5px;
    border: 1px solid var(--accent);
    background: var(--bg);
    color: var(--text);
  }

  .menu-wrap {
    position: relative;
    flex-shrink: 0;
  }

  .icon-btn {
    border: none;
    background: transparent;
    color: var(--text-muted);
    font: inherit;
    font-size: 14px;
    line-height: 1;
    width: 24px;
    height: 24px;
    border-radius: 5px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .icon-btn:hover {
    background: var(--surface-muted);
    color: var(--text);
  }

  .menu {
    position: absolute;
    right: 0;
    top: 100%;
    margin-top: 2px;
    min-width: 140px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.2);
    padding: 4px;
    z-index: 50;
    display: flex;
    flex-direction: column;
  }

  .menu-item {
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

  .menu-item:hover:not(:disabled) {
    background: var(--surface-muted);
  }

  .menu-item:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .menu-item.danger {
    color: var(--danger);
  }
</style>
