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
  import { UNSORTED_FOLDER_ID } from '../../lib/types';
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
    | 'password'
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
  let password = $state('');
  let passwordError = $state<string | null>(null);
  let unlocking = $state(false);
  let activeRun = 0;

  const busy = $derived(
    phase === 'reading' || phase === 'importing' || unlocking,
  );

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
      (f) =>
        f.id !== UNSORTED_FOLDER_ID &&
        f.categoryId === null &&
        f.name === s.name,
    );
    if (exact) return exact;
    const lower = s.name.trim().toLowerCase();
    return (
      app.folders.find(
        (f) =>
          f.id !== UNSORTED_FOLDER_ID &&
          f.categoryId === null &&
          f.name.trim().toLowerCase() === lower,
      ) ?? null
    );
  });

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

      if (res.data.file.scope.type === 'all') {
        errorTitle = app.tr('import.part.wrongScope');
        errorDetail = null;
        phase = 'parseError';
        return;
      }

      const partPreview = await previewPartImport(db, res.data);
      if (runId !== activeRun) return;

      backupData = res.data;
      preview = partPreview;
      newName = partPreview.suggestedName;
      phase = 'preview';
    } catch (err) {
      if (runId !== activeRun) return;
      unlocking = false;
      errorTitle = app.tr('import.error.invalidFile');
      errorDetail = formatErrorDetail(err);
      phase = 'parseError';
    }
  }

  $effect(() => {
    const state = app.partImportDialog;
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
    preview = null;
    summary = null;
    renaming = false;
    newName = '';
    serverNameError = null;
    errorTitle = '';
    errorDetail = null;
    password = '';
    passwordError = null;
    unlocking = false;

    void loadFile(state.file, runId);

    return () => {
      activeRun += 1;
    };
  });

  function submitPassword(): void {
    const state = app.partImportDialog;
    if (!state || unlocking || password.length < 1) return;
    void loadFile(state.file, activeRun, password);
  }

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
  style="--dialog-width: 480px"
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
                  class="btn"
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
                  class="input rename-input"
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
            class="btn"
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
            <button type="button" class="btn" onclick={close}>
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
  .part-heading {
    font-size: 14px;
    font-weight: 700;
    line-height: 22px;
  }

  .counts {
    grid-template-columns: minmax(0, 1fr);
  }

  .conflict-box {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
    border-radius: var(--radius-md);
    background: var(--color-warning-tint);
  }

  .conflict-msg {
    font-size: 14px;
    font-weight: 700;
    line-height: 22px;
  }

  .conflict-actions {
    display: flex;
    gap: 8px;
  }

  .conflict-actions .btn {
    background: var(--bg-raised);
  }

  .conflict-actions .btn-primary {
    background: var(--color-brand);
  }

  .rename-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .rename-label {
    font-size: 12px;
    font-weight: 700;
    color: var(--text-2);
  }

  .rename-input {
    background: var(--bg-raised);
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
