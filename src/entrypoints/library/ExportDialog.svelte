<script lang="ts">
  import {
    buildExport,
    collectThumbs,
    exportFileName,
  } from '../../lib/backup/export';
  import type { ExportFile, ThumbEntry } from '../../lib/backup/types';
  import { jsonBlob, packZip } from '../../lib/backup/zip';
  import { db } from '../../lib/db';
  import { downloadBlob, formatErrorDetail } from './backup';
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

  const canExport = $derived(
    !building &&
      !exporting &&
      exportFile !== null &&
      format !== null &&
      !(format === 'zip' && countingThumbs),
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

    let cancelled = false;

    void (async () => {
      try {
        const file = await buildExport(db, state.request);
        if (cancelled) return;
        exportFile = file;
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
    exporting = true;
    try {
      const ext = format;
      const blob =
        ext === 'json'
          ? jsonBlob(exportFile)
          : await packZip(exportFile, thumbs ?? new Map());
      const filename = exportFileName(new Date(), ext);
      downloadBlob(blob, filename);
      const count = exportFile.items.length;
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
    {@const req = app.exportDialog.request}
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
          {#if req.type === 'all'}
            <div class="count-row">
              <dt>{app.tr('export.count.follows')}</dt>
              <dd>{exportFile.follows.length}</dd>
            </div>
          {/if}
        </dl>

        <fieldset class="choice-group" disabled={exporting}>
          <legend class="choice-legend">{app.tr('export.formatPrompt')}</legend>
          <label class="radio-row">
            <input
              type="radio"
              name="export-format"
              value="json"
              checked={format === 'json'}
              onchange={() => (format = 'json')}
            />
            <span>{app.tr('export.formatJson')}</span>
          </label>
          <label class="radio-row">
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
      {/if}

      <div class="dialog-actions">
        <button
          type="button"
          class="btn btn-secondary"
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
  .dialog {
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    color: var(--text);
    max-width: 440px;
    width: calc(100vw - 32px);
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

  .dialog-scope {
    margin: 0;
    font-size: 13px;
    font-weight: 500;
    color: var(--text);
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

  .counts {
    margin: 0;
    padding: 10px 12px;
    border-radius: 8px;
    background: var(--bg);
    border: 1px solid var(--border);
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px 16px;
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

  .choice-group {
    margin: 0;
    padding: 0;
    border: none;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .choice-legend {
    padding: 0;
    margin-bottom: 4px;
    font-size: 13px;
    font-weight: 600;
  }

  .radio-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    cursor: pointer;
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
