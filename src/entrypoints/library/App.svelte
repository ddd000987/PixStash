<script lang="ts">
  import { isTypingTarget } from '../../lib/hotkey';
  import DetailPanel from './DetailPanel.svelte';
  import Dialog from './Dialog.svelte';
  import ExportDialog from './ExportDialog.svelte';
  import FeedView from './FeedView.svelte';
  import Grid from './Grid.svelte';
  import LibraryImportDialog from './LibraryImportDialog.svelte';
  import PartImportDialog from './PartImportDialog.svelte';
  import SettingsView from './SettingsView.svelte';
  import Sidebar from './Sidebar.svelte';
  import { LibraryState } from './state.svelte';
  import Toasts from './Toasts.svelte';
  import Toolbar from './Toolbar.svelte';

  const app = new LibraryState();
  let toolbarRef = $state<Toolbar | null>(null);

  $effect(() => app.init());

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
      app.view.kind === 'following' ||
      app.confirmDialog ||
      app.exportDialog ||
      app.libraryImportDialog ||
      app.partImportDialog
    ) {
      return;
    }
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
  {:else if app.view.kind === 'following'}
    <FeedView {app} />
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
<ExportDialog {app} />
<Toasts {app} />

<style>
  :global(:root) {
    --bg: #f6f7f9;
    --surface: #ffffff;
    --surface-muted: #e5e7eb;
    --text: #111827;
    --text-muted: #6b7280;
    --border: #e5e7eb;
    --accent: #2563eb;
    --accent-soft: rgba(37, 99, 235, 0.12);
    --danger: #dc2626;
    --warning: #d97706;
    --badge-bg: rgba(17, 24, 39, 0.78);
    --badge-text: #ffffff;
    --toast-bg: #111827;
    --toast-text: #ffffff;
    --shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  }

  @media (prefers-color-scheme: dark) {
    :global(:root) {
      --bg: #111318;
      --surface: #1b1f27;
      --surface-muted: #2a303c;
      --text: #f3f4f6;
      --text-muted: #9ca3af;
      --border: #2d3340;
      --accent: #60a5fa;
      --accent-soft: rgba(96, 165, 250, 0.16);
      --danger: #f87171;
      --warning: #fbbf24;
      --badge-bg: rgba(0, 0, 0, 0.76);
      --badge-text: #f9fafb;
      --toast-bg: #f3f4f6;
      --toast-text: #111827;
      --shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
    }
  }

  :global(*),
  :global(*::before),
  :global(*::after) {
    box-sizing: border-box;
  }

  :global(html),
  :global(body),
  :global(#app) {
    height: 100%;
    margin: 0;
  }

  :global(body) {
    background: var(--bg);
    color: var(--text);
    font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto,
      sans-serif;
    line-height: 1.4;
    overflow: hidden;
  }

  :global(:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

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
  }

  @media (max-width: 1120px) {
    .shell :global(.sidebar) {
      width: 210px;
    }

    .shell :global(.detail) {
      width: 300px;
    }
  }
</style>
