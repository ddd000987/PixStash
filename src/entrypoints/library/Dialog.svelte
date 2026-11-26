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
  style="--dialog-width: 420px"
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
          class="btn"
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

