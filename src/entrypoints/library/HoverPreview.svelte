<script lang="ts">
  import { untrack } from 'svelte';
  import { placePreview } from '../../lib/library/preview';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();

  const FOOTER_HEIGHT = 32;

  let viewportWidth = $state(window.innerWidth);
  let viewportHeight = $state(window.innerHeight);

  const preview = $derived(app.preview);

  const placement = $derived.by(() => {
    if (!preview.open || !preview.anchor) return null;
    return placePreview({
      anchor: preview.anchor,
      viewport: { width: viewportWidth, height: viewportHeight },
      natural: preview.naturalSize,
      footer: FOOTER_HEIGHT,
    });
  });

  const isLoading = $derived(
    preview.isUgoira
      ? preview.ugoiraStatus === 'loading'
      : preview.imageStatus === 'loading',
  );

  const isFailed = $derived(
    preview.isUgoira
      ? preview.ugoiraStatus === 'error'
      : preview.imageStatus === 'error',
  );

  const title = $derived(preview.target?.snapshot.title || app.tr('untitled'));

  // Global dismissal listeners and viewport tracking.
  $effect(() => {
    const onHide = () => {
      app.preview.hide();
    };
    const onKeydown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        app.preview.hide();
      }
    };
    const onResize = () => {
      viewportWidth = window.innerWidth;
      viewportHeight = window.innerHeight;
    };

    window.addEventListener('scroll', onHide, { capture: true });
    window.addEventListener('mousedown', onHide);
    window.addEventListener('dragstart', onHide);
    window.addEventListener('blur', onHide);
    window.addEventListener('keydown', onKeydown);
    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('scroll', onHide, { capture: true });
      window.removeEventListener('mousedown', onHide);
      window.removeEventListener('dragstart', onHide);
      window.removeEventListener('blur', onHide);
      window.removeEventListener('keydown', onKeydown);
      window.removeEventListener('resize', onResize);
    };
  });

  // Hide when navigating views, toggling settings, or opening a dialog.
  $effect(() => {
    void app.view;
    void app.settingsOpen;
    void app.confirmDialog;
    void app.exportDialog;
    void app.libraryImportDialog;
    void app.partImportDialog;
    // hide() reads and writes preview state; untracked so this effect only
    // depends on the values above and cannot re-trigger itself.
    untrack(() => app.preview.hide());
  });

  function onImgLoad(ev: Event) {
    const img = ev.currentTarget as HTMLImageElement;
    preview.onImageLoad(img.naturalWidth, img.naturalHeight);
  }

  function onImgError() {
    preview.onImageError();
  }
</script>

{#if preview.open && preview.target && placement}
  <div
    class="hover-preview"
    role="presentation"
    style="left: {placement.box.left}px; top: {placement.box.top}px; width: {placement.box.width}px; height: {placement.box.height}px;"
  >
    <div
      class="preview-stage"
      style="width: {placement.image.width}px; height: {placement.image.height}px;"
    >
      {#if preview.target.posterSrc && preview.page === (preview.target.fixedPage ?? 0)}
        <img
          class="poster-img"
          src={preview.target.posterSrc}
          alt=""
          decoding="async"
        />
      {/if}

      {#if preview.isUgoira}
        {#if preview.ugoiraStatus === 'playing' && preview.currentImageUrl}
          <img
            class="regular-img ugoira-img"
            src={preview.currentImageUrl}
            alt={title}
            onload={onImgLoad}
          />
        {/if}
      {:else if preview.currentImageUrl}
        <img
          class="regular-img"
          class:loaded={preview.imageStatus === 'loaded'}
          src={preview.currentImageUrl}
          alt={title}
          decoding="async"
          onload={onImgLoad}
          onerror={onImgError}
        />
      {/if}

      {#if isLoading}
        <div class="stage-overlay" aria-hidden="true">
          <span class="spinner preview-spinner"></span>
        </div>
      {:else if isFailed}
        <div class="stage-overlay stage-failed">
          <span>{app.tr('preview.failed')}</span>
        </div>
      {/if}
    </div>

    <div class="preview-caption">
      <div class="caption-left">
        {#if preview.isMultiPage}
          <span class="badge page-counter">
            {preview.page + 1} / {preview.pageCount}
          </span>
        {/if}
        {#if preview.naturalSize.width > 0 && preview.naturalSize.height > 0}
          <span class="meta-text">
            {preview.naturalSize.width} × {preview.naturalSize.height}
          </span>
        {/if}
        {#if preview.isUgoira && preview.ugoiraFrames.length > 0}
          <span class="meta-text">
            {app.tr('detail.ugoiraFrames', { count: preview.ugoiraFrames.length })}
          </span>
        {/if}
      </div>

      {#if preview.isMultiPage}
        <span class="scroll-hint">{app.tr('preview.scrollHint')}</span>
      {/if}
    </div>
  </div>
{/if}

<style>
  .hover-preview {
    position: fixed;
    z-index: 900;
    pointer-events: none;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-canvas);
    box-shadow: var(--shadow-pop);
    animation: preview-in var(--dur-fast) var(--ease-standard);
  }

  @keyframes preview-in {
    from {
      opacity: 0;
      transform: scale(0.97);
    }
  }

  .preview-stage {
    position: relative;
    flex-shrink: 0;
    overflow: hidden;
    background: var(--bg-surface);
  }

  .poster-img {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .regular-img {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
    opacity: 0;
    transition: opacity var(--dur-fast) var(--ease-standard);
  }

  .regular-img.loaded,
  .regular-img.ugoira-img {
    opacity: 1;
  }

  .regular-img.ugoira-img {
    transition: none;
  }

  .stage-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 12px;
  }

  .preview-spinner {
    width: 22px;
    height: 22px;
    color: var(--text-2);
  }

  .stage-failed {
    background: var(--bg-surface);
    color: var(--text-2);
    font-size: 13px;
    line-height: 20px;
    text-align: center;
  }

  .preview-caption {
    height: 32px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 0 10px;
    border-top: 1px solid var(--border);
    background: var(--bg-canvas);
    color: var(--text-3);
    font-size: 12px;
    line-height: 20px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .caption-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    overflow: hidden;
  }

  .page-counter {
    flex-shrink: 0;
  }

  .meta-text,
  .scroll-hint {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .scroll-hint {
    flex-shrink: 1;
    min-width: 0;
  }
</style>
