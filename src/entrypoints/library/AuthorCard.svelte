<script lang="ts">
  import { untrack } from 'svelte';
  import {
    AUTHOR_CARD_WIDTH,
    placeAuthorCard,
  } from '../../lib/library/authorCard';
  import { pixivAuthorUrl } from './helpers';
  import Icon from './Icon.svelte';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();

  const DEFAULT_CARD_HEIGHT = 240;

  let viewportWidth = $state(window.innerWidth);
  let viewportHeight = $state(window.innerHeight);
  let cardEl = $state<HTMLDivElement | null>(null);
  let cardHeight = $state(0);

  const card = $derived(app.authorCard);
  const userId = $derived(card.userId);

  const avatarSrc = $derived(
    card.user?.avatarUrl || card.initialAvatar || '',
  );
  const displayName = $derived(
    card.user?.name || card.initialName || app.tr('unknownUser'),
  );
  // The opening lines of the profile text, as one paragraph (line breaks collapsed).
  const comment = $derived(
    (card.user?.comment ?? '').replace(/\s+/g, ' ').trim(),
  );
  const backgroundSrc = $derived(card.user?.backgroundUrl ?? '');
  const works = $derived(card.works);

  const placement = $derived.by(() => {
    if (!card.open || !card.anchor) return null;
    return placeAuthorCard({
      anchor: card.anchor,
      viewport: { width: viewportWidth, height: viewportHeight },
      card: {
        width: AUTHOR_CARD_WIDTH,
        height: cardHeight > 0 ? cardHeight : DEFAULT_CARD_HEIGHT,
      },
    });
  });

  // Global dismissal listeners and viewport tracking.
  $effect(() => {
    const onScroll = (ev: Event) => {
      if (cardEl && ev.target instanceof Node && cardEl.contains(ev.target)) {
        return;
      }
      app.authorCard.hide();
    };
    const onMousedown = (ev: MouseEvent) => {
      if (cardEl && ev.target instanceof Node && cardEl.contains(ev.target)) {
        return;
      }
      app.authorCard.hide();
    };
    const onHide = () => {
      app.authorCard.hide();
    };
    const onKeydown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        app.authorCard.hide();
      }
    };
    const onResize = () => {
      viewportWidth = window.innerWidth;
      viewportHeight = window.innerHeight;
    };

    window.addEventListener('scroll', onScroll, { capture: true });
    window.addEventListener('mousedown', onMousedown);
    window.addEventListener('dragstart', onHide);
    window.addEventListener('blur', onHide);
    window.addEventListener('keydown', onKeydown);
    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('mousedown', onMousedown);
      window.removeEventListener('dragstart', onHide);
      window.removeEventListener('blur', onHide);
      window.removeEventListener('keydown', onKeydown);
      window.removeEventListener('resize', onResize);
    };
  });

  // Hide on view change, settings toggle, open dialog, or when the setting is turned off.
  $effect(() => {
    void app.view;
    void app.settingsOpen;
    void app.hasOpenDialog;
    void app.settings.authorPreviewOnHover;
    untrack(() => app.authorCard.hide());
  });

  function onBrowse() {
    if (!userId) return;
    const id = userId;
    card.hide();
    app.openAuthor(id);
  }
</script>

{#if card.open && userId && placement}
  <div
    bind:this={cardEl}
    bind:offsetHeight={cardHeight}
    class="author-card"
    role="region"
    aria-label={displayName}
    style="left: {placement.left}px; top: {placement.top}px; width: {placement.width}px;"
    onmouseenter={() => card.cardEnter()}
    onmouseleave={() => card.cardLeave()}
  >
    <div class="ac-banner" class:has-image={!!backgroundSrc} aria-hidden="true">
      {#if backgroundSrc}
        <img src={backgroundSrc} alt="" decoding="async" />
      {/if}
    </div>

    <div class="ac-head">
      {#if avatarSrc}
        <img
          class="ac-avatar"
          src={avatarSrc}
          alt={displayName}
          decoding="async"
        />
      {:else}
        <div class="ac-avatar ac-avatar-fallback" aria-hidden="true">
          <Icon name="users" size={28} />
        </div>
      {/if}

      <div class="ac-name" title={displayName}>{displayName}</div>

      {#if card.status === 'loaded' && comment}
        <p class="ac-comment">{comment}</p>
      {:else if card.status === 'loading'}
        <div class="ac-status" role="status">
          <span class="spinner ac-spinner" aria-hidden="true"></span>
          <span>{app.tr('authorCard.loading')}</span>
        </div>
      {:else if card.status === 'error'}
        <p class="ac-status">{app.tr('authorCard.failed')}</p>
      {/if}
    </div>

    <div class="ac-actions">
      <button
        type="button"
        class="btn btn-sm btn-primary ac-btn"
        onclick={onBrowse}
      >
        <Icon name="users" size={14} />
        {app.tr('author.browse')}
      </button>
      <a
        class="btn btn-sm ac-btn"
        href={pixivAuthorUrl(userId)}
        target="_blank"
        rel="noopener noreferrer"
        onclick={() => card.hide()}
      >
        <Icon name="external" size={14} />
        {app.tr('detail.openPixiv')}
      </a>
    </div>

    {#if card.worksStatus === 'loading'}
      <div class="ac-works" aria-hidden="true">
        {#each [0, 1, 2] as i (i)}
          <div class="ac-work ac-work-loading"></div>
        {/each}
      </div>
    {:else if card.worksStatus === 'loaded' && works.length > 0}
      <div class="ac-works">
        {#each works as work (work.id)}
          {@const workTitle = work.snapshot.title || app.tr('untitled')}
          {@const blurred =
            app.settings.blurR18 && work.snapshot.xRestrict > 0}
          <a
            class="ac-work"
            href={`https://www.pixiv.net/artworks/${work.id}`}
            target="_blank"
            rel="noopener noreferrer"
            title={workTitle}
            onclick={() => card.hide()}
          >
            {#if work.snapshot.thumbUrl}
              <img
                class:blurred
                src={work.snapshot.thumbUrl}
                alt={workTitle}
                decoding="async"
              />
            {:else}
              <div class="ac-work-placeholder"></div>
            {/if}
          </a>
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  .author-card {
    position: fixed;
    z-index: 910;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-raised);
    color: var(--text-1);
    box-shadow: var(--shadow-pop);
    overflow: hidden;
    animation: author-card-in var(--dur-fast) var(--ease-enter);
  }

  /* Profile header image, full bleed; a plain band when the author has none. */
  .ac-banner {
    margin: -16px -16px 0;
    height: 56px;
    background: var(--bg-surface);
    flex-shrink: 0;
  }

  .ac-banner.has-image {
    height: 128px;
  }

  .ac-banner img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  @keyframes author-card-in {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .author-card {
      animation: none;
    }
  }

  .ac-head {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 8px;
    min-width: 0;
  }

  .ac-avatar {
    width: 68px;
    height: 68px;
    /* Overlaps the bottom of the banner (12px card gap + 40px pull-up). */
    margin-top: -52px;
    border-radius: 50%;
    object-fit: cover;
    background: var(--bg-surface);
    border: 3px solid var(--bg-raised);
    flex-shrink: 0;
  }

  .ac-avatar-fallback {
    display: grid;
    place-items: center;
    color: var(--text-3);
  }

  .ac-name {
    max-width: 100%;
    font-size: 15px;
    font-weight: 700;
    line-height: 22px;
    color: var(--text-1);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ac-comment {
    max-width: 100%;
    font-size: 12px;
    line-height: 18px;
    color: var(--text-2);
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
  }

  .ac-status {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    line-height: 18px;
    color: var(--text-3);
  }

  .ac-spinner {
    width: 14px;
    height: 14px;
    color: var(--text-3);
  }

  .ac-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .ac-btn {
    flex: 1;
    min-width: 0;
    padding: 0 12px;
  }

  .ac-works {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }

  .ac-work {
    position: relative;
    display: block;
    aspect-ratio: 1 / 1;
    border-radius: var(--radius-sm);
    overflow: hidden;
    background: var(--bg-surface);
    border: 1px solid var(--border);
  }

  .ac-work img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    transition: transform var(--dur-fast) var(--ease-standard);
  }

  .ac-work:hover img:not(.blurred) {
    transform: scale(1.04);
  }

  .ac-work img.blurred {
    filter: blur(12px) saturate(0.8);
    transform: scale(1.18);
  }

  .ac-work-loading {
    animation: ac-pulse 1.2s ease-in-out infinite;
  }

  @keyframes ac-pulse {
    50% {
      opacity: 0.55;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .ac-work-loading {
      animation: none;
    }
  }

  .ac-work-placeholder {
    width: 100%;
    height: 100%;
    background: var(--bg-surface);
  }
</style>
