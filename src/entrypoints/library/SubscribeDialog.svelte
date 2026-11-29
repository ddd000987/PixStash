<script lang="ts">
  import { parseDriveLink } from '../../lib/cloud/drive';
  import { ensureDriveReadPermission } from '../../lib/cloud/permission';
  import { db } from '../../lib/db';
  import { sendRequest } from '../../lib/messages';
  import { formatErrorDetail } from './backup';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();
  let dialogEl = $state<HTMLDialogElement | null>(null);

  type Phase = 'input' | 'loading';

  let phase = $state<Phase>('input');
  let value = $state('');
  let needsPassword = $state(false);
  let password = $state('');
  let errorMessage = $state<string | null>(null);
  let errorDetail = $state<string | null>(null);

  const DRIVE_ERROR_CODES = new Set([
    'invalidLink',
    'notFound',
    'unavailable',
    'forbidden',
    'rateLimited',
    'tooLarge',
    'network',
  ]);

  const PARSE_ERROR_CODES = new Set([
    'invalidFile',
    'newerVersion',
    'missingJson',
    'wrongPassword',
  ]);

  const parsedRef = $derived(parseDriveLink(value));
  const busy = $derived(phase === 'loading');
  const canSubmit = $derived(
    Boolean(parsedRef) && (!needsPassword || password.length >= 1),
  );

  $effect(() => {
    const state = app.subscribeDialog;
    const el = dialogEl;
    if (!el) return;

    if (!state) {
      needsPassword = false;
      password = '';
      if (el.open) el.close();
      return;
    }

    if (!el.open) {
      el.showModal();
    }

    phase = 'input';
    value = '';
    needsPassword = false;
    password = '';
    errorMessage = null;
    errorDetail = null;
  });

  function focusOnMount(node: HTMLInputElement): void {
    node.focus();
  }

  function close(): void {
    if (busy) return;
    password = '';
    app.closeSubscribe();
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

  function mapError(code: string | undefined): string {
    if (code === 'notPart') return app.tr('subscribe.error.notPart');
    if (code === 'alreadySubscribed') {
      return app.tr('subscribe.error.alreadySubscribed');
    }
    if (code && DRIVE_ERROR_CODES.has(code)) {
      return app.tr(`import.link.error.${code}`);
    }
    if (code && PARSE_ERROR_CODES.has(code)) {
      return app.tr(`import.error.${code}`);
    }
    return app.tr('import.link.error.network');
  }

  async function submit(): Promise<void> {
    if (busy) return;
    if (!canSubmit) return;
    const dialogState = app.subscribeDialog;
    if (!dialogState) return;
    const link = value.trim();

    errorMessage = null;
    errorDetail = null;
    phase = 'loading';

    // Must be called synchronously inside the click gesture, before any await.
    let granted = false;
    try {
      granted = await ensureDriveReadPermission();
    } catch (err) {
      if (app.subscribeDialog !== dialogState) return;
      errorMessage = app.tr('import.link.permissionDenied');
      errorDetail = formatErrorDetail(err);
      phase = 'input';
      return;
    }

    if (app.subscribeDialog !== dialogState) return;

    if (!granted) {
      errorMessage = app.tr('import.link.permissionDenied');
      phase = 'input';
      return;
    }

    try {
      const res = await sendRequest({
        type: 'subscribe',
        link,
        ...(needsPassword ? { password } : {}),
      });
      if (!res || !res.ok) {
        if (res?.error === 'passwordRequired') {
          needsPassword = true;
          password = '';
          errorMessage = null;
          errorDetail = null;
          phase = 'input';
          return;
        }
        if (res?.error === 'wrongPassword') {
          needsPassword = true;
          errorMessage = app.tr('import.error.wrongPassword');
          errorDetail = null;
          phase = 'input';
          return;
        }
        errorMessage = mapError(res?.error);
        errorDetail = res?.message ?? null;
        phase = 'input';
        return;
      }

      password = '';
      app.closeSubscribe();
      app.pushToast(app.tr('subscribe.toastDone', { name: res.name }));

      const sub = await db.subscriptions.get(res.id);
      const firstFolder = sub?.data?.folders
        .slice()
        .sort((a, b) => a.order - b.order)[0];
      if (firstFolder) {
        app.setView({
          kind: 'subscription',
          id: res.id,
          folderId: firstFolder.id,
        });
      }
    } catch (err) {
      errorMessage = app.tr('import.link.error.network');
      errorDetail = formatErrorDetail(err);
      phase = 'input';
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
  {#if app.subscribeDialog}
    <div class="dialog-box">
      <h2 class="dialog-title">{app.tr('subscribe.title')}</h2>

      {#if phase === 'loading'}
        <p class="dialog-body">{app.tr('import.link.loading')}</p>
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
              if (needsPassword) {
                needsPassword = false;
                password = '';
              }
            }}
            onkeydown={(ev) => {
              if (ev.key === 'Enter' && canSubmit) {
                ev.preventDefault();
                void submit();
              }
            }}
          />
          <span class="dialog-hint">{app.tr('subscribe.hint')}</span>
        </label>

        {#if needsPassword}
          <p class="dialog-body">{app.tr('subscribe.passwordPrompt')}</p>
          <label class="link-field">
            <span class="link-label">{app.tr('password.label')}</span>
            <input
              use:focusOnMount
              type="password"
              class="input"
              class:invalid={errorMessage !== null}
              autocomplete="current-password"
              bind:value={password}
              oninput={() => {
                errorMessage = null;
                errorDetail = null;
              }}
              onkeydown={(ev) => {
                if (ev.key === 'Enter' && canSubmit) {
                  ev.preventDefault();
                  void submit();
                }
              }}
            />
          </label>
        {/if}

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
            disabled={!canSubmit}
            onclick={() => void submit()}
          >
            {app.tr('subscribe.action')}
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
