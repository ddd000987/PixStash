<script lang="ts">
  import { onDestroy } from 'svelte';
  import { extractUgoiraFrames } from '../../lib/library/ugoira';
  import type { LibraryState } from './state.svelte';

  let {
    app,
    illustId,
    posterSrc,
    alt,
    blurred,
  }: {
    app: LibraryState;
    illustId: string;
    posterSrc: string | null;
    alt: string;
    blurred: boolean;
  } = $props();

  type PlayerStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

  interface LoadedFrame {
    url: string;
    delay: number;
  }

  let status = $state<PlayerStatus>('idle');
  let frames = $state<LoadedFrame[]>([]);
  let frameIndex = $state(0);
  let timer: ReturnType<typeof setTimeout> | null = null;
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
    if (destroyed || status !== 'playing' || frames.length === 0) return;
    const current = frames[frameIndex];
    if (!current) return;
    timer = setTimeout(() => {
      timer = null;
      if (destroyed || status !== 'playing' || frames.length === 0) return;
      frameIndex = (frameIndex + 1) % frames.length;
      scheduleNext();
    }, current.delay);
  }

  function revokeFrames() {
    for (const f of frames) {
      URL.revokeObjectURL(f.url);
    }
    frames = [];
  }

  async function togglePlay() {
    if (status === 'loading') return;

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
      if (destroyed) return;
      if (!res) {
        status = 'error';
        return;
      }

      const zipRes = await fetch(res.meta.src, { credentials: 'omit' });
      if (!zipRes.ok) {
        throw new Error(`HTTP ${zipRes.status}`);
      }
      const buffer = await zipRes.arrayBuffer();
      if (destroyed) return;

      const decoded = extractUgoiraFrames(
        new Uint8Array(buffer),
        res.meta.frames,
      );
      if (destroyed) return;

      const loaded: LoadedFrame[] = decoded.map((frame) => ({
        url: URL.createObjectURL(
          new Blob([frame.bytes as BlobPart], { type: frame.mime }),
        ),
        delay: frame.delay,
      }));

      if (destroyed) {
        for (const f of loaded) URL.revokeObjectURL(f.url);
        return;
      }

      frames = loaded;
      frameIndex = 0;
      status = 'playing';
      scheduleNext();
    } catch {
      if (destroyed) return;
      status = 'error';
    }
  }

  onDestroy(() => {
    destroyed = true;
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

  {#if status === 'loading'}
    <div class="status-overlay" role="status">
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
      {#if status === 'playing'}
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" />
          <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" />
        </svg>
      {:else}
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <polygon points="8,5 20,12 8,19" fill="currentColor" />
        </svg>
      {/if}
    </button>
  {/if}

  {#if frames.length > 0}
    <span class="frame-caption">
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
    max-height: 260px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--surface-muted);
  }

  .preview-img {
    width: 100%;
    max-height: 260px;
    object-fit: contain;
    display: block;
    transition: filter 120ms ease;
  }

  .preview-img.blurred {
    filter: blur(22px);
    transform: scale(1.06);
  }

  .preview-placeholder {
    width: 100%;
    height: 180px;
    background: var(--surface-muted);
  }

  .play-btn {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: 48px;
    height: 48px;
    border-radius: 50%;
    border: none;
    background: rgba(15, 23, 42, 0.72);
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
    transition:
      opacity 140ms ease,
      background 140ms ease,
      transform 140ms ease;
  }

  .play-btn:hover,
  .play-btn:focus-visible {
    background: var(--accent);
    transform: translate(-50%, -50%) scale(1.06);
  }

  .ugoira-player.playing .play-btn {
    opacity: 0.25;
  }

  .ugoira-player.playing:hover .play-btn,
  .ugoira-player.playing .play-btn:focus-visible {
    opacity: 0.95;
  }

  .status-overlay {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    padding: 6px 12px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.78);
    color: #fff;
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
  }

  .frame-caption {
    position: absolute;
    right: 8px;
    bottom: 8px;
    padding: 2px 7px;
    border-radius: 4px;
    background: rgba(15, 23, 42, 0.72);
    color: #fff;
    font-size: 11px;
    font-weight: 500;
    pointer-events: none;
  }

  .error-banner {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: 8px;
    padding: 5px 8px;
    border-radius: 6px;
    background: rgba(15, 23, 42, 0.84);
    color: #fecaca;
    font-size: 11.5px;
    text-align: center;
  }
</style>
