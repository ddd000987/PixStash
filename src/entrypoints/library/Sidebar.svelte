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
  import Icon, { type IconName } from './Icon.svelte';
  import {
    SETTINGS_CATEGORIES,
    type LibraryState,
    type SettingsCategory,
  } from './state.svelte';

  let { app }: { app: LibraryState } = $props();

  const cloudSignInAvailable = hasSignIn();

  const appVersion = (() => {
    try {
      return browser.runtime.getManifest().version;
    } catch {
      return '';
    }
  })();

  const SETTINGS_ICONS: Record<SettingsCategory, IconName> = {
    general: 'sliders',
    hotkeys: 'keyboard',
    pixiv: 'browser',
    archive: 'bookmark',
    storage: 'database',
    cloud: 'cloud',
  };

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

  // Open context menu id: `cat:{id}`, `folder:{id}`, `sub:{id}`, or `import`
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

  function toggleSidebarCollapse(): void {
    void app.updateSettings({
      sidebarCollapsed: !app.settings.sidebarCollapsed,
    });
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
      app.settingsCategory = 'cloud';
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
      ids.splice(
        catDropPos === 'before' ? targetIdx : targetIdx + 1,
        0,
        draggedCatId,
      );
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
  {@const isCurrent =
    !app.settingsOpen &&
    app.view.kind === 'folder' &&
    app.view.id === folder.id}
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
        class:current={isCurrent}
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
          aria-current={isCurrent ? 'page' : undefined}
          title={folder.name}
          onclick={() => app.setView({ kind: 'folder', id: folder.id })}
        >
          <Icon name="folder" size={16} class="nav-icon" />
          <span class="label">{folder.name}</span>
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
          <span class="count num">{folderCount(folder.id)}</span>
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
                openMenu === `folder:${folder.id}`
                  ? null
                  : `folder:${folder.id}`;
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
              {#if cloudSignInAvailable}
                {#if pub}
                  <button
                    type="button"
                    class="menu-item"
                    onclick={() =>
                      void copyLink(driveShareLink({ fileId: pub.id }))}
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
                    onclick={() =>
                      startPublish('folder', folder.id, folder.name)}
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

{#snippet collapseButton()}
  {@const label = app.settings.sidebarCollapsed
    ? app.tr('sidebar.expand')
    : app.tr('sidebar.collapse')}
  <button
    type="button"
    class="icon-btn side-icon-btn collapse-btn"
    aria-label={label}
    title={label}
    aria-pressed={app.settings.sidebarCollapsed}
    onclick={toggleSidebarCollapse}
  >
    <Icon name="sidebar" size={18} />
  </button>
{/snippet}

<aside
  class="side"
  class:collapsed={app.settings.sidebarCollapsed}
  aria-label={app.settingsOpen
    ? app.tr('settings.categories')
    : app.tr('library.title')}
>
  <div class="side-head">
    <img class="logo" src="/icon/32.png" alt="" width="28" height="28" />
    <span class="brand-name">
      {app.settingsOpen ? app.tr('settings.title') : app.tr('library.title')}
    </span>
  </div>

  {#if app.settingsOpen}
    <nav class="side-scroll" aria-label={app.tr('settings.categories')}>
      <div class="side-sec">
        <button
          type="button"
          class="nav-item"
          title={app.tr('settings.back')}
          onclick={() => app.closeSettings()}
        >
          <Icon name="back" size={18} class="nav-icon" />
          <span class="label">{app.tr('settings.back')}</span>
        </button>
      </div>

      <div class="side-sec">
        {#each SETTINGS_CATEGORIES as cat (cat)}
          {@const label = app.tr(`settings.cat.${cat}`)}
          <button
            type="button"
            class="nav-item"
            aria-current={app.settingsCategory === cat ? 'page' : undefined}
            title={label}
            onclick={() => {
              app.settingsCategory = cat;
            }}
          >
            <Icon name={SETTINGS_ICONS[cat]} size={18} class="nav-icon" />
            <span class="label">{label}</span>
          </button>
        {/each}
      </div>
    </nav>

    <div class="side-foot">
      <span class="side-empty side-version">
        {appVersion ? `PixStash ${appVersion}` : 'PixStash'}
      </span>
      {@render collapseButton()}
    </div>
  {:else}
    <nav class="side-scroll" aria-label={app.tr('library.title')}>
      <!-- Browse section -->
      <div class="side-sec">
        <button
          type="button"
          class="nav-item"
          aria-current={app.view.kind === 'all' ? 'page' : undefined}
          title={app.tr('sidebar.all')}
          onclick={() => app.setView({ kind: 'all' })}
        >
          <Icon name="all" size={18} class="nav-icon" />
          <span class="label">{app.tr('sidebar.all')}</span>
          <span class="count num">{app.allVisibleItems.length}</span>
        </button>

        {#if app.unsortedFolder}
          {@const unsorted = app.unsortedFolder}
          {@const unsortedLabel = app.folderDisplayName(unsorted)}
          <button
            type="button"
            class="nav-item"
            aria-current={app.view.kind === 'folder' &&
            app.view.id === UNSORTED_FOLDER_ID
              ? 'page'
              : undefined}
            class:drop-highlight={itemDropFolderId === UNSORTED_FOLDER_ID}
            title={unsortedLabel}
            onclick={() =>
              app.setView({ kind: 'folder', id: UNSORTED_FOLDER_ID })}
            ondragover={(ev) => onFolderDragOver(ev, unsorted, false)}
            ondragleave={() => onFolderDragLeave(UNSORTED_FOLDER_ID)}
            ondrop={(ev) => void onFolderDrop(ev, unsorted, false)}
          >
            <Icon name="inbox" size={18} class="nav-icon" />
            <span class="label">{unsortedLabel}</span>
            <span class="count num">{folderCount(UNSORTED_FOLDER_ID)}</span>
          </button>
        {/if}

        {#if app.settings.keepPixivBookmarks}
          <button
            type="button"
            class="nav-item"
            aria-current={app.view.kind === 'pixivBookmarks'
              ? 'page'
              : undefined}
            title={app.tr('sidebar.pixivBookmarks')}
            onclick={() => app.setView({ kind: 'pixivBookmarks' })}
          >
            <Icon name="bookmark" size={18} class="nav-icon" />
            <span class="label">{app.tr('sidebar.pixivBookmarks')}</span>
            <span class="count num">{app.pixivBookmarks.length}</span>
          </button>
        {/if}
      </div>

      <!-- Categories and folders section -->
      <div class="side-sec side-tree">
        <div class="sec-head">
          <h2 class="sec-title">{app.tr('sidebar.foldersSection')}</h2>
          <button
            type="button"
            class="icon-btn side-icon-btn"
            title={app.tr('sidebar.newCategory')}
            aria-label={app.tr('sidebar.newCategory')}
            onclick={() => startInline({ mode: 'newCategory' })}
          >
            <Icon name="categoryPlus" size={16} />
          </button>
          <button
            type="button"
            class="icon-btn side-icon-btn"
            title={app.tr('sidebar.newFolder')}
            aria-label={app.tr('sidebar.newFolder')}
            onclick={() =>
              startInline({ mode: 'newFolder', categoryId: null })}
          >
            <Icon name="folderPlus" size={16} />
          </button>
          <div class="menu-wrap">
            <button
              type="button"
              class="icon-btn side-icon-btn"
              class:open={openMenu === 'import'}
              title={app.tr('sidebar.importPart')}
              aria-label={app.tr('sidebar.importPart')}
              aria-expanded={openMenu === 'import'}
              onclick={(ev) => {
                ev.stopPropagation();
                openMenu = openMenu === 'import' ? null : 'import';
              }}
            >
              <Icon name="import" size={16} />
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
            class="cat-group"
            class:drop-before={categoryDropTarget?.categoryId === cat.id &&
              categoryDropTarget.position === 'before'}
            class:drop-after={categoryDropTarget?.categoryId === cat.id &&
              categoryDropTarget.position === 'after'}
          >
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
              class="cat-row"
              class:expanded={!isCollapsed}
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
                  class="nav-item cat-toggle"
                  aria-label={app.tr('sidebar.toggleCategory')}
                  aria-expanded={!isCollapsed}
                  onclick={() => toggleCategory(cat.id)}
                >
                  <Icon
                    name="chevronRight"
                    size={14}
                    class="caret"
                  />
                  <span class="label">{cat.name}</span>
                  {#if catPub}
                    <span
                      class="pub-mark"
                      title={app.tr('publish.publishedBadge')}
                    >
                      <Icon name="cloud" size={14} />
                    </span>
                    {#if catPub.encryption}
                      <span
                        class="lock-mark"
                        title={app.tr('password.protectedBadge')}
                      >
                        <Icon name="lock" size={13} />
                      </span>
                    {/if}
                  {/if}
                  <span class="hover-meta num">
                    {app.tr('sidebar.categoryFolderCount', {
                      count: catFolders.length,
                    })}
                  </span>
                </button>

                <div class="menu-wrap">
                  <button
                    type="button"
                    class="icon-btn icon-btn-xs row-menu-btn"
                    class:open={openMenu === `cat:${cat.id}`}
                    aria-label={app.tr('sidebar.menu')}
                    onclick={(ev) => {
                      ev.stopPropagation();
                      openMenu =
                        openMenu === `cat:${cat.id}` ? null : `cat:${cat.id}`;
                    }}
                  >
                    <Icon name="more" />
                  </button>
                  {#if openMenu === `cat:${cat.id}`}
                    <!-- svelte-ignore a11y_click_events_have_key_events -->
                    <!-- svelte-ignore a11y_no_static_element_interactions -->
                    <div
                      class="menu row-menu"
                      onclick={(ev) => ev.stopPropagation()}
                    >
                      <button
                        type="button"
                        class="menu-item"
                        onclick={() =>
                          startInline(
                            { mode: 'renameCategory', id: cat.id },
                            cat.name,
                          )}
                      >
                        {app.tr('sidebar.rename')}
                      </button>
                      <button
                        type="button"
                        class="menu-item"
                        onclick={() =>
                          startInline({
                            mode: 'newFolder',
                            categoryId: cat.id,
                          })}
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
                              void copyLink(
                                driveShareLink({ fileId: catPub.id }),
                              )}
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
                            onclick={() =>
                              startPublish('category', cat.id, cat.name)}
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
        <div class="cat-group">
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="cat-row uncategorized"
            class:drop-highlight={folderDropTarget?.categoryId === null &&
              folderDropTarget.position === 'into'}
            title={app.tr('sidebar.categoryLabel') +
              ': ' +
              app.tr('sidebar.noCategory')}
            ondragover={(ev) => onCategoryHeaderDragOver(ev, null)}
            ondragleave={() => onCategoryHeaderDragLeave(null)}
            ondrop={(ev) => void onCategoryHeaderDrop(ev, null)}
          >
            <div class="nav-item cat-static">
              <Icon name="categoryDashed" size={14} class="nav-icon" />
              <span class="label muted">{app.tr('sidebar.noCategory')}</span>
              <span class="hover-meta num">
                {app.tr('sidebar.categoryFolderCount', {
                  count: uncategorizedFolders.length,
                })}
              </span>
            </div>
            <button
              type="button"
              class="icon-btn icon-btn-xs row-menu-btn"
              title={app.tr('sidebar.newFolderHere')}
              aria-label={app.tr('sidebar.newFolderHere')}
              onclick={() =>
                startInline({ mode: 'newFolder', categoryId: null })}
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
      </div>

      <!-- Subscriptions section -->
      <div class="side-sec side-subs">
        <div class="sec-head">
          <h2 class="sec-title">{app.tr('sidebar.subscriptionsSection')}</h2>
          <button
            type="button"
            class="icon-btn side-icon-btn"
            title={app.tr('sidebar.subscribe')}
            aria-label={app.tr('sidebar.subscribe')}
            onclick={() => app.openSubscribe()}
          >
            <Icon name="plus" size={16} />
          </button>
        </div>

        {#if app.subscriptions.length === 0}
          <p class="side-empty">{app.tr('sidebar.sub.emptyHint')}</p>
        {:else}
          {#each app.subscriptions as sub (sub.id)}
            {@const subFolders = sortedSubFolders(sub)}
            {@const statusText = subStatusText(sub)}
            {#if sub.kind === 'category'}
              {@const subCollapseKey = `sub:${sub.id}`}
              {@const isSubCollapsed = collapsed.has(subCollapseKey)}
              <div class="cat-group">
                <div
                  class="cat-row"
                  class:expanded={!isSubCollapsed}
                  title={sub.name}
                >
                  <button
                    type="button"
                    class="nav-item cat-toggle"
                    aria-label={app.tr('sidebar.toggleCategory')}
                    aria-expanded={!isSubCollapsed}
                    onclick={() => toggleCategory(subCollapseKey)}
                  >
                    <Icon name="chevronRight" size={14} class="caret" />
                    <Icon name="cloud" size={15} class="nav-icon" />
                    <span class="label">{sub.name}</span>
                    {#if sub.encryption}
                      <span
                        class="lock-mark"
                        title={app.tr('password.protectedBadge')}
                      >
                        <Icon name="lock" size={13} />
                      </span>
                    {/if}
                  </button>
                  {@render subMenu(sub)}
                </div>

                {#if statusText}
                  <div
                    class="sub-status"
                    class:sub-status-warn={sub.status === 'gone' ||
                      sub.status === 'error'}
                  >
                    {statusText}
                  </div>
                {/if}

                {#if !isSubCollapsed && subFolders.length > 0}
                  <div class="folder-list">
                    {#each subFolders as folder (folder.id)}
                      {@const isSubCurrent =
                        !app.settingsOpen &&
                        app.view.kind === 'subscription' &&
                        app.view.id === sub.id &&
                        app.view.folderId === folder.id}
                      <div class="folder-row">
                        <button
                          type="button"
                          class="nav-item"
                          aria-current={isSubCurrent ? 'page' : undefined}
                          title={folder.name}
                          onclick={() =>
                            app.setView({
                              kind: 'subscription',
                              id: sub.id,
                              folderId: folder.id,
                            })}
                        >
                          <Icon name="folder" size={16} class="nav-icon" />
                          <span class="label">{folder.name}</span>
                          <span class="count num">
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
              {@const isSingleCurrent =
                !app.settingsOpen &&
                app.view.kind === 'subscription' &&
                app.view.id === sub.id &&
                firstFolder !== null &&
                app.view.folderId === firstFolder.id}
              <div class="folder-row sub-single-row">
                <div
                  class="nav-item folder-item"
                  class:current={isSingleCurrent}
                  role="group"
                >
                  <button
                    type="button"
                    class="folder-select"
                    aria-current={isSingleCurrent ? 'page' : undefined}
                    disabled={!firstFolder}
                    title={firstFolder?.name || sub.name}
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
                    <Icon name="cloud" size={16} class="nav-icon" />
                    <span class="label">{firstFolder?.name || sub.name}</span>
                    {#if sub.encryption}
                      <span
                        class="lock-mark"
                        title={app.tr('password.protectedBadge')}
                      >
                        <Icon name="lock" size={13} />
                      </span>
                    {/if}
                    {#if firstFolder}
                      <span class="count num">
                        {app.subscriptionFolderCount(sub.id, firstFolder.id)}
                      </span>
                    {/if}
                  </button>
                  {@render subMenu(sub)}
                </div>
                {#if statusText}
                  <div
                    class="sub-status sub-status-single"
                    class:sub-status-warn={sub.status === 'gone' ||
                      sub.status === 'error'}
                  >
                    {statusText}
                  </div>
                {/if}
              </div>
            {/if}
          {/each}
        {/if}
      </div>
    </nav>

    <div class="side-foot">
      <button
        type="button"
        class="nav-item"
        title={app.tr('toolbar.settings')}
        onclick={() => app.openSettings()}
      >
        <Icon name="settings" size={18} class="nav-icon" />
        <span class="label">{app.tr('toolbar.settings')}</span>
      </button>
      {@render collapseButton()}
    </div>
  {/if}
</aside>

<style>
  .side {
    flex: none;
    width: 248px;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--bg-surface);
    border-right: 1px solid var(--border);
    transition: width 200ms var(--ease-standard);
  }

  .side-head {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 14px 12px 10px 16px;
    flex-shrink: 0;
  }

  .logo {
    width: 28px;
    height: 28px;
    border-radius: var(--radius-md);
    flex: none;
    display: block;
  }

  .brand-name {
    font-weight: 700;
    font-size: 15px;
    line-height: 22px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex: 1;
    color: var(--text-1);
  }

  .side-scroll {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 4px 8px 12px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .side-sec {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .sec-head {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 4px 4px 10px;
    min-height: 30px;
  }

  .sec-title {
    flex: 1;
    min-width: 0;
    font-size: 12px;
    font-weight: 600;
    line-height: 18px;
    color: var(--text-3);
    letter-spacing: 0.04em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    user-select: none;
  }

  .side-icon-btn {
    width: 32px;
    height: 32px;
    border-radius: var(--radius-md);
  }

  .side-icon-btn[aria-pressed='true'],
  .side-icon-btn.open {
    background: var(--color-brand-tint);
    color: var(--color-brand);
  }

  .nav-item {
    position: relative;
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 36px;
    padding: 0 10px;
    border: 0;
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
    background: var(--fill-hover);
    color: var(--text-1);
  }

  .nav-item[aria-current='page'],
  .nav-item.current {
    background: var(--color-brand-tint);
    color: var(--color-brand);
    font-weight: 600;
  }

  .nav-item :global(.nav-icon) {
    color: var(--text-3);
  }

  .nav-item:hover :global(.nav-icon) {
    color: inherit;
  }

  .nav-item[aria-current='page'] :global(.nav-icon),
  .nav-item.current :global(.nav-icon) {
    color: currentColor;
  }

  .label {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .label.muted {
    color: var(--text-3);
  }

  .count {
    flex-shrink: 0;
    font-size: 12px;
    font-weight: 400;
    color: var(--text-3);
  }

  .num {
    font-variant-numeric: tabular-nums;
  }

  .nav-item[aria-current='page'] .count,
  .nav-item.current .count {
    color: var(--color-brand);
  }

  /* Categories */
  .cat-group {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .cat-row {
    display: flex;
    align-items: center;
    gap: 2px;
    border-radius: var(--radius-md);
  }

  .cat-row .cat-toggle,
  .cat-row .cat-static {
    flex: 1;
    min-width: 0;
    padding: 0 6px 0 4px;
    gap: 6px;
    font-weight: 600;
    color: var(--text-1);
  }

  .cat-row .cat-static {
    cursor: default;
    padding-left: 8px;
  }

  .cat-row .cat-static:hover {
    background: transparent;
  }

  .cat-row:hover {
    background: var(--fill);
  }

  .cat-row:hover .cat-toggle:hover {
    background: transparent;
  }

  .cat-row :global(.caret) {
    transition: transform var(--dur-fast) var(--ease-standard);
    color: var(--text-3);
  }

  .cat-row.expanded :global(.caret) {
    transform: rotate(90deg);
  }

  .cat-row .hover-meta {
    flex-shrink: 0;
    font-size: 12px;
    color: var(--text-3);
    font-weight: 400;
    opacity: 0;
    transition: opacity 120ms var(--ease-standard);
    white-space: nowrap;
  }

  .cat-row:hover .hover-meta,
  .cat-row:focus-within .hover-meta {
    opacity: 1;
  }

  .folder-list {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding-left: 18px;
  }

  .folder-row {
    position: relative;
  }

  .folder-item {
    padding: 0 4px 0 10px;
    gap: 2px;
    cursor: default;
  }

  .folder-select {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 36px;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .folder-select:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .row-menu-btn {
    opacity: 0;
    border-radius: var(--radius-sm);
    transition:
      opacity 120ms var(--ease-standard),
      background-color var(--dur-fast) var(--ease-standard),
      color var(--dur-fast) var(--ease-standard);
  }

  .nav-item:hover .row-menu-btn,
  .cat-row:hover .row-menu-btn,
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

  .side-empty {
    margin: 0;
    padding: 2px 10px;
    font-size: 12px;
    line-height: 18px;
    color: var(--text-3);
  }

  .side-version {
    flex: 1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .side-foot {
    flex-shrink: 0;
    padding: 8px;
    border-top: 1px solid var(--border);
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .side-foot .nav-item {
    flex: 1;
  }

  /* Collapsed 64px icon rail */
  .side.collapsed {
    width: 64px;
  }

  .side.collapsed .brand-name,
  .side.collapsed .label,
  .side.collapsed .count,
  .side.collapsed .sec-head,
  .side.collapsed .side-tree,
  .side.collapsed .side-empty,
  .side.collapsed .side-subs {
    display: none;
  }

  .side.collapsed .side-head {
    padding-left: 18px;
  }

  .side.collapsed .nav-item {
    justify-content: center;
    padding: 0;
  }

  .side.collapsed .side-foot {
    flex-direction: column;
  }

  .side.collapsed .side-foot .nav-item {
    flex: none;
  }

  /* Inline editing & drag indicators */
  .inline-row {
    flex: 1;
    padding: 2px 4px;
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

  /* Cloud / lock badges & subscription status */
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

  .sub-status {
    padding: 0 10px 4px 26px;
    font-size: 11px;
    line-height: 16px;
    color: var(--text-3);
  }

  .sub-status-single {
    padding-left: 30px;
  }

  .sub-status-warn {
    color: var(--color-warning);
  }

  .sub-single-row {
    margin-top: 1px;
  }
</style>
