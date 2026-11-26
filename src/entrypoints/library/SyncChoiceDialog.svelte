<script lang="ts">
  import type { SyncChoice } from '../../lib/cloud/sync';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();
  let dialogEl = $state<HTMLDialogElement | null>(null);
  let confirming = $state(false);

  $effect(() => {
    const state = app.syncChoiceDialog;
    const el = dialogEl;
    if (!el) return;
    if (state) {
      if (!el.open) {
        el.showModal();
      }
    } else if (el.open) {
      el.close();
    }
  });

  function cancel() {
    if (confirming) return;
    app.syncChoiceDialog?.resolve(null);
  }

  function onCancel(ev: Event) {
    ev.preventDefault();
    cancel();
  }

  function onBackdropClick(ev: MouseEvent) {
    if (ev.target === dialogEl) {
      cancel();
    }
  }

  async function choose(choice: SyncChoice) {
    if (confirming) return;
    if (choice === 'merge') {
      app.syncChoiceDialog?.resolve('merge');
      return;
    }

    confirming = true;
    try {
      const ok = await app.confirm({
        title: app.tr(
          choice === 'useCloud' ? 'syncChoice.useCloud' : 'syncChoice.useLocal',
        ),
        body: app.tr(
          choice === 'useCloud'
            ? 'syncChoice.confirmUseCloud'
            : 'syncChoice.confirmUseLocal',
        ),
        confirmLabel: app.tr('syncChoice.replace'),
        danger: true,
      });
      if (ok) {
        app.syncChoiceDialog?.resolve(choice);
      }
    } finally {
      confirming = false;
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
  {#if app.syncChoiceDialog}
    <div class="dialog-box">
      <h2 class="dialog-title">{app.tr('syncChoice.title')}</h2>
      <p class="dialog-body">{app.tr('syncChoice.body')}</p>

      <div class="choice-list">
        <button
          type="button"
          class="choice-btn choice-primary"
          disabled={confirming}
          onclick={() => void choose('merge')}
        >
          <span class="choice-title">{app.tr('syncChoice.merge')}</span>
          <span class="choice-hint">{app.tr('syncChoice.mergeHint')}</span>
        </button>

        <button
          type="button"
          class="choice-btn"
          disabled={confirming}
          onclick={() => void choose('useCloud')}
        >
          <span class="choice-title">{app.tr('syncChoice.useCloud')}</span>
          <span class="choice-hint">{app.tr('syncChoice.useCloudHint')}</span>
        </button>

        <button
          type="button"
          class="choice-btn"
          disabled={confirming}
          onclick={() => void choose('useLocal')}
        >
          <span class="choice-title">{app.tr('syncChoice.useLocal')}</span>
          <span class="choice-hint">{app.tr('syncChoice.useLocalHint')}</span>
        </button>
      </div>

      <div class="dialog-actions">
        <button
          type="button"
          class="btn"
          disabled={confirming}
          onclick={cancel}
        >
          {app.tr('dialog.cancel')}
        </button>
      </div>
    </div>
  {/if}
</dialog>

<style>
  .choice-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .choice-btn {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    width: 100%;
    padding: 12px 16px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--fill);
    color: var(--text-1);
    text-align: left;
    cursor: pointer;
    transition:
      background-color var(--dur-fast) var(--ease-standard),
      border-color var(--dur-fast) var(--ease-standard);
  }

  .choice-btn:hover:not(:disabled) {
    background: var(--fill-hover);
    border-color: var(--border-strong);
  }

  .choice-btn:active:not(:disabled) {
    background: var(--fill-press);
  }

  .choice-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .choice-primary {
    border-color: var(--color-brand);
    background: var(--color-brand);
    color: var(--color-on-brand);
  }

  .choice-primary:hover:not(:disabled) {
    border-color: var(--color-brand-hover);
    background: var(--color-brand-hover);
  }

  .choice-primary:active:not(:disabled) {
    border-color: var(--color-brand-press);
    background: var(--color-brand-press);
  }

  .choice-title {
    font-size: 14px;
    font-weight: 700;
    line-height: 22px;
  }

  .choice-hint {
    font-size: 12px;
    line-height: 18px;
    color: var(--text-3);
  }

  .choice-primary .choice-hint {
    color: var(--color-on-brand);
    opacity: 0.9;
  }
</style>
