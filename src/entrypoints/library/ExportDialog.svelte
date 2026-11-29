<script lang="ts">
  import { encryptBytes, toBufferSource } from '../../lib/backup/crypto';
  import {
    buildExport,
    collectArchiveThumbs,
    collectThumbs,
    exportFileName,
  } from '../../lib/backup/export';
  import type { ExportFile, ThumbEntry } from '../../lib/backup/types';
  import { jsonBlob, packZip } from '../../lib/backup/zip';
  import { PIXIV_USER_ID_STORAGE_KEY } from '../../lib/bookmarkArchive';
  import { db } from '../../lib/db';
  import { downloadBlob, formatErrorDetail } from './backup';
  import Icon from './Icon.svelte';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();
  let dialogEl = $state<HTMLDialogElement | null>(null);

  let exportFile = $state.raw<ExportFile | null>(null);
  let thumbs = $state.raw<Map<string, ThumbEntry> | null>(null);
  let building = $state(false);
  let countingThumbs = $state(false);
  let buildError = $state<string | null>(null);
  let format = $state<'json' | 'zip' | null>(null);
  let exporting = $state(false);
  let protectWithPassword = $state(false);
  let password = $state('');
  let confirmPassword = $state('');
  let includePixivBookmarks = $state(false);
  let archiveCount = $state(0);
  let archiveThumbCount = $state(0);
  let archiveHasPrivate = $state(false);
  let pixivOwnerUserId = $state<string | null>(null);

  const passwordMismatch = $derived(
    protectWithPassword &&
      confirmPassword.length > 0 &&
      password !== confirmPassword,
  );

  const passwordValid = $derived(
    !protectWithPassword ||
      (password.length >= 1 && password === confirmPassword),
  );

  const canExport = $derived(
    !building &&
      !exporting &&
      exportFile !== null &&
      format !== null &&
      !(format === 'zip' && countingThumbs) &&
      passwordValid,
  );

  $effect(() => {
    const state = app.exportDialog;
    const el = dialogEl;
    if (!el) return;

    if (!state) {
      if (el.open) el.close();
      return;
    }

    if (!el.open) {
      el.showModal();
    }

    exportFile = null;
    thumbs = null;
    building = true;
    countingThumbs = false;
    buildError = null;
    format = null;
    exporting = false;
    protectWithPassword = false;
    password = '';
    confirmPassword = '';
    includePixivBookmarks = false;
    archiveCount = 0;
    archiveThumbCount = 0;
    archiveHasPrivate = false;
    pixivOwnerUserId = null;

    let cancelled = false;

    void (async () => {
      try {
        const [file, archiveMeta] = await Promise.all([
          buildExport(db, state.request),
          state.request.type === 'all'
            ? Promise.all([
                db.pixivBookmarks.count(),
                db.pixivBookmarkThumbs.count(),
                db.pixivBookmarks.filter((b) => b.private).count(),
                browser.storage.local
                  .get(PIXIV_USER_ID_STORAGE_KEY)
                  .then((stored) => {
                    const rawId = stored[PIXIV_USER_ID_STORAGE_KEY];
                    return typeof rawId === 'string' && rawId.length > 0
                      ? rawId
                      : null;
                  })
                  .catch(() => null),
              ])
            : Promise.resolve(null),
        ]);
        if (cancelled) return;
        exportFile = file;
        if (archiveMeta) {
          archiveCount = archiveMeta[0];
          archiveThumbCount = archiveMeta[1];
          archiveHasPrivate = archiveMeta[2] > 0;
          pixivOwnerUserId = archiveMeta[3];
        }
        building = false;
        countingThumbs = true;

        try {
          const map = await collectThumbs(db, file);
          if (cancelled) return;
          thumbs = map;
        } catch (err) {
          if (cancelled) return;
          thumbs = new Map();
          app.pushToast(
            app.tr('error.genericDetail', { message: formatErrorDetail(err) }),
            'error',
          );
        } finally {
          if (!cancelled) countingThumbs = false;
        }
      } catch (err) {
        if (cancelled) return;
        building = false;
        buildError = app.tr('error.genericDetail', {
          message: formatErrorDetail(err),
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  });

  function close(): void {
    if (exporting) return;
    password = '';
    confirmPassword = '';
    app.closeExport();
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

  async function runExport(): Promise<void> {
    if (!canExport || !exportFile || !format) return;
    const state = app.exportDialog;
    if (!state) return;
    exporting = true;
    try {
      const ext = format;
      const withArchive =
        state.request.type === 'all' && includePixivBookmarks && archiveCount > 0;
      const fileToExport = withArchive
        ? await buildExport(db, state.request, new Date(), {
            includePixivBookmarks: true,
            pixivOwnerUserId,
          })
        : exportFile;
      const archiveThumbs =
        withArchive && ext === 'zip'
          ? await collectArchiveThumbs(db, fileToExport)
          : undefined;
      const plainBlob =
        ext === 'json'
          ? jsonBlob(fileToExport)
          : await packZip(fileToExport, thumbs ?? new Map(), archiveThumbs);
      let outBlob: Blob;
      let filename: string;
      if (protectWithPassword) {
        const plainBytes = new Uint8Array(await plainBlob.arrayBuffer());
        const encrypted = await encryptBytes(plainBytes, { password });
        outBlob = new Blob([toBufferSource(encrypted)], {
          type: 'application/octet-stream',
        });
        filename = exportFileName(new Date(), 'pixstash');
      } else {
        outBlob = plainBlob;
        filename = exportFileName(new Date(), ext);
      }
      downloadBlob(outBlob, filename);
      const count = fileToExport.items.length;
      password = '';
      confirmPassword = '';
      exporting = false;
      app.closeExport();
      app.pushToast(app.tr('export.toastDone', { count }));
    } catch (err) {
      exporting = false;
      app.pushToast(
        app.tr('error.genericDetail', { message: formatErrorDetail(err) }),
        'error',
      );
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
  {#if app.exportDialog}
    <div class="dialog-box">
      <h2 class="dialog-title">{app.tr('export.title')}</h2>
      <p class="dialog-scope">{app.exportDialog.label}</p>

      {#if building}
        <p class="dialog-body">{app.tr('export.building')}</p>
      {:else if buildError}
        <p class="dialog-error">{buildError}</p>
      {:else if exportFile}
        <dl class="counts">
          <div class="count-row">
            <dt>{app.tr('export.count.items')}</dt>
            <dd>{exportFile.items.length}</dd>
          </div>
          <div class="count-row">
            <dt>{app.tr('export.count.folders')}</dt>
            <dd>{exportFile.folders.length}</dd>
          </div>
          <div class="count-row">
            <dt>{app.tr('export.count.categories')}</dt>
            <dd>{exportFile.categories.length}</dd>
          </div>
        </dl>

        <fieldset class="choice-group" disabled={exporting}>
          <legend class="choice-legend">{app.tr('export.formatPrompt')}</legend>
          <label class="check-row">
            <input
              type="radio"
              name="export-format"
              value="json"
              checked={format === 'json'}
              onchange={() => (format = 'json')}
            />
            <span>{app.tr('export.formatJson')}</span>
          </label>
          <label class="check-row">
            <input
              type="radio"
              name="export-format"
              value="zip"
              checked={format === 'zip'}
              onchange={() => (format = 'zip')}
            />
            <span>
              {#if countingThumbs}
                {app.tr('export.formatZipCounting')}
              {:else}
                {app.tr('export.formatZip', { count: thumbs?.size ?? 0 })}
              {/if}
            </span>
          </label>
        </fieldset>

        {#if app.exportDialog.request.type === 'all' && archiveCount > 0}
          <div class="archive-section">
            <label class="check-row">
              <input
                type="checkbox"
                bind:checked={includePixivBookmarks}
                disabled={exporting}
              />
              <span>{app.tr('export.includeArchive', { count: archiveCount })}</span>
            </label>
            {#if includePixivBookmarks && format === 'zip'}
              <p class="dialog-hint">
                {app.tr('export.archiveZipHint', { count: archiveThumbCount })}
              </p>
            {/if}
          </div>
        {/if}

        <div class="password-section">
          <label class="switch-row">
            <span>{app.tr('password.protect')}</span>
            <input
              type="checkbox"
              class="switch"
              bind:checked={protectWithPassword}
              disabled={exporting}
            />
          </label>

          {#if includePixivBookmarks && archiveHasPrivate}
            <p class="dialog-hint">
              {app.tr('export.archivePrivatePasswordHint')}
            </p>
          {/if}

          {#if protectWithPassword}
            <div class="password-fields">
              <label class="field">
                <span class="field-label">{app.tr('password.label')}</span>
                <input
                  type="password"
                  class="input"
                  autocomplete="new-password"
                  disabled={exporting}
                  bind:value={password}
                />
              </label>
              <label class="field">
                <span class="field-label">{app.tr('password.confirm')}</span>
                <input
                  type="password"
                  class="input"
                  class:invalid={passwordMismatch}
                  autocomplete="new-password"
                  disabled={exporting}
                  bind:value={confirmPassword}
                />
                {#if passwordMismatch}
                  <span class="inline-error">{app.tr('password.mismatch')}</span>
                {/if}
              </label>
              <div class="banner banner-warning" role="alert">
                <Icon name="alert" size={20} class="banner-icon" />
                <span>{app.tr('password.warning')}</span>
              </div>
            </div>
          {/if}
        </div>
      {/if}

      <div class="dialog-actions">
        <button
          type="button"
          class="btn"
          disabled={exporting}
          onclick={close}
        >
          {app.tr('dialog.cancel')}
        </button>
        {#if !buildError}
          <button
            type="button"
            class="btn btn-primary"
            disabled={!canExport}
            onclick={() => void runExport()}
          >
            {exporting ? app.tr('export.exporting') : app.tr('export.action')}
          </button>
        {/if}
      </div>
    </div>
  {/if}
</dialog>

<style>
  .dialog-scope {
    font-size: 14px;
    font-weight: 700;
    color: var(--text-1);
  }

  .choice-group {
    margin: 0;
    padding: 0;
    border: none;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .choice-legend {
    padding: 0;
    margin-bottom: 4px;
    font-size: 14px;
    font-weight: 700;
  }

  .archive-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }

  .password-section {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }

  .switch-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 14px;
    cursor: pointer;
  }

  .password-fields {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .field-label {
    font-size: 13px;
    font-weight: 700;
    color: var(--text-2);
  }
</style>
