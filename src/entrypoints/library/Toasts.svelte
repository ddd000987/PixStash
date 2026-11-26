<script lang="ts">
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();
</script>

{#if app.toasts.length > 0}
  <div class="toast-stack">
    {#each app.toasts as toast (toast.id)}
      <div
        class="toast"
        class:toast-error={toast.kind === 'error'}
        role={toast.kind === 'error' ? 'alert' : 'status'}
        aria-live={toast.kind === 'error' ? 'assertive' : 'polite'}
      >
        <span class="toast-msg">{toast.message}</span>
      </div>
    {/each}
  </div>
{/if}

<style>
  .toast-stack {
    position: fixed;
    left: 50%;
    bottom: 20px;
    transform: translateX(-50%);
    z-index: 1000;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    pointer-events: none;
    max-width: min(520px, calc(100vw - 32px));
  }

  .toast {
    pointer-events: auto;
    background: var(--toast-bg);
    color: var(--toast-text);
    padding: 9px 16px;
    border-radius: 8px;
    font-size: 13px;
    line-height: 1.4;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
    word-break: break-word;
  }

  .toast-error {
    background: var(--danger);
    color: #ffffff;
  }
</style>
