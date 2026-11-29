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
  import { PIXIV_USER_ID_STORAGE_KEY } from '../../lib/bookmarkArchive';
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
    | 'password'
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
  let password = $state('');
  let passwordError = $state<string | null>(null);
  let unlocking = $state(false);
  let localPixivUserId = $state<string | null>(null);
  let activeRun = 0;

  const busy = $derived(
    phase === 'reading' || phase === 'replacing' || unlocking,
  );
  const canReplace = $derived(
    phase === 'warning' && acknowledged && backupData !== null,
  );
  const archiveCount = $derived(
    backupData?.file.pixivBookmarks?.records.length ?? 0,
  );
  const archiveThumbCount = $derived(backupData?.archiveThumbs.size ?? 0);
  const archiveOwnerMismatch = $derived.by(() => {
    const fileOwner = backupData?.file.pixivBookmarks?.ownerUserId;
    return Boolean(
      archiveCount > 0 &&
        fileOwner &&
        localPixivUserId &&
        fileOwner !== localPixivUserId,
    );
  });
  const archiveWroteRecords = $derived(
    Boolean(
      summary?.archive &&
        (summary.archive.added > 0 ||
          summary.archive.updated > 0 ||
          summary.archive.thumbsWritten > 0),
    ),
  );

  function focusOnMount(node: HTMLInputElement): void {
    node.focus();
  }

  async function loadFile(
    file: File,
    runId: number,
    pwd?: string,
  ): Promise<void> {
    if (pwd !== undefined) {
      unlocking = true;
      passwordError = null;
    }
    try {
      const res = await readBackupFile(
        file,
        pwd !== undefined ? { password: pwd } : undefined,
      );
      if (runId !== activeRun) return;
      if (!res.ok) {
        if (res.error === 'passwordRequired') {
          password = '';
          passwordError = null;
          unlocking = false;
          phase = 'password';
          return;
        }
        if (res.error === 'wrongPassword') {
          passwordError = app.tr('import.error.wrongPassword');
          unlocking = false;
          phase = 'password';
          return;
        }
        errorTitle = app.tr(parseErrorKey(res.error));
        errorDetail = res.message ?? null;
        unlocking = false;
        phase = 'parseError';
        return;
      }

      password = '';
      passwordError = null;
      unlocking = false;

      if (res.data.file.scope.type !== 'all') {
        errorTitle = app.tr('import.library.wrongScope');
        errorDetail = null;
        phase = 'parseError';
        return;
      }

      const [current, storedUserId] = await Promise.all([
        countLibrary(db),
        browser.storage.local
          .get(PIXIV_USER_ID_STORAGE_KEY)
          .then((stored) => {
            const rawId = stored[PIXIV_USER_ID_STORAGE_KEY];
            return typeof rawId === 'string' && rawId.length > 0 ? rawId : null;
          })
          .catch(() => null),
      ]);
      if (runId !== activeRun) return;

      backupData = res.data;
      currentCounts = current;
      fileCounts = countFile(res.data);
      localPixivUserId = storedUserId;
      phase = 'warning';
    } catch (err) {
      if (runId !== activeRun) return;
      unlocking = false;
      errorTitle = app.tr('import.error.invalidFile');
      errorDetail = formatErrorDetail(err);
      phase = 'parseError';
    }
  }

  $effect(() => {
    const state = app.libraryImportDialog;
    const el = dialogEl;
    if (!el) return;

    if (!state) {
      activeRun += 1;
      password = '';
      passwordError = null;
      unlocking = false;
      if (el.open) el.close();
      return;
    }

    if (!el.open) {
      el.showModal();
    }

    const runId = ++activeRun;
    phase = 'reading';
    backupData = null;
    currentCounts = null;
    fileCounts = null;
    summary = null;
    acknowledged = false;
    errorTitle = '';
    errorDetail = null;
    password = '';
    passwordError = null;
    unlocking = false;
    localPixivUserId = null;

    void loadFile(state.file, runId);

    return () => {
      activeRun += 1;
    };
  });

  function submitPassword(): void {
    const state = app.libraryImportDialog;
    if (!state || unlocking || password.length < 1) return;
    void loadFile(state.file, activeRun, password);
  }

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
      {:else if phase === 'password'}
        <p class="dialog-body">{app.tr('import.passwordPrompt')}</p>
        <label class="password-field">
          <span class="password-label">{app.tr('password.label')}</span>
          <input
            use:focusOnMount
            type="password"
            class="input"
            class:invalid={passwordError !== null}
            autocomplete="current-password"
            disabled={unlocking}
            bind:value={password}
            oninput={() => {
              passwordError = null;
            }}
            onkeydown={(ev) => {
              if (ev.key === 'Enter' && password.length >= 1 && !unlocking) {
                ev.preventDefault();
                submitPassword();
              }
            }}
          />
        </label>
        {#if passwordError}
          <p class="dialog-error">{passwordError}</p>
        {/if}
        <div class="dialog-actions">
          <button type="button" class="btn" disabled={unlocking} onclick={close}>
            {app.tr('dialog.cancel')}
          </button>
          <button
            type="button"
            class="btn btn-primary"
            disabled={unlocking || password.length < 1}
            onclick={submitPassword}
          >
            {app.tr('import.passwordOpen')}
          </button>
        </div>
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
              <td>{app.tr('import.library.rowThumbs')}</td>
              <td class="num">{currentCounts.thumbs}</td>
              <td class="num">{fileCounts.thumbs}</td>
            </tr>
          </tbody>
        </table>

        {#if archiveCount > 0}
          <div class="archive-preview">
            <p class="archive-preview-line">
              {app.tr('import.library.archivePreview', { count: archiveCount })}
            </p>
            {#if archiveThumbCount > 0}
              <p class="dialog-hint">
                {app.tr('import.library.archiveThumbs', {
                  count: archiveThumbCount,
                })}
              </p>
            {/if}
          </div>
        {/if}

        {#if archiveOwnerMismatch}
          <div class="banner banner-warning" role="alert">
            <Icon name="alert" size={20} class="banner-icon" />
            <span>{app.tr('import.library.archiveOwnerMismatch')}</span>
          </div>
        {/if}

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
          })}
        </p>
        {#if summary.archive && (summary.archive.added > 0 || summary.archive.updated > 0 || summary.archive.kept > 0)}
          <p class="summary-text">
            {app.tr('import.library.archiveSummary', {
              added: summary.archive.added,
              updated: summary.archive.updated,
              kept: summary.archive.kept,
            })}
          </p>
        {/if}
        {#if archiveWroteRecords && !app.settings.keepPixivBookmarks}
          <p class="dialog-hint">{app.tr('import.library.archiveOffHint')}</p>
        {/if}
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

  .archive-preview {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 12px;
    border-radius: var(--radius-md);
    background: var(--bg-surface);
  }

  .archive-preview-line {
    font-size: 13px;
    line-height: 20px;
    color: var(--text-1);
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

  .password-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .password-label {
    font-size: 13px;
    font-weight: 700;
    color: var(--text-2);
  }
</style>
