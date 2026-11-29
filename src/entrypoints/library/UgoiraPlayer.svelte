<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import type { LibraryState } from './state.svelte';
  import { loadUgoiraFrames, type LoadedUgoiraFrame } from './ugoiraFrames';

  let {
    app,
    illustId,
    posterSrc,
    alt,
    blurred,
    disabled = false,
  }: {
    app: LibraryState;
    illustId: string;
    posterSrc: string | null;
    alt: string;
    blurred: boolean;
    disabled?: boolean;
  } = $props();

  type PlayerStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

  let status = $state<PlayerStatus>('idle');
  let frames = $state<LoadedUgoiraFrame[]>([]);
  let frameIndex = $state(0);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let loadController: AbortController | null = null;
  let destroyed = false;

  const activeSrc = $derived(
    frames.length > 0 ? (frames[frameIndex]?.url ?? posterSrc) : posterSrc,
  );

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function scheduleNext() {
    clearTimer();
    if (destroyed || disabled || status !== 'playing' || frames.length === 0) {
      return;
    }
    const current = frames[frameIndex];
    if (!current) return;
    timer = setTimeout(() => {
      timer = null;
      if (destroyed || disabled || status !== 'playing' || frames.length === 0) {
        return;
      }
      frameIndex = (frameIndex + 1) % frames.length;
      scheduleNext();
    }, current.delay);
  }

  $effect(() => {
    if (!disabled) return;
    loadController?.abort();
    loadController = null;
    clearTimer();
    untrack(() => {
      if (status === 'playing' || status === 'loading') {
        status = frames.length > 0 ? 'paused' : 'idle';
      }
    });
  });

  function revokeFrames() {
    for (const f of frames) {
      URL.revokeObjectURL(f.url);
    }
    frames = [];
  }

  async function togglePlay() {
    if (disabled || status === 'loading') return;

    if (status === 'playing') {
      clearTimer();
      status = 'paused';
      return;
    }

    if (frames.length > 0) {
      status = 'playing';
      scheduleNext();
      return;
    }

    status = 'loading';
    try {
      const res = await app.runRequest({ type: 'getUgoiraMeta', illustId });
      if (destroyed || disabled) return;
      if (!res) {
        status = 'error';
        return;
      }

      const controller = new AbortController();
      loadController = controller;
      const loaded = await loadUgoiraFrames(res.meta, controller.signal);
      if (loadController === controller) {
        loadController = null;
      }

      if (destroyed || disabled || controller.signal.aborted) {
        for (const f of loaded) URL.revokeObjectURL(f.url);
        return;
      }

      frames = loaded;
      frameIndex = 0;
      status = 'playing';
      scheduleNext();
    } catch {
      if (destroyed || disabled) return;
      status = 'error';
    }
  }

  onDestroy(() => {
    destroyed = true;
    loadController?.abort();
    loadController = null;
    clearTimer();
    revokeFrames();
  });
</script>

<div class="ugoira-player" class:playing={status === 'playing'}>
  {#if activeSrc}
    <img class="preview-img" class:blurred src={activeSrc} {alt} />
  {:else}
    <div class="preview-placeholder"></div>
  {/if}

  {#if !disabled}
    {#if status === 'loading'}
      <div class="status-overlay" role="status">
        <span class="spinner" aria-hidden="true"></span>
        {app.tr('detail.ugoiraLoading')}
      </div>
    {:else}
      <button
        type="button"
        class="play-btn"
        aria-label={status === 'playing'
          ? app.tr('detail.pauseUgoira')
          : app.tr('detail.playUgoira')}
        title={status === 'playing'
          ? app.tr('detail.pauseUgoira')
          : app.tr('detail.playUgoira')}
        onclick={() => void togglePlay()}
      >
        <Icon name={status === 'playing' ? 'pause' : 'play'} size={22} />
      </button>
    {/if}
  {/if}

  {#if frames.length > 0}
    <span class="badge frame-caption">
      {app.tr('detail.ugoiraFrames', { count: frames.length })}
    </span>
  {/if}

  {#if status === 'error'}
    <div class="error-banner" role="alert">
      {app.tr('detail.ugoiraFailed')}
    </div>
  {/if}
</div>

<style>
  .ugoira-player {
    position: relative;
    width: 100%;
    max-height: 320px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--bg-surface);
  }

  .preview-img {
    display: block;
    width: 100%;
    max-height: 320px;
    object-fit: contain;
    transition: filter var(--dur-fast) var(--ease-standard);
  }

  .preview-img.blurred {
    filter: blur(22px);
    transform: scale(1.06);
  }

  .preview-placeholder {
    width: 100%;
    height: 200px;
  }

  .play-btn {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 56px;
    height: 56px;
    margin: -28px 0 0 -28px;
    border: none;
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.32);
    color: #ffffff;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition:
      opacity var(--dur-fast) var(--ease-standard),
      background-color var(--dur-fast) var(--ease-standard),
      transform var(--dur-fast) var(--ease-standard);
  }

  .play-btn:hover,
  .play-btn:focus-visible {
    background: var(--color-brand);
    transform: scale(1.06);
  }

  .ugoira-player.playing .play-btn {
    opacity: 0;
  }

  .ugoira-player.playing:hover .play-btn,
  .ugoira-player.playing .play-btn:focus-visible {
    opacity: 1;
  }

  .status-overlay {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 32px;
    padding: 0 14px;
    border-radius: var(--radius-full);
    background: rgba(0, 0, 0, 0.6);
    color: #ffffff;
    font-size: 12px;
    font-weight: 700;
    white-space: nowrap;
  }

  .frame-caption {
    position: absolute;
    right: 8px;
    bottom: 8px;
    pointer-events: none;
  }

  .error-banner {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: 8px;
    padding: 6px 12px;
    border-radius: var(--radius-sm);
    background: rgba(0, 0, 0, 0.72);
    color: #ffffff;
    font-size: 12px;
    line-height: 20px;
    text-align: center;
  }
</style>
