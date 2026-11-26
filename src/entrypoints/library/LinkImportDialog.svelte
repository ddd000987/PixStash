<script lang="ts">
  import { readBackupFile } from '../../lib/backup/zip';
  import { fetchPublicFile, parseDriveLink } from '../../lib/cloud/drive';
  import { ensureDriveReadPermission } from '../../lib/cloud/permission';
  import { formatErrorDetail, parseErrorKey } from './backup';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();
  let dialogEl = $state<HTMLDialogElement | null>(null);

  type Phase = 'input' | 'loading';

  let phase = $state<Phase>('input');
  let value = $state('');
  let errorMessage = $state<string | null>(null);
  let errorDetail = $state<string | null>(null);
  let abortController: AbortController | null = null;

  const parsedRef = $derived(parseDriveLink(value));
  const busy = $derived(phase === 'loading');

  $effect(() => {
    const state = app.linkImportDialog;
    const el = dialogEl;
    if (!el) return;

    if (!state) {
      abortController?.abort();
      abortController = null;
      if (el.open) el.close();
      return;
    }

    if (!el.open) {
      el.showModal();
    }

    phase = 'input';
    value = '';
    errorMessage = null;
    errorDetail = null;

    return () => {
      abortController?.abort();
      abortController = null;
    };
  });

  function focusOnMount(node: HTMLInputElement): void {
    node.focus();
  }

  function close(): void {
    if (busy) return;
    app.closeLinkImport();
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

  function cancelLoading(): void {
    abortController?.abort();
    abortController = null;
    phase = 'input';
  }

  async function submit(): Promise<void> {
    if (busy) return;
    const ref = parsedRef;
    if (!ref) return;

    errorMessage = null;
    errorDetail = null;

    let granted = false;
    try {
      granted = await ensureDriveReadPermission();
    } catch (err) {
      errorMessage = app.tr('import.link.permissionDenied');
      errorDetail = formatErrorDetail(err);
      return;
    }

    if (!granted) {
      errorMessage = app.tr('import.link.permissionDenied');
      return;
    }

    const controller = new AbortController();
    abortController = controller;
    phase = 'loading';

    try {
      const res = await fetchPublicFile(ref, {
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      if (!res.ok) {
        errorMessage = app.tr(`import.link.error.${res.error}`);
        errorDetail = res.message ?? null;
        phase = 'input';
        return;
      }

      const file = new File([res.blob], res.name, {
        type: res.blob.type,
      });

      const parsed = await readBackupFile(file);
      if (controller.signal.aborted) return;

      if (!parsed.ok) {
        errorMessage = app.tr(parseErrorKey(parsed.error));
        errorDetail = parsed.message ?? null;
        phase = 'input';
        return;
      }

      abortController = null;
      app.closeLinkImport();
      if (parsed.data.file.scope.type === 'all') {
        app.openLibraryImport(file);
      } else {
        app.openPartImport(file);
      }
    } catch (err) {
      if (controller.signal.aborted) {
        phase = 'input';
        return;
      }
      errorMessage = app.tr('import.link.error.network');
      errorDetail = formatErrorDetail(err);
      phase = 'input';
    } finally {
      if (abortController === controller) {
        abortController = null;
      }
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
  {#if app.linkImportDialog}
    <div class="dialog-box">
      <h2 class="dialog-title">{app.tr('import.link.title')}</h2>

      {#if phase === 'loading'}
        <p class="dialog-body">{app.tr('import.link.loading')}</p>
        <div class="dialog-actions">
          <button type="button" class="btn" onclick={cancelLoading}>
            {app.tr('dialog.cancel')}
          </button>
        </div>
      {:else}
        <label class="link-field">
          <span class="link-label">{app.tr('import.link.label')}</span>
          <input
            use:focusOnMount
            type="text"
            class="input"
            bind:value
            oninput={() => {
              errorMessage = null;
              errorDetail = null;
            }}
            onkeydown={(ev) => {
              if (ev.key === 'Enter' && parsedRef) {
                ev.preventDefault();
                void submit();
              }
            }}
          />
          <span class="dialog-hint">{app.tr('import.link.hint')}</span>
        </label>

        {#if errorMessage}
          <div class="error-block">
            <p class="dialog-error">{errorMessage}</p>
            {#if errorDetail}
              <p class="dialog-detail">{errorDetail}</p>
            {/if}
          </div>
        {/if}

        <div class="dialog-actions">
          <button type="button" class="btn" onclick={close}>
            {app.tr('dialog.cancel')}
          </button>
          <button
            type="button"
            class="btn btn-primary"
            disabled={!parsedRef}
            onclick={() => void submit()}
          >
            {app.tr('import.link.action')}
          </button>
        </div>
      {/if}
    </div>
  {/if}
</dialog>

<style>
  .link-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .link-label {
    font-size: 13px;
    font-weight: 700;
    color: var(--text-2);
  }

  .error-block {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
</style>
