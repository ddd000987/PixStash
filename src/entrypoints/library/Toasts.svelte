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
    bottom: 24px;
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
    padding: 12px 20px;
    border-radius: var(--radius-md);
    background: var(--toast-bg);
    color: var(--toast-text);
    font-size: 14px;
    line-height: 22px;
    box-shadow: var(--shadow-pop);
    word-break: break-word;
    animation: toast-in var(--dur-standard) var(--ease-enter);
  }

  .toast-error {
    background: var(--color-danger);
    color: #ffffff;
  }

  @keyframes toast-in {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
  }
</style>
