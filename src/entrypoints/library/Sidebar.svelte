<script lang="ts">
  import { hasSignIn } from '../../lib/cloud/auth';
  import { driveShareLink } from '../../lib/cloud/drive';
  import { ensureDriveReadPermission } from '../../lib/cloud/permission';
  import type {
    PartKind,
    Publication,
    Subscription,
  } from '../../lib/cloud/types';
  import { UNSORTED_FOLDER_ID, type Category, type Folder } from '../../lib/types';
  import Icon from './Icon.svelte';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();

  const cloudSignInAvailable = hasSignIn();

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
    let body = app.tr('sidebar.confirmDeleteCategoryBody', { name: cat.name });
    if (app.publicationBySource.has(cat.id)) {
      body += ' ' + app.tr('sidebar.confirmDeletePublishedNote');
    }
    const ok = await app.confirm({
      title: app.tr('sidebar.confirmDeleteCategoryTitle'),
      body,
      confirmLabel: app.tr('dialog.delete'),
      danger: true,
    });
    if (!ok) return;
    await app.runRequest({ type: 'deleteCategory', id: cat.id });
  }

  async function deleteFolder(folder: Folder): Promise<void> {
    openMenu = null;
    let body = app.tr('sidebar.confirmDeleteFolderBody', { name: folder.name });
    if (app.publicationBySource.has(folder.id)) {
      body += ' ' + app.tr('sidebar.confirmDeletePublishedNote');
    }
    const ok = await app.confirm({
      title: app.tr('sidebar.confirmDeleteFolderTitle'),
      body,
      confirmLabel: app.tr('dialog.delete'),
      danger: true,
    });
    if (!ok) return;
    await app.runRequest({ type: 'deleteFolder', id: folder.id });
  }

  async function copyLink(url: string): Promise<void> {
    openMenu = null;
    try {
      await navigator.clipboard.writeText(url);
      app.pushToast(app.tr('publish.linkCopied'));
    } catch {
      app.pushToast(app.tr('error.generic'), 'error');
    }
  }

  function startPublish(kind: PartKind, sourceId: string, name: string): void {
    openMenu = null;
    if (!app.cloudAccount) {
      app.pushToast(app.tr('publish.signInFirst'));
      app.openSettings();
      return;
    }
    app.openPublish(kind, sourceId, name);
  }

  async function updatePublication(pub: Publication): Promise<void> {
    openMenu = null;
    const res = await app.runRequest({
      type: 'cloudUpdatePublication',
      id: pub.id,
    });
    if (res) {
      app.pushToast(
        res.changed
          ? app.tr('publish.toastUpdated')
          : app.tr('publish.toastUpToDate'),
      );
    }
  }

  async function stopPublishing(pub: Publication, name: string): Promise<void> {
    openMenu = null;
    const ok = await app.confirm({
      title: app.tr('publish.confirmStopTitle'),
      body: app.tr('publish.confirmStopBody', { name }),
      confirmLabel: app.tr('publish.stopAction'),
      danger: true,
    });
    if (!ok) return;
    const res = await app.runRequest({ type: 'cloudUnpublish', id: pub.id });
    if (res) {
      app.pushToast(app.tr('publish.toastStopped'));
    }
  }

  async function checkSubscription(sub: Subscription): Promise<void> {
    openMenu = null;
    let granted = false;
    try {
      granted = await ensureDriveReadPermission();
    } catch {
      app.pushToast(app.tr('import.link.permissionDenied'), 'error');
      return;
    }
    if (!granted) {
      app.pushToast(app.tr('import.link.permissionDenied'), 'error');
      return;
    }

    const res = await app.runRequest({
      type: 'checkSubscriptions',
      ids: [sub.id],
    });
    if (!res) return;
    if (res.failed > 0) {
      app.pushToast(app.tr('sidebar.sub.toastCheckFailed'), 'error');
    } else if (res.updated > 0) {
      app.pushToast(app.tr('sidebar.sub.toastUpdated'));
    } else {
      app.pushToast(app.tr('sidebar.sub.toastUpToDate'));
    }
  }

  async function unsubscribe(sub: Subscription): Promise<void> {
    openMenu = null;
    const ok = await app.confirm({
      title: app.tr('sidebar.sub.confirmUnsubscribeTitle'),
      body: app.tr('sidebar.sub.confirmUnsubscribeBody', { name: sub.name }),
      confirmLabel: app.tr('sidebar.sub.unsubscribe'),
      danger: true,
    });
    if (!ok) return;
    const res = await app.runRequest({ type: 'unsubscribe', id: sub.id });
    if (res) {
      app.pushToast(app.tr('sidebar.sub.toastUnsubscribed'));
    }
  }

  function sortedSubFolders(sub: Subscription): Folder[] {
    if (!sub.data) return [];
    return sub.data.folders.slice().sort((a, b) => a.order - b.order);
  }

  function subStatusText(sub: Subscription): string | null {
    if (sub.status === 'pending') return app.tr('sidebar.sub.statusPending');
    if (sub.status === 'gone') return app.tr('sidebar.sub.statusGone');
    if (sub.status === 'error') return app.tr('sidebar.sub.statusError');
    return null;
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
        ev.dataTransfer.dropEffect =
          app.view.kind === 'subscription' ||
          app.view.kind === 'pixivBookmarks' ||
          app.view.kind === 'author' ||
          !ev.altKey
            ? 'copy'
            : 'move';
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

      const folderName = app.folderDisplayName(targetFolder);
      if (app.view.kind === 'author') {
        await app.addAuthorItemsToFolder(keys, targetFolder);
        return;
      }
      if (app.view.kind === 'pixivBookmarks') {
        const illustIds = keys
          .map((k) => (k.startsWith('work:') ? k.slice(5) : ''))
          .filter((id) => id.length > 0);
        if (illustIds.length === 0) return;
        const res = await app.runRequest({
          type: 'addFromArchive',
          folderId: targetFolder.id,
          illustIds,
        });
        if (res) {
          app.pushToast(
            app.tr('sidebar.toastAddedToFolder', {
              count: res.added + res.existing,
              folder: folderName,
            }),
          );
        }
        return;
      }

      const fromSubscriptions =
        app.view.kind === 'subscription' ||
        keys.some((k) => !app.isOwnItem(k));

      if (fromSubscriptions) {
        const res = await app.runRequest({
          type: 'addFromSubscriptions',
          keys,
          folderId: targetFolder.id,
        });
        if (res) {
          app.pushToast(
            app.tr('sidebar.toastAddedToFolder', {
              count: res.added + res.existing,
              folder: folderName,
            }),
          );
        }
        return;
      }

      const isMove = ev.altKey;

      if (isMove) {
        if (app.view.kind === 'folder') {
          if (app.view.id === targetFolder.id) return;
          const res = await app.runRequest({
            type: 'batchMemberships',
            keys,
            add: [targetFolder.id],
            remove: [app.view.id],
          });
          if (res && (res.added > 0 || res.removed > 0)) {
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
          if (res && (res.added > 0 || res.removed > 0)) {
            app.pushToast(
              app.tr('sidebar.toastMovedToFolder', {
                count: keys.length,
                folder: folderName,
              }),
            );
          }
        }
      } else {
        if (targetFolder.id === UNSORTED_FOLDER_ID) return;
        const res = await app.runRequest({
          type: 'batchMemberships',
          keys,
          add: [targetFolder.id],
          remove: [],
        });
        if (res && (res.added > 0 || res.removed > 0)) {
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

{#snippet inlineInput(placeholder: string | undefined)}
  <div class="inline-row">
    <input
      use:focusOnMount
      type="text"
      class="input input-sm"
      {placeholder}
      bind:value={inlineValue}
      onkeydown={onInlineKeydown}
      onblur={() => void commitInline()}
    />
  </div>
{/snippet}

{#snippet folderRow(folder: Folder)}
  {@const pub = app.publicationBySource.get(folder.id)}
  <div
    class="folder-row"
    class:drop-before={folderDropTarget?.folderId === folder.id &&
      folderDropTarget.position === 'before'}
    class:drop-after={folderDropTarget?.folderId === folder.id &&
      folderDropTarget.position === 'after'}
  >
    {#if inlineEdit?.mode === 'renameFolder' && inlineEdit.id === folder.id}
      {@render inlineInput(undefined)}
    {:else}
      <div
        class="nav-item folder-item"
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
          <Icon name="folder" class="nav-icon" />
          <span
            class="nav-label"
            title={app.tr('sidebar.folderLabel') + ': ' + folder.name}
          >
            {folder.name}
          </span>
          {#if pub}
            <span class="pub-mark" title={app.tr('publish.publishedBadge')}>
              <Icon name="cloud" size={14} />
            </span>
            {#if pub.encryption}
              <span class="lock-mark" title={app.tr('password.protectedBadge')}>
                <Icon name="lock" size={13} />
              </span>
            {/if}
          {/if}
          <span class="nav-count">{folderCount(folder.id)}</span>
        </button>
        <div class="menu-wrap">
          <button
            type="button"
            class="icon-btn icon-btn-xs row-menu-btn"
            class:open={openMenu === `folder:${folder.id}`}
            aria-label={app.tr('sidebar.menu')}
            onclick={(ev) => {
              ev.stopPropagation();
              openMenu =
                openMenu === `folder:${folder.id}` ? null : `folder:${folder.id}`;
            }}
          >
            <Icon name="more" />
          </button>
          {#if openMenu === `folder:${folder.id}`}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="menu row-menu" onclick={(ev) => ev.stopPropagation()}>
              <button
                type="button"
                class="menu-item"
                onclick={() =>
                  startInline({ mode: 'renameFolder', id: folder.id }, folder.name)}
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
              {#if cloudSignInAvailable}
                {#if pub}
                  <button
                    type="button"
                    class="menu-item"
                    onclick={() => void copyLink(driveShareLink({ fileId: pub.id }))}
                  >
                    {app.tr('publish.copyLink')}
                  </button>
                  <button
                    type="button"
                    class="menu-item"
                    onclick={() => void updatePublication(pub)}
                  >
                    {app.tr('publish.updateCloudCopy')}
                  </button>
                  <button
                    type="button"
                    class="menu-item danger"
                    onclick={() => void stopPublishing(pub, folder.name)}
                  >
                    {app.tr('publish.stopPublishing')}
                  </button>
                {:else}
                  <button
                    type="button"
                    class="menu-item"
                    onclick={() => startPublish('folder', folder.id, folder.name)}
                  >
                    {app.tr('publish.publishToCloud')}
                  </button>
                {/if}
              {/if}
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
{/snippet}

{#snippet subMenu(sub: Subscription)}
  <div class="menu-wrap">
    <button
      type="button"
      class="icon-btn icon-btn-xs row-menu-btn"
      class:open={openMenu === `sub:${sub.id}`}
      aria-label={app.tr('sidebar.menu')}
      onclick={(ev) => {
        ev.stopPropagation();
        openMenu = openMenu === `sub:${sub.id}` ? null : `sub:${sub.id}`;
      }}
    >
      <Icon name="more" />
    </button>
    {#if openMenu === `sub:${sub.id}`}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="menu row-menu" onclick={(ev) => ev.stopPropagation()}>
        <button
          type="button"
          class="menu-item"
          onclick={() => void checkSubscription(sub)}
        >
          {app.tr('sidebar.sub.checkUpdates')}
        </button>
        <button
          type="button"
          class="menu-item"
          disabled={!sub.data}
          onclick={() => {
            openMenu = null;
            app.copyAsOwn(sub);
          }}
        >
          {app.tr('sidebar.sub.copyAsOwn')}
        </button>
        <button
          type="button"
          class="menu-item"
          onclick={() =>
            void copyLink(
              driveShareLink({ fileId: sub.id, resourceKey: sub.resourceKey }),
            )}
        >
          {app.tr('publish.copyLink')}
        </button>
        <button
          type="button"
          class="menu-item danger"
          onclick={() => void unsubscribe(sub)}
        >
          {app.tr('sidebar.sub.unsubscribe')}
        </button>
      </div>
    {/if}
  </div>
{/snippet}

<aside class="sidebar">
  <div class="brand">
    <img class="brand-icon" src="/icon/32.png" alt="" width="24" height="24" />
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
        <Icon name="all" class="nav-icon" />
        <span class="nav-label">{app.tr('sidebar.all')}</span>
        <span class="nav-count">{app.allVisibleItems.length}</span>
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
          onclick={() => app.setView({ kind: 'folder', id: UNSORTED_FOLDER_ID })}
          ondragover={(ev) => onFolderDragOver(ev, unsorted, false)}
          ondragleave={() => onFolderDragLeave(UNSORTED_FOLDER_ID)}
          ondrop={(ev) => void onFolderDrop(ev, unsorted, false)}
        >
          <Icon name="inbox" class="nav-icon" />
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
        <Icon name="users" class="nav-icon" />
        <span class="nav-label">{app.tr('sidebar.users')}</span>
        <span class="nav-count">{app.typeCounts.user}</span>
      </button>

      <button
        type="button"
        class="nav-item"
        class:active={!app.settingsOpen && app.view.kind === 'works'}
        onclick={() => app.setView({ kind: 'works' })}
      >
        <Icon name="pages" class="nav-icon" />
        <span class="nav-label">{app.tr('sidebar.works')}</span>
        <span class="nav-count">{app.typeCounts.work}</span>
      </button>

      <button
        type="button"
        class="nav-item"
        class:active={!app.settingsOpen && app.view.kind === 'images'}
        onclick={() => app.setView({ kind: 'images' })}
      >
        <Icon name="image" class="nav-icon" />
        <span class="nav-label">{app.tr('sidebar.images')}</span>
        <span class="nav-count">{app.typeCounts.image}</span>
      </button>
    </div>

    <div class="section-bar">
      <h2 class="section-heading">{app.tr('sidebar.foldersSection')}</h2>
      <div class="section-actions">
        <button
          type="button"
          class="icon-btn icon-btn-sm"
          title={app.tr('sidebar.newCategory')}
          aria-label={app.tr('sidebar.newCategory')}
          onclick={() => startInline({ mode: 'newCategory' })}
        >
          <Icon name="categoryPlus" />
        </button>
        <button
          type="button"
          class="icon-btn icon-btn-sm"
          title={app.tr('sidebar.newFolder')}
          aria-label={app.tr('sidebar.newFolder')}
          onclick={() => startInline({ mode: 'newFolder', categoryId: null })}
        >
          <Icon name="folderPlus" />
        </button>
        <div class="menu-wrap">
          <button
            type="button"
            class="icon-btn icon-btn-sm"
            class:open={openMenu === 'import'}
            title={app.tr('sidebar.importPart')}
            aria-label={app.tr('sidebar.importPart')}
            onclick={(ev) => {
              ev.stopPropagation();
              openMenu = openMenu === 'import' ? null : 'import';
            }}
          >
            <Icon name="import" />
          </button>
          {#if openMenu === 'import'}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="menu row-menu" onclick={(ev) => ev.stopPropagation()}>
              <button
                type="button"
                class="menu-item"
                onclick={() => {
                  openMenu = null;
                  partImportInputEl?.click();
                }}
              >
                {app.tr('sidebar.importFromFile')}
              </button>
              <button
                type="button"
                class="menu-item"
                onclick={() => {
                  openMenu = null;
                  app.openLinkImport();
                }}
              >
                {app.tr('sidebar.importFromLink')}
              </button>
            </div>
          {/if}
        </div>
      </div>
      <input
        bind:this={partImportInputEl}
        type="file"
        accept=".json,.zip,.pixstash,application/json,application/zip"
        hidden
        onchange={onPartImportFileChange}
      />
    </div>

    {#if inlineEdit?.mode === 'newCategory'}
      {@render inlineInput(app.tr('sidebar.categoryName'))}
    {/if}

    {#each app.categories as cat (cat.id)}
      {@const isCollapsed = collapsed.has(cat.id)}
      {@const catFolders = foldersByCategory.get(cat.id) ?? []}
      {@const catPub = app.publicationBySource.get(cat.id)}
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
          title={app.tr('sidebar.categoryLabel') + ': ' + cat.name}
          draggable="true"
          ondragstart={(ev) => onCategoryDragStart(ev, cat)}
          ondragover={(ev) => onCategoryHeaderDragOver(ev, cat.id)}
          ondragleave={() => onCategoryHeaderDragLeave(cat.id)}
          ondrop={(ev) => void onCategoryHeaderDrop(ev, cat.id)}
        >
          {#if inlineEdit?.mode === 'renameCategory' && inlineEdit.id === cat.id}
            {@render inlineInput(undefined)}
          {:else}
            <button
              type="button"
              class="group-toggle"
              aria-label={app.tr('sidebar.toggleCategory')}
              aria-expanded={!isCollapsed}
              onclick={() => toggleCategory(cat.id)}
            >
              <Icon
                name="chevronRight"
                size={14}
                class={isCollapsed ? 'chevron' : 'chevron rotated'}
              />
              <Icon name="category" class="group-icon" />
              <span class="group-name">{cat.name}</span>
            </button>

            {#if catPub}
              <span class="pub-mark" title={app.tr('publish.publishedBadge')}>
                <Icon name="cloud" size={14} />
              </span>
              {#if catPub.encryption}
                <span class="lock-mark" title={app.tr('password.protectedBadge')}>
                  <Icon name="lock" size={13} />
                </span>
              {/if}
            {/if}

            <span class="group-count">
              {app.tr('sidebar.categoryFolderCount', { count: catFolders.length })}
            </span>

            <div class="menu-wrap">
              <button
                type="button"
                class="icon-btn icon-btn-xs row-menu-btn"
                class:open={openMenu === `cat:${cat.id}`}
                aria-label={app.tr('sidebar.menu')}
                onclick={(ev) => {
                  ev.stopPropagation();
                  openMenu = openMenu === `cat:${cat.id}` ? null : `cat:${cat.id}`;
                }}
              >
                <Icon name="more" />
              </button>
              {#if openMenu === `cat:${cat.id}`}
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div class="menu row-menu" onclick={(ev) => ev.stopPropagation()}>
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
                  {#if cloudSignInAvailable}
                    {#if catPub}
                      <button
                        type="button"
                        class="menu-item"
                        onclick={() =>
                          void copyLink(driveShareLink({ fileId: catPub.id }))}
                      >
                        {app.tr('publish.copyLink')}
                      </button>
                      <button
                        type="button"
                        class="menu-item"
                        onclick={() => void updatePublication(catPub)}
                      >
                        {app.tr('publish.updateCloudCopy')}
                      </button>
                      <button
                        type="button"
                        class="menu-item danger"
                        onclick={() => void stopPublishing(catPub, cat.name)}
                      >
                        {app.tr('publish.stopPublishing')}
                      </button>
                    {:else}
                      <button
                        type="button"
                        class="menu-item"
                        onclick={() => startPublish('category', cat.id, cat.name)}
                      >
                        {app.tr('publish.publishToCloud')}
                      </button>
                    {/if}
                  {/if}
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
              {@render inlineInput(app.tr('sidebar.folderName'))}
            {/if}
            {#each catFolders as folder (folder.id)}
              {@render folderRow(folder)}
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
        title={app.tr('sidebar.categoryLabel') + ': ' + app.tr('sidebar.noCategory')}
        ondragover={(ev) => onCategoryHeaderDragOver(ev, null)}
        ondragleave={() => onCategoryHeaderDragLeave(null)}
        ondrop={(ev) => void onCategoryHeaderDrop(ev, null)}
      >
        <div class="group-title">
          <Icon name="categoryDashed" class="group-icon" />
          <span class="group-name muted">{app.tr('sidebar.noCategory')}</span>
        </div>
        <span class="group-count">
          {app.tr('sidebar.categoryFolderCount', {
            count: uncategorizedFolders.length,
          })}
        </span>
        <button
          type="button"
          class="icon-btn icon-btn-xs row-menu-btn"
          title={app.tr('sidebar.newFolderHere')}
          aria-label={app.tr('sidebar.newFolderHere')}
          onclick={() => startInline({ mode: 'newFolder', categoryId: null })}
        >
          <Icon name="plus" />
        </button>
      </div>

      <div class="folder-list">
        {#if inlineEdit?.mode === 'newFolder' && inlineEdit.categoryId === null}
          {@render inlineInput(app.tr('sidebar.folderName'))}
        {/if}
        {#each uncategorizedFolders as folder (folder.id)}
          {@render folderRow(folder)}
        {/each}
      </div>
    </div>

    <!-- Subscriptions section -->
    <div class="section-bar">
      <h2 class="section-heading">{app.tr('sidebar.subscriptionsSection')}</h2>
      <div class="section-actions">
        <button
          type="button"
          class="icon-btn icon-btn-sm"
          title={app.tr('sidebar.subscribe')}
          aria-label={app.tr('sidebar.subscribe')}
          onclick={() => app.openSubscribe()}
        >
          <Icon name="plus" />
        </button>
      </div>
    </div>

    {#if app.subscriptions.length === 0}
      <p class="sub-empty-hint">{app.tr('sidebar.sub.emptyHint')}</p>
    {:else}
      {#each app.subscriptions as sub (sub.id)}
        {@const subFolders = sortedSubFolders(sub)}
        {@const statusText = subStatusText(sub)}
        {#if sub.kind === 'category'}
          {@const subCollapseKey = `sub:${sub.id}`}
          {@const isSubCollapsed = collapsed.has(subCollapseKey)}
          <div class="group">
            <div class="group-header" title={sub.name}>
              <button
                type="button"
                class="group-toggle"
                aria-label={app.tr('sidebar.toggleCategory')}
                aria-expanded={!isSubCollapsed}
                onclick={() => toggleCategory(subCollapseKey)}
              >
                <Icon
                  name="chevronRight"
                  size={14}
                  class={isSubCollapsed ? 'chevron' : 'chevron rotated'}
                />
                <Icon name="cloud" class="group-icon" />
                <span class="group-name">{sub.name}</span>
              </button>
              {#if sub.encryption}
                <span class="lock-mark" title={app.tr('password.protectedBadge')}>
                  <Icon name="lock" size={13} />
                </span>
              {/if}
              {@render subMenu(sub)}
            </div>

            {#if statusText}
              <div
                class="sub-status"
                class:sub-status-warn={sub.status === 'gone' || sub.status === 'error'}
              >
                {statusText}
              </div>
            {/if}

            {#if !isSubCollapsed && subFolders.length > 0}
              <div class="folder-list">
                {#each subFolders as folder (folder.id)}
                  <div class="folder-row">
                    <button
                      type="button"
                      class="nav-item folder-item sub-folder-btn"
                      class:active={!app.settingsOpen &&
                        app.view.kind === 'subscription' &&
                        app.view.id === sub.id &&
                        app.view.folderId === folder.id}
                      onclick={() =>
                        app.setView({
                          kind: 'subscription',
                          id: sub.id,
                          folderId: folder.id,
                        })}
                    >
                      <Icon name="folder" class="nav-icon" />
                      <span class="nav-label" title={folder.name}>{folder.name}</span>
                      <span class="nav-count">
                        {app.subscriptionFolderCount(sub.id, folder.id)}
                      </span>
                    </button>
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {:else}
          {@const firstFolder = subFolders[0] ?? null}
          <div class="folder-row sub-single-row">
            <div
              class="nav-item folder-item"
              class:active={!app.settingsOpen &&
                app.view.kind === 'subscription' &&
                app.view.id === sub.id &&
                firstFolder !== null &&
                app.view.folderId === firstFolder.id}
              role="group"
            >
              <button
                type="button"
                class="folder-select"
                disabled={!firstFolder}
                onclick={() => {
                  if (firstFolder) {
                    app.setView({
                      kind: 'subscription',
                      id: sub.id,
                      folderId: firstFolder.id,
                    });
                  }
                }}
              >
                <Icon name="cloud" class="nav-icon" />
                <span class="nav-label" title={firstFolder?.name || sub.name}>
                  {firstFolder?.name || sub.name}
                </span>
                {#if sub.encryption}
                  <span class="lock-mark" title={app.tr('password.protectedBadge')}>
                    <Icon name="lock" size={13} />
                  </span>
                {/if}
                {#if firstFolder}
                  <span class="nav-count">
                    {app.subscriptionFolderCount(sub.id, firstFolder.id)}
                  </span>
                {/if}
              </button>
              {@render subMenu(sub)}
            </div>
            {#if statusText}
              <div
                class="sub-status sub-status-single"
                class:sub-status-warn={sub.status === 'gone' || sub.status === 'error'}
              >
                {statusText}
              </div>
            {/if}
          </div>
        {/if}
      {/each}
    {/if}

    {#if app.settings.keepPixivBookmarks}
      <div class="archive-section">
        <button
          type="button"
          class="nav-item"
          class:active={!app.settingsOpen && app.view.kind === 'pixivBookmarks'}
          onclick={() => app.setView({ kind: 'pixivBookmarks' })}
        >
          <Icon name="bookmark" class="nav-icon" />
          <span class="nav-label">{app.tr('sidebar.pixivBookmarks')}</span>
          <span class="nav-count">{app.pixivBookmarks.length}</span>
        </button>
      </div>
    {/if}
  </nav>
</aside>

<style>
  .sidebar {
    width: 248px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
    background: var(--bg-canvas);
    border-right: 1px solid var(--border);
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 64px;
    padding: 0 20px;
    flex-shrink: 0;
  }

  .brand-icon {
    flex-shrink: 0;
    border-radius: 6px;
  }

  .brand-title {
    font-size: 16px;
    font-weight: 700;
    line-height: 24px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .nav {
    flex: 1;
    overflow-y: auto;
    padding: 0 12px 24px;
    display: flex;
    flex-direction: column;
  }

  .nav-section {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .nav-item {
    position: relative;
    width: 100%;
    min-height: 40px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 12px;
    border: none;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--text-2);
    font-size: 14px;
    text-align: left;
    cursor: pointer;
    transition:
      background-color var(--dur-fast) var(--ease-standard),
      color var(--dur-fast) var(--ease-standard);
  }

  .nav-item:hover {
    background: var(--fill);
    color: var(--text-1);
  }

  .nav-item.active {
    background: var(--color-brand-tint);
    color: var(--color-brand);
    font-weight: 700;
  }

  .nav-item :global(.nav-icon) {
    color: var(--text-3);
  }

  .nav-item.active :global(.nav-icon) {
    color: currentColor;
  }

  .nav-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .nav-count {
    flex-shrink: 0;
    font-size: 12px;
    font-weight: 400;
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
  }

  .nav-item.active .nav-count {
    color: var(--color-brand);
  }

  .section-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin: 16px 0 4px;
    padding: 12px 0 0 12px;
    border-top: 1px solid var(--border);
  }

  .section-heading {
    min-width: 0;
    font-size: 12px;
    font-weight: 700;
    line-height: 20px;
    color: var(--text-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    user-select: none;
  }

  .section-actions {
    display: flex;
    flex-shrink: 0;
  }

  .group {
    position: relative;
    margin-top: 4px;
  }

  .group-header {
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 36px;
    padding: 0 4px 0 4px;
    border-radius: var(--radius-md);
    color: var(--text-1);
    font-size: 13px;
    font-weight: 700;
  }

  .group-header:hover {
    background: var(--fill);
  }

  .group-header.uncategorized {
    padding-left: 26px;
  }

  .group-toggle,
  .group-title {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 36px;
    padding: 0;
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
  }

  .group-toggle {
    cursor: pointer;
  }

  .group-toggle :global(.chevron) {
    color: var(--text-3);
    transition: transform var(--dur-fast) var(--ease-standard);
  }

  .group-toggle :global(.chevron.rotated) {
    transform: rotate(90deg);
  }

  .group-header :global(.group-icon) {
    color: var(--text-3);
  }

  .group-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .group-name.muted {
    color: var(--text-3);
  }

  .group-count {
    flex-shrink: 0;
    font-size: 12px;
    font-weight: 400;
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .folder-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 2px 0 4px 18px;
    padding-left: 8px;
    border-left: 1px solid var(--border);
  }

  .folder-row {
    position: relative;
  }

  .folder-item {
    min-height: 36px;
    padding: 0 4px 0 8px;
    gap: 2px;
  }

  .folder-select {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 36px;
    padding: 0;
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  /* Row "more" buttons appear on hover to keep the tree quiet. */
  .row-menu-btn {
    opacity: 0;
  }

  .nav-item:hover .row-menu-btn,
  .group-header:hover .row-menu-btn,
  .row-menu-btn:focus-visible,
  .row-menu-btn.open {
    opacity: 1;
  }

  .menu-wrap {
    position: relative;
    flex-shrink: 0;
  }

  .row-menu {
    right: 0;
    top: 100%;
    margin-top: 2px;
  }

  .inline-row {
    flex: 1;
    padding: 2px 0;
  }

  .drop-before::before,
  .drop-after::after {
    content: '';
    position: absolute;
    left: 6px;
    right: 6px;
    height: 2px;
    background: var(--color-brand);
    border-radius: 1px;
    pointer-events: none;
    z-index: 5;
  }

  .drop-before::before {
    top: -1px;
  }

  .drop-after::after {
    bottom: -1px;
  }

  .drop-highlight {
    background: var(--color-brand-tint) !important;
    box-shadow: inset 0 0 0 2px var(--color-brand);
  }

  .pub-mark {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    color: var(--color-brand);
  }

  .lock-mark {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    color: var(--text-3);
  }

  .sub-empty-hint {
    padding: 6px 12px;
    font-size: 12px;
    line-height: 18px;
    color: var(--text-3);
  }

  .sub-status {
    padding: 0 12px 4px 28px;
    font-size: 11px;
    line-height: 16px;
    color: var(--text-3);
  }

  .sub-status-single {
    padding-left: 32px;
  }

  .sub-status-warn {
    color: var(--color-warning);
  }

  .sub-folder-btn {
    padding: 0 8px;
    gap: 8px;
  }

  .sub-single-row {
    margin-top: 2px;
  }

  .folder-select:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .archive-section {
    margin-top: 16px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }
</style>
