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
        <div class="danger-panel" role="alert">
          <svg
            class="warn-icon"
            viewBox="0 0 24 24"
            width="22"
            height="22"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path
              d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"
            />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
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
            class="btn btn-secondary"
            disabled={phase === 'replacing'}
            onclick={exportCurrentFirst}
          >
            {app.tr('import.library.exportFirst')}
          </button>
        </div>

        <label class="confirm-check">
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
            class="btn btn-secondary"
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
  .dialog {
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    color: var(--text);
    max-width: 520px;
    width: calc(100vw - 32px);
    max-height: calc(100vh - 32px);
    overflow-y: auto;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.25);
  }

  .dialog::backdrop {
    background: rgba(0, 0, 0, 0.45);
  }

  .dialog-box {
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .dialog-title {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }

  .dialog-body {
    margin: 0;
    font-size: 13px;
    color: var(--text-muted);
    line-height: 1.5;
  }

  .dialog-error {
    margin: 0;
    font-size: 13px;
    color: var(--danger);
    line-height: 1.5;
  }

  .dialog-detail {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
    word-break: break-word;
  }

  .danger-panel {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 12px 14px;
    border-radius: 8px;
    border: 1px solid var(--danger);
    background: rgba(220, 38, 38, 0.09);
  }

  .warn-icon {
    flex-shrink: 0;
    color: var(--danger);
    margin-top: 1px;
  }

  .danger-text {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .danger-heading {
    font-size: 13.5px;
    font-weight: 700;
    color: var(--danger);
  }

  .danger-body {
    margin: 0;
    font-size: 12.5px;
    line-height: 1.5;
    color: var(--text);
  }

  .compare-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.5px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    overflow: hidden;
  }

  .compare-table th,
  .compare-table td {
    padding: 6px 10px;
    text-align: left;
    border-bottom: 1px solid var(--border);
  }

  .compare-table tbody tr:last-child td {
    border-bottom: none;
  }

  .compare-table th {
    font-weight: 600;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .compare-table .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
    width: 120px;
  }

  .meta-bar {
    font-size: 12px;
    color: var(--text-muted);
  }

  .warn-line {
    margin: 0;
    font-size: 12.5px;
    color: var(--warning);
  }

  .export-first-row {
    display: flex;
  }

  .confirm-check {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    user-select: none;
  }

  .summary-text {
    margin: 0;
    font-size: 13px;
    line-height: 1.5;
  }

  .dialog-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 6px;
  }

  .btn {
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    padding: 6px 14px;
    border-radius: 6px;
    border: 1px solid transparent;
    cursor: pointer;
  }

  .btn:disabled {
    opacity: 0.55;
    cursor: default;
  }

  .btn-secondary {
    background: var(--bg);
    color: var(--text);
    border-color: var(--border);
  }

  .btn-primary {
    background: var(--accent);
    color: #ffffff;
  }

  .btn-danger {
    background: var(--danger);
    color: #ffffff;
  }
</style>
