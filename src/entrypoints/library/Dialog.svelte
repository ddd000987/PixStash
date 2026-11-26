<script lang="ts">
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();
  let dialogEl = $state<HTMLDialogElement | null>(null);

  $effect(() => {
    const state = app.confirmDialog;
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

  function onCancel(ev: Event) {
    ev.preventDefault();
    app.confirmDialog?.resolve(false);
  }

  function onBackdropClick(ev: MouseEvent) {
    if (ev.target === dialogEl) {
      app.confirmDialog?.resolve(false);
    }
  }

  function onKeydown(ev: KeyboardEvent) {
    if (ev.key === 'Enter' && app.confirmDialog) {
      const target = ev.target as HTMLElement | null;
      if (target?.dataset.action === 'cancel') return;
      ev.preventDefault();
      app.confirmDialog.resolve(true);
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={dialogEl}
  class="dialog"
  oncancel={onCancel}
  onclick={onBackdropClick}
  onkeydown={onKeydown}
>
  {#if app.confirmDialog}
    <div class="dialog-box">
      <h2 class="dialog-title">{app.confirmDialog.title}</h2>
      <p class="dialog-body">{app.confirmDialog.body}</p>
      <div class="dialog-actions">
        <button
          type="button"
          class="btn btn-secondary"
          data-action="cancel"
          onclick={() => app.confirmDialog?.resolve(false)}
        >
          {app.tr('dialog.cancel')}
        </button>
        <button
          type="button"
          class="btn"
          class:btn-danger={app.confirmDialog.danger}
          class:btn-primary={!app.confirmDialog.danger}
          onclick={() => app.confirmDialog?.resolve(true)}
        >
          {app.confirmDialog.confirmLabel ?? app.tr('dialog.confirm')}
        </button>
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
    max-width: 420px;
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

  .dialog-body {
    margin: 0;
    font-size: 13px;
    color: var(--text-muted);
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

  .btn-secondary {
    background: var(--bg);
    color: var(--text);
    border-color: var(--border);
  }

  .btn-primary {
    background: var(--accent);
    color: #ffffff;
  }

  .btn-danger {
    background: var(--danger);
    color: #ffffff;
  }
</style>
