<script lang="ts">
  import {
    countFile,
    countLibrary,
    replaceLibrary,
  } from '../../lib/backup/import';
  import type {
    BackupData,
    LibraryCounts,
    ReplaceSummary,
  } from '../../lib/backup/types';
  import { readBackupFile } from '../../lib/backup/zip';
  import { db } from '../../lib/db';
  import { sendRequest } from '../../lib/messages';
  import { formatErrorDetail, parseErrorKey } from './backup';
  import { formatDate } from './helpers';
  import Icon from './Icon.svelte';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();
  let dialogEl = $state<HTMLDialogElement | null>(null);

  type Phase =
    | 'reading'
    | 'parseError'
    | 'warning'
    | 'replacing'
    | 'summary'
    | 'applyError';

  let phase = $state<Phase>('reading');
  let backupData = $state.raw<BackupData | null>(null);
  let currentCounts = $state.raw<LibraryCounts | null>(null);
  let fileCounts = $state.raw<LibraryCounts | null>(null);
  let summary = $state.raw<ReplaceSummary | null>(null);
  let acknowledged = $state(false);
  let errorTitle = $state('');
  let errorDetail = $state<string | null>(null);

  const busy = $derived(phase === 'reading' || phase === 'replacing');
  const canReplace = $derived(
    phase === 'warning' && acknowledged && backupData !== null,
  );

  $effect(() => {
    const state = app.libraryImportDialog;
    const el = dialogEl;
    if (!el) return;

    if (!state) {
      if (el.open) el.close();
      return;
    }

    if (!el.open) {
      el.showModal();
    }

    phase = 'reading';
    backupData = null;
    currentCounts = null;
    fileCounts = null;
    summary = null;
    acknowledged = false;
    errorTitle = '';
    errorDetail = null;

    let cancelled = false;

    void (async () => {
      try {
        const res = await readBackupFile(state.file);
        if (cancelled) return;
        if (!res.ok) {
          errorTitle = app.tr(parseErrorKey(res.error));
          errorDetail = res.message ?? null;
          phase = 'parseError';
          return;
        }

        if (res.data.file.scope.type !== 'all') {
          errorTitle = app.tr('import.library.wrongScope');
          errorDetail = null;
          phase = 'parseError';
          return;
        }

        const current = await countLibrary(db);
        if (cancelled) return;

        backupData = res.data;
        currentCounts = current;
        fileCounts = countFile(res.data);
        phase = 'warning';
      } catch (err) {
        if (cancelled) return;
        errorTitle = app.tr('import.error.invalidFile');
        errorDetail = formatErrorDetail(err);
        phase = 'parseError';
      }
    })();

    return () => {
      cancelled = true;
    };
  });

  function close(): void {
    if (busy) return;
    app.closeLibraryImport();
  }

  function onCancel(ev: Event): void {
    ev.preventDefault();
    close();
  }

  function onBackdropClick(ev: MouseEvent): void {
    if (ev.target === dialogEl) {
      close();
    }
  }

  function exportCurrentFirst(): void {
    if (busy) return;
    app.openExport({ type: 'all' }, app.tr('export.scope.all'));
  }

  async function runReplace(): Promise<void> {
    if (!canReplace || !backupData) return;
    const data = backupData;
    phase = 'replacing';

    try {
      await sendRequest({ type: 'clearThumbCache' }).catch(() => {});
      const result = await replaceLibrary(db, data, {
        writeThumbs: app.settings.cacheThumbnails,
      });
      void sendRequest({
        type: 'importApplied',
        keys: [],
        replaced: true,
      }).catch(() => {});

      app.setSelectMode(false);
      app.setView({ kind: 'all' });

      summary = result;
      phase = 'summary';
      app.pushToast(app.tr('import.library.toastDone'));
    } catch (err) {
      errorTitle = app.tr('import.library.failed');
      errorDetail = formatErrorDetail(err);
      phase = 'applyError';
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={dialogEl}
  class="dialog"
  style="--dialog-width: 520px"
  oncancel={onCancel}
  onclick={onBackdropClick}
>
  {#if app.libraryImportDialog}
    <div class="dialog-box">
      <h2 class="dialog-title">
        {phase === 'summary'
          ? app.tr('import.library.summaryTitle')
          : app.tr('import.library.title')}
      </h2>

      {#if phase === 'reading'}
        <p class="dialog-body">{app.tr('import.reading')}</p>
      {:else if phase === 'parseError' || phase === 'applyError'}
        <p class="dialog-error">{errorTitle}</p>
        {#if errorDetail}
          <p class="dialog-detail">{errorDetail}</p>
        {/if}
        <div class="dialog-actions">
          <button type="button" class="btn btn-primary" onclick={close}>
            {app.tr('dialog.close')}
          </button>
        </div>
      {:else if (phase === 'warning' || phase === 'replacing') && backupData && currentCounts && fileCounts}
        <div class="banner banner-danger" role="alert">
          <Icon name="alert" size={20} class="banner-icon" />
          <div class="danger-text">
            <strong class="danger-heading">
              {app.tr('import.library.warnHeading')}
            </strong>
            <p class="danger-body">{app.tr('import.library.warnBody')}</p>
          </div>
        </div>

        <table class="compare-table">
          <thead>
            <tr>
              <th></th>
              <th class="num">{app.tr('import.library.colCurrent')}</th>
              <th class="num">{app.tr('import.library.colFile')}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{app.tr('import.library.rowItems')}</td>
              <td class="num">{currentCounts.items}</td>
              <td class="num">{fileCounts.items}</td>
            </tr>
            <tr>
              <td>{app.tr('import.library.rowCategories')}</td>
              <td class="num">{currentCounts.categories}</td>
              <td class="num">{fileCounts.categories}</td>
            </tr>
            <tr>
              <td>{app.tr('import.library.rowFolders')}</td>
              <td class="num">{currentCounts.folders}</td>
              <td class="num">{fileCounts.folders}</td>
            </tr>
            <tr>
              <td>{app.tr('import.library.rowFollows')}</td>
              <td class="num">{currentCounts.follows}</td>
              <td class="num">{fileCounts.follows}</td>
            </tr>
            <tr>
              <td>{app.tr('import.library.rowThumbs')}</td>
              <td class="num">{currentCounts.thumbs}</td>
              <td class="num">{fileCounts.thumbs}</td>
            </tr>
          </tbody>
        </table>

        <div class="meta-bar">
          <span>
            {app.tr('import.meta.exportedAt', {
              date:
                formatDate(backupData.file.exportedAt, app.activeLang) ||
                backupData.file.exportedAt,
            })}
          </span>
        </div>

        {#if backupData.invalid > 0}
          <p class="warn-line">
            {app.tr('import.skippedInvalid', { count: backupData.invalid })}
          </p>
        {/if}

        <div class="export-first-row">
          <button
            type="button"
            class="btn"
            disabled={phase === 'replacing'}
            onclick={exportCurrentFirst}
          >
            {app.tr('import.library.exportFirst')}
          </button>
        </div>

        <label class="check-row confirm-check">
          <input
            type="checkbox"
            bind:checked={acknowledged}
            disabled={phase === 'replacing'}
          />
          <span>{app.tr('import.library.confirmCheck')}</span>
        </label>

        <div class="dialog-actions">
          <button
            type="button"
            class="btn"
            disabled={phase === 'replacing'}
            onclick={close}
          >
            {app.tr('dialog.cancel')}
          </button>
          <button
            type="button"
            class="btn btn-danger"
            disabled={!canReplace}
            onclick={() => void runReplace()}
          >
            {phase === 'replacing'
              ? app.tr('import.library.replacing')
              : app.tr('import.library.action')}
          </button>
        </div>
      {:else if phase === 'summary' && summary}
        <p class="summary-text">
          {app.tr('import.library.summaryBody', {
            items: summary.counts.items,
            categories: summary.counts.categories,
            folders: summary.counts.folders,
            follows: summary.counts.follows,
          })}
        </p>
        <div class="dialog-actions">
          <button type="button" class="btn btn-primary" onclick={close}>
            {app.tr('dialog.close')}
          </button>
        </div>
      {/if}
    </div>
  {/if}
</dialog>

<style>
  .danger-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .danger-heading {
    font-size: 14px;
    font-weight: 700;
    color: var(--color-danger);
  }

  .danger-body {
    font-size: 13px;
    line-height: 20px;
    color: var(--text-1);
  }

  .compare-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 14px;
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    overflow: hidden;
  }

  .compare-table th,
  .compare-table td {
    padding: 6px 16px;
    text-align: left;
  }

  .compare-table tbody tr + tr td {
    border-top: 1px solid var(--border);
  }

  .compare-table th {
    padding-top: 10px;
    font-size: 12px;
    font-weight: 700;
    color: var(--text-3);
  }

  .compare-table .num {
    width: 110px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .meta-bar {
    font-size: 12px;
    line-height: 20px;
    color: var(--text-3);
  }

  .export-first-row {
    display: flex;
  }

  .confirm-check {
    font-weight: 700;
  }

  .summary-text {
    font-size: 14px;
    line-height: 22px;
  }
</style>
