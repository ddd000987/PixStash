<script lang="ts">
  import { decryptBytes, toBufferSource } from '../../lib/backup/crypto';
  import { readBackupFile } from '../../lib/backup/zip';
  import { fetchPublicFile, parseDriveLink } from '../../lib/cloud/drive';
  import { ensureDriveReadPermission } from '../../lib/cloud/permission';
  import { formatErrorDetail, parseErrorKey } from './backup';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();
  let dialogEl = $state<HTMLDialogElement | null>(null);

  type Phase = 'input' | 'loading' | 'password';

  let phase = $state<Phase>('input');
  let value = $state('');
  let errorMessage = $state<string | null>(null);
  let errorDetail = $state<string | null>(null);
  let downloadedFile = $state.raw<File | null>(null);
  let password = $state('');
  let passwordError = $state<string | null>(null);
  let unlocking = $state(false);
  let abortController: AbortController | null = null;

  const parsedRef = $derived(parseDriveLink(value));
  const busy = $derived(phase === 'loading' || unlocking);

  $effect(() => {
    const state = app.linkImportDialog;
    const el = dialogEl;
    if (!el) return;

    if (!state) {
      abortController?.abort();
      abortController = null;
      downloadedFile = null;
      password = '';
      passwordError = null;
      unlocking = false;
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
    downloadedFile = null;
    password = '';
    passwordError = null;
    unlocking = false;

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

    const controller = new AbortController();
    abortController = controller;
    phase = 'loading';

    let granted = false;
    try {
      granted = await ensureDriveReadPermission();
    } catch (err) {
      if (abortController === controller) abortController = null;
      if (controller.signal.aborted || !app.linkImportDialog) return;
      errorMessage = app.tr('import.link.permissionDenied');
      errorDetail = formatErrorDetail(err);
      phase = 'input';
      return;
    }

    if (controller.signal.aborted || !app.linkImportDialog) {
      if (abortController === controller) abortController = null;
      return;
    }

    if (!granted) {
      if (abortController === controller) abortController = null;
      errorMessage = app.tr('import.link.permissionDenied');
      phase = 'input';
      return;
    }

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
        if (parsed.error === 'passwordRequired') {
          downloadedFile = file;
          password = '';
          passwordError = null;
          phase = 'password';
          return;
        }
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

  async function unlockDownloaded(): Promise<void> {
    const file = downloadedFile;
    if (!file || unlocking || password.length < 1) return;
    unlocking = true;
    passwordError = null;
    errorDetail = null;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const dec = await decryptBytes(bytes, { password });
      if (!dec.ok) {
        if (dec.error === 'wrongPassword') {
          passwordError = app.tr('import.error.wrongPassword');
          unlocking = false;
          return;
        }
        errorMessage = app.tr(parseErrorKey(dec.error));
        errorDetail = null;
        downloadedFile = null;
        password = '';
        unlocking = false;
        phase = 'input';
        return;
      }

      const plainFile = new File([toBufferSource(dec.plaintext)], file.name);
      const parsed = await readBackupFile(plainFile);
      password = '';
      unlocking = false;

      if (!parsed.ok) {
        errorMessage = app.tr(parseErrorKey(parsed.error));
        errorDetail = parsed.message ?? null;
        downloadedFile = null;
        phase = 'input';
        return;
      }

      downloadedFile = null;
      app.closeLinkImport();
      if (parsed.data.file.scope.type === 'all') {
        app.openLibraryImport(plainFile);
      } else {
        app.openPartImport(plainFile);
      }
    } catch (err) {
      unlocking = false;
      passwordError = app.tr('import.error.invalidFile');
      errorDetail = formatErrorDetail(err);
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
      {:else if phase === 'password'}
        <p class="dialog-body">{app.tr('import.passwordPrompt')}</p>
        <label class="link-field">
          <span class="link-label">{app.tr('password.label')}</span>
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
              errorDetail = null;
            }}
            onkeydown={(ev) => {
              if (ev.key === 'Enter' && password.length >= 1 && !unlocking) {
                ev.preventDefault();
                void unlockDownloaded();
              }
            }}
          />
        </label>
        {#if passwordError}
          <div class="error-block">
            <p class="dialog-error">{passwordError}</p>
            {#if errorDetail}
              <p class="dialog-detail">{errorDetail}</p>
            {/if}
          </div>
        {/if}
        <div class="dialog-actions">
          <button type="button" class="btn" disabled={unlocking} onclick={close}>
            {app.tr('dialog.cancel')}
          </button>
          <button
            type="button"
            class="btn btn-primary"
            disabled={unlocking || password.length < 1}
            onclick={() => void unlockDownloaded()}
          >
            {app.tr('import.passwordOpen')}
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
