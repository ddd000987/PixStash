<script lang="ts">
  import { untrack } from 'svelte';
  import { isTypingTarget } from '../../lib/hotkey';
  import { isPickerOpen } from '../../lib/radial/picker';
  import { isRadialMenuOpen } from '../../lib/radial/radialMenu';
  import DetailPanel from './DetailPanel.svelte';
  import Dialog from './Dialog.svelte';
  import ExportDialog from './ExportDialog.svelte';
  import Grid from './Grid.svelte';
  import HoverPreview from './HoverPreview.svelte';
  import LibraryImportDialog from './LibraryImportDialog.svelte';
  import LinkImportDialog from './LinkImportDialog.svelte';
  import PartImportDialog from './PartImportDialog.svelte';
  import PublishDialog from './PublishDialog.svelte';
  import SettingsView from './SettingsView.svelte';
  import Sidebar from './Sidebar.svelte';
  import SubscribeDialog from './SubscribeDialog.svelte';
  import SyncChoiceDialog from './SyncChoiceDialog.svelte';
  import { LibraryState } from './state.svelte';
  import Toasts from './Toasts.svelte';
  import Toolbar from './Toolbar.svelte';

  const app = new LibraryState();
  let toolbarRef = $state<Toolbar | null>(null);

  // init reads reactive state (settingsOpen, view) while it sets things up;
  // untrack it so toggling Settings does not tear the whole page down.
  $effect(() => untrack(() => app.init()));

  $effect(() => {
    document.title = app.tr('library.title');
    document.documentElement.lang = app.activeLang;
  });

  $effect(() => {
    void app.orderedKeys;
    app.pruneSelectionToVisible();
  });

  function onKeydown(ev: KeyboardEvent) {
    if (
      app.settingsOpen ||
      app.confirmDialog ||
      app.exportDialog ||
      app.libraryImportDialog ||
      app.partImportDialog ||
      app.linkImportDialog ||
      app.syncChoiceDialog ||
      app.publishDialog ||
      app.subscribeDialog
    ) {
      return;
    }
    if (isRadialMenuOpen() || isPickerOpen()) return;
    if (isTypingTarget(document.activeElement)) return;

    if ((ev.ctrlKey || ev.metaKey) && ev.code === 'KeyA' && !ev.altKey && !ev.shiftKey) {
      ev.preventDefault();
      app.selectAllVisible();
      return;
    }

    if (ev.key === 'Escape' && (app.selection.selected.size > 0 || app.selectMode)) {
      ev.preventDefault();
      app.setSelectMode(false);
      return;
    }

    if (ev.key === 'Delete' && app.selection.selected.size > 0) {
      ev.preventDefault();
      void toolbarRef?.deleteSelected();
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="shell">
  <Sidebar {app} />

  {#if app.settingsOpen}
    <SettingsView {app} />
  {:else}
    <main class="main-col">
      <Toolbar bind:this={toolbarRef} {app} />
      <Grid {app} />
    </main>

    {#if app.focusedItem}
      <DetailPanel {app} item={app.focusedItem} />
    {/if}
  {/if}
</div>

<Dialog {app} />
<LibraryImportDialog {app} />
<PartImportDialog {app} />
<LinkImportDialog {app} />
<ExportDialog {app} />
<SyncChoiceDialog {app} />
<PublishDialog {app} />
<SubscribeDialog {app} />
<Toasts {app} />
<HoverPreview {app} />

<style>
  .shell {
    display: flex;
    height: 100%;
    width: 100%;
    overflow: hidden;
  }

  .main-col {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
    background: var(--bg-canvas);
  }

  @media (max-width: 1120px) {
    .shell :global(.sidebar) {
      width: 216px;
    }

    .shell :global(.detail) {
      width: 320px;
    }
  }
</style>
