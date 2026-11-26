<script lang="ts">
  import { importPart, previewPartImport } from '../../lib/backup/import';
  import type {
    BackupData,
    PartImportResult,
    PartNameError,
    PartPreview,
  } from '../../lib/backup/types';
  import { readBackupFile } from '../../lib/backup/zip';
  import { db } from '../../lib/db';
  import { sendRequest } from '../../lib/messages';
  import {
    formatErrorDetail,
    parseErrorKey,
    partNameErrorKey,
    validatePartName,
  } from './backup';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();
  let dialogEl = $state<HTMLDialogElement | null>(null);

  type Phase =
    | 'reading'
    | 'parseError'
    | 'preview'
    | 'importing'
    | 'summary'
    | 'applyError';

  type PartSuccess = Extract<PartImportResult, { ok: true }>;

  let phase = $state<Phase>('reading');
  let backupData = $state.raw<BackupData | null>(null);
  let preview = $state.raw<PartPreview | null>(null);
  let summary = $state.raw<PartSuccess | null>(null);
  let renaming = $state(false);
  let newName = $state('');
  let serverNameError = $state<PartNameError | null>(null);
  let errorTitle = $state('');
  let errorDetail = $state<string | null>(null);

  const busy = $derived(phase === 'reading' || phase === 'importing');

  const activeNameError = $derived.by((): PartNameError | null => {
    if (serverNameError) return serverNameError;
    if (!renaming || !preview) return null;
    return validatePartName(newName, preview.takenNames);
  });

  const canImport = $derived.by(() => {
    if (phase !== 'preview' || !preview || !backupData) return false;
    if (preview.conflict && !renaming) return false;
    if (renaming && activeNameError !== null) return false;
    return true;
  });

  const createdFolder = $derived.by(() => {
    const s = summary;
    if (!s || s.kind !== 'folder') return null;
    const exact = app.folders.find(
      (f) => f.categoryId === null && f.name === s.name,
    );
    if (exact) return exact;
    const lower = s.name.trim().toLowerCase();
    return (
      app.folders.find(
        (f) => f.categoryId === null && f.name.trim().toLowerCase() === lower,
      ) ?? null
    );
  });

  $effect(() => {
    const state = app.partImportDialog;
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
    preview = null;
    summary = null;
    renaming = false;
    newName = '';
    serverNameError = null;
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

        if (res.data.file.scope.type === 'all') {
          errorTitle = app.tr('import.part.wrongScope');
          errorDetail = null;
          phase = 'parseError';
          return;
        }

        const partPreview = await previewPartImport(db, res.data);
        if (cancelled) return;

        backupData = res.data;
        preview = partPreview;
        newName = partPreview.suggestedName;
        phase = 'preview';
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

  function focusOnMount(node: HTMLInputElement): void {
    node.focus();
    node.select();
  }

  function close(): void {
    if (busy) return;
    app.closePartImport();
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

  function startRename(): void {
    if (!preview || busy) return;
    newName = preview.suggestedName;
    serverNameError = null;
    renaming = true;
  }

  function showImportedFolder(): void {
    const folder = createdFolder;
    app.closePartImport();
    if (folder) {
      app.setView({ kind: 'folder', id: folder.id });
    }
  }

  async function runImport(): Promise<void> {
    if (!canImport || !backupData || !preview) return;
    const data = backupData;
    const targetName = renaming ? newName.trim() : preview.name;

    phase = 'importing';
    serverNameError = null;

    try {
      const result = await importPart(db, data, targetName, {
        writeThumbs: app.settings.cacheThumbnails,
      });

      if (!result.ok) {
        if (!renaming) {
          newName = preview.suggestedName;
          renaming = true;
        }
        serverNameError = result.error;
        phase = 'preview';
        return;
      }

      void sendRequest({
        type: 'importApplied',
        keys: result.changedKeys,
      }).catch(() => {});

      summary = result;
      phase = 'summary';
      app.pushToast(app.tr('import.part.toastDone'));
    } catch (err) {
      errorTitle = app.tr('import.part.failed');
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
  {#if app.partImportDialog}
    <div class="dialog-box">
      <h2 class="dialog-title">
        {phase === 'summary'
          ? app.tr('import.part.summaryTitle')
          : app.tr('import.part.title')}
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
      {:else if (phase === 'preview' || phase === 'importing') && preview}
        <p class="part-heading">
          {#if preview.kind === 'category'}
            {app.tr('import.part.headingCategory', {
              name: preview.name,
              folders: preview.folders,
            })}
          {:else}
            {app.tr('import.part.headingFolder', { name: preview.name })}
          {/if}
        </p>

        <dl class="counts">
          <div class="count-row">
            <dt>{app.tr('import.part.itemsNew')}</dt>
            <dd>{preview.items.new}</dd>
          </div>
          <div class="count-row">
            <dt>{app.tr('import.part.itemsExisting')}</dt>
            <dd>{preview.items.existing}</dd>
          </div>
          <div class="count-row">
            <dt>{app.tr('import.part.thumbs')}</dt>
            <dd>{preview.thumbs}</dd>
          </div>
        </dl>

        {#if preview.items.existing > 0}
          <p class="dialog-hint">{app.tr('import.part.existingHint')}</p>
        {/if}

        {#if preview.invalid > 0}
          <p class="warn-line">
            {app.tr('import.skippedInvalid', { count: preview.invalid })}
          </p>
        {/if}

        {#if preview.conflict || renaming}
          <div class="conflict-box">
            {#if preview.conflict}
              <p class="conflict-msg">
                {preview.kind === 'category'
                  ? app.tr('import.part.conflictCategory', {
                      name: preview.name,
                    })
                  : app.tr('import.part.conflictFolder', {
                      name: preview.name,
                    })}
              </p>
            {/if}

            {#if !renaming}
              <div class="conflict-actions">
                <button
                  type="button"
                  class="btn btn-secondary"
                  disabled={phase === 'importing'}
                  onclick={close}
                >
                  {app.tr('import.part.giveUp')}
                </button>
                <button
                  type="button"
                  class="btn btn-primary"
                  disabled={phase === 'importing'}
                  onclick={startRename}
                >
                  {app.tr('import.part.rename')}
                </button>
              </div>
            {:else}
              <label class="rename-field">
                <span class="rename-label">{app.tr('import.part.newName')}</span>
                <input
                  use:focusOnMount
                  type="text"
                  class="rename-input"
                  class:invalid={activeNameError !== null}
                  disabled={phase === 'importing'}
                  bind:value={newName}
                  oninput={() => {
                    serverNameError = null;
                  }}
                  onkeydown={(ev) => {
                    if (ev.key === 'Enter' && canImport) {
                      ev.preventDefault();
                      void runImport();
                    }
                  }}
                />
                {#if activeNameError}
                  <span class="inline-error">
                    {app.tr(partNameErrorKey(activeNameError))}
                  </span>
                {/if}
              </label>
            {/if}
          </div>
        {/if}

        <div class="dialog-actions">
          <button
            type="button"
            class="btn btn-secondary"
            disabled={phase === 'importing'}
            onclick={close}
          >
            {app.tr('dialog.cancel')}
          </button>
          <button
            type="button"
            class="btn btn-primary"
            disabled={!canImport}
            onclick={() => void runImport()}
          >
            {phase === 'importing'
              ? app.tr('import.part.importing')
              : app.tr('import.part.action')}
          </button>
        </div>
      {:else if phase === 'summary' && summary}
        <p class="summary-text">
          {#if summary.kind === 'category'}
            {app.tr('import.part.summaryCategory', {
              name: summary.name,
              folders: summary.foldersAdded,
              added: summary.itemsAdded,
              existing: summary.itemsExisting,
            })}
          {:else}
            {app.tr('import.part.summaryFolder', {
              name: summary.name,
              added: summary.itemsAdded,
              existing: summary.itemsExisting,
            })}
          {/if}
        </p>
        <div class="dialog-actions">
          {#if summary.kind === 'folder' && createdFolder}
            <button type="button" class="btn btn-secondary" onclick={close}>
              {app.tr('dialog.close')}
            </button>
            <button
              type="button"
              class="btn btn-primary"
              onclick={showImportedFolder}
            >
              {app.tr('import.part.show')}
            </button>
          {:else}
            <button type="button" class="btn btn-primary" onclick={close}>
              {app.tr('dialog.close')}
            </button>
          {/if}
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
    max-width: 480px;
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

  .part-heading {
    margin: 0;
    font-size: 13.5px;
    font-weight: 500;
    line-height: 1.45;
  }

  .dialog-hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
    line-height: 1.45;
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

  .counts {
    margin: 0;
    padding: 10px 12px;
    border-radius: 8px;
    background: var(--bg);
    border: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 13px;
  }

  .count-row {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }

  .count-row dt {
    color: var(--text-muted);
  }

  .count-row dd {
    margin: 0;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .warn-line {
    margin: 0;
    font-size: 12.5px;
    color: var(--warning);
  }

  .conflict-box {
    padding: 12px;
    border-radius: 8px;
    border: 1px solid var(--warning);
    background: rgba(217, 119, 6, 0.08);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .conflict-msg {
    margin: 0;
    font-size: 13px;
    font-weight: 500;
    line-height: 1.45;
  }

  .conflict-actions {
    display: flex;
    gap: 8px;
  }

  .rename-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .rename-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
  }

  .rename-input {
    width: 100%;
    font: inherit;
    font-size: 13px;
    padding: 6px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
  }

  .rename-input.invalid {
    border-color: var(--danger);
  }

  .inline-error {
    font-size: 12px;
    color: var(--danger);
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
</style>
