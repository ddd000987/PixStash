<script lang="ts">
  import { sendRequest } from '../../lib/messages';
  import { formatErrorDetail } from './backup';
  import Icon from './Icon.svelte';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();
  let dialogEl = $state<HTMLDialogElement | null>(null);

  type Phase = 'confirm' | 'publishing' | 'done';

  let phase = $state<Phase>('confirm');
  let includeNotes = $state(false);
  let publishedLink = $state('');
  let errorMessage = $state<string | null>(null);
  let errorDetail = $state<string | null>(null);

  const PUBLISH_ERROR_CODES = new Set([
    'authRequired',
    'notConfigured',
    'network',
    'rateLimited',
    'forbidden',
    'alreadyPublished',
    'notFound',
  ]);

  const busy = $derived(phase === 'publishing');

  $effect(() => {
    const state = app.publishDialog;
    const el = dialogEl;
    if (!el) return;

    if (!state) {
      if (el.open) el.close();
      return;
    }

    if (!el.open) {
      el.showModal();
    }

    phase = 'confirm';
    includeNotes = false;
    publishedLink = '';
    errorMessage = null;
    errorDetail = null;
  });

  function close(): void {
    if (busy) return;
    app.closePublish();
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
    if (code && PUBLISH_ERROR_CODES.has(code)) {
      return app.tr(`publish.error.${code}`);
    }
    return app.tr('publish.error.network');
  }

  async function submit(): Promise<void> {
    const state = app.publishDialog;
    if (!state || busy) return;

    errorMessage = null;
    errorDetail = null;
    phase = 'publishing';

    try {
      const res = await sendRequest({
        type: 'cloudPublish',
        kind: state.kind,
        sourceId: state.sourceId,
        includeNotes,
      });

      if (!res || !res.ok) {
        errorMessage = mapError(res?.error);
        errorDetail = res?.message ?? null;
        phase = 'confirm';
        return;
      }

      publishedLink = res.link;
      phase = 'done';
    } catch (err) {
      errorMessage = app.tr('publish.error.network');
      errorDetail = formatErrorDetail(err);
      phase = 'confirm';
    }
  }

  async function copyLink(): Promise<void> {
    if (!publishedLink) return;
    try {
      await navigator.clipboard.writeText(publishedLink);
      app.pushToast(app.tr('publish.linkCopied'));
    } catch {
      app.pushToast(app.tr('error.generic'), 'error');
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
  {#if app.publishDialog}
    {@const state = app.publishDialog}
    <div class="dialog-box">
      <h2 class="dialog-title">
        {app.tr('publish.title', { name: state.name })}
      </h2>

      {#if phase === 'done'}
        <p class="dialog-body">{app.tr('publish.doneBody')}</p>

        <div class="link-row">
          <input
            type="text"
            class="input link-input"
            readonly
            value={publishedLink}
            onclick={(ev) => (ev.currentTarget as HTMLInputElement).select()}
          />
          <button type="button" class="btn btn-sm" onclick={() => void copyLink()}>
            {app.tr('publish.copy')}
          </button>
        </div>

        <div class="dialog-actions">
          <button type="button" class="btn btn-primary" onclick={close}>
            {app.tr('dialog.close')}
          </button>
        </div>
      {:else}
        <div class="banner banner-warning" role="alert">
          <Icon name="alert" size={20} class="banner-icon" />
          <span>{app.tr('publish.warning')}</span>
        </div>

        <label class="check-row">
          <input
            type="checkbox"
            bind:checked={includeNotes}
            disabled={busy}
          />
          <span>{app.tr('publish.includeNotes')}</span>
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
          <button type="button" class="btn" disabled={busy} onclick={close}>
            {app.tr('dialog.cancel')}
          </button>
          <button
            type="button"
            class="btn btn-primary"
            disabled={busy}
            onclick={() => void submit()}
          >
            {#if busy}
              <span class="spinner" aria-hidden="true"></span>
              {app.tr('publish.publishing')}
            {:else}
              {app.tr('publish.action')}
            {/if}
          </button>
        </div>
      {/if}
    </div>
  {/if}
</dialog>

<style>
  .link-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .link-input {
    flex: 1;
    min-width: 0;
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .error-block {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
</style>
