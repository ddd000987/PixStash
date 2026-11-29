<script lang="ts">
  import { untrack } from 'svelte';
  import { isTypingTarget } from '../../lib/hotkey';
  import { isPickerOpen } from '../../lib/radial/picker';
  import { isRadialMenuOpen } from '../../lib/radial/radialMenu';
  import { setOverlayTheme } from '../../lib/radial/theme';
  import AuthorCard from './AuthorCard.svelte';
  import DetailPanel from './DetailPanel.svelte';
  import Dialog from './Dialog.svelte';
  import ExportDialog from './ExportDialog.svelte';
  import Grid from './Grid.svelte';
  import HoverPreview from './HoverPreview.svelte';
  import LibraryImportDialog from './LibraryImportDialog.svelte';
  import LinkImportDialog from './LinkImportDialog.svelte';
  import PartImportDialog from './PartImportDialog.svelte';
  import PublishDialog from './PublishDialog.svelte';
  import SelectionBar from './SelectionBar.svelte';
  import SettingsView from './SettingsView.svelte';
  import Sidebar from './Sidebar.svelte';
  import SubscribeDialog from './SubscribeDialog.svelte';
  import SyncChoiceDialog from './SyncChoiceDialog.svelte';
  import { LibraryState } from './state.svelte';
  import Toasts from './Toasts.svelte';
  import Toolbar from './Toolbar.svelte';

  const app = new LibraryState();
  let selectionBarRef = $state<SelectionBar | null>(null);

  // init reads reactive state (settingsOpen, view) while it sets things up;
  // untrack it so toggling Settings does not tear the whole page down.
  $effect(() => untrack(() => app.init()));

  $effect(() => {
    document.title = app.tr('library.title');
    document.documentElement.lang = app.activeLang;
  });

  $effect(() => {
    const theme = app.settings.theme;
    setOverlayTheme(theme);
    if (theme === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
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

    if (
      app.focusedKey &&
      (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      !ev.altKey &&
      !ev.shiftKey &&
      !document.querySelector(
        '.menu, [role="menu"], [role="dialog"], dialog[open]',
      )
    ) {
      const idx = app.orderedKeys.indexOf(app.focusedKey);
      const nextKey =
        idx >= 0
          ? app.orderedKeys[idx + (ev.key === 'ArrowLeft' ? -1 : 1)]
          : undefined;
      if (nextKey) {
        ev.preventDefault();
        app.focusedKey = nextKey;
      }
      return;
    }

    if (ev.key === 'Escape') {
      // An open toolbar popover or menu handles its own Escape first.
      if (document.querySelector('.popover, [role="menu"]')) return;
      if (app.focusedKey) {
        ev.preventDefault();
        app.closeDetail();
        return;
      }
      if (app.selection.selected.size > 0 || app.selectMode) {
        ev.preventDefault();
        app.setSelectMode(false);
        return;
      }
    }

    if (ev.key === 'Delete' && app.selection.selected.size > 0) {
      ev.preventDefault();
      void selectionBarRef?.deleteSelected();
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
      <Toolbar {app} />
      <Grid {app} />
      <SelectionBar bind:this={selectionBarRef} {app} />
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
<AuthorCard {app} />

<style>
  .shell {
    position: relative;
    display: flex;
    height: 100%;
    width: 100%;
    overflow: hidden;
  }

  .main-col {
    position: relative;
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
  }
</style>
