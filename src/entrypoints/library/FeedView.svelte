<script lang="ts">
  import { onMount } from 'svelte';
  import { sortFollowsForFeed } from '../../lib/library/feed';
  import FeedCard from './FeedCard.svelte';
  import { pixivAuthorUrl } from './helpers';
  import Icon from './Icon.svelte';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();

  let addInput = $state('');
  let adding = $state(false);
  let openMenu = $state<string | null>(null);
  let failedAvatars = $state<Set<string>>(new Set());

  onMount(() => {
    app.feed.ensureChecked();
  });

  const sortedFollows = $derived(
    sortFollowsForFeed(app.follows, (userId) => app.feed.newCount(userId)),
  );

  const selectedFollow = $derived(
    app.feed.selectedUserId
      ? (app.follows.find((f) => f.userId === app.feed.selectedUserId) ?? null)
      : null,
  );

  const selectedEntry = $derived(
    app.feed.selectedUserId
      ? (app.feed.entries.get(app.feed.selectedUserId) ?? null)
      : null,
  );

  const selectedNewSet = $derived(
    new Set(selectedEntry?.newWorkIds ?? []),
  );

  async function onAddSubmit(ev: SubmitEvent): Promise<void> {
    ev.preventDefault();
    if (adding) return;
    const raw = addInput.trim();
    if (!raw) return;
    adding = true;
    try {
      const ok = await app.feed.addFollow(raw);
      if (ok) {
        addInput = '';
      }
    } finally {
      adding = false;
    }
  }

  function initialLetter(name: string, userId: string): string {
    const label = (name || userId).trim();
    return label ? label[0]!.toUpperCase() : '?';
  }

  function markAvatarFailed(url: string): void {
    if (failedAvatars.has(url)) return;
    const next = new Set(failedAvatars);
    next.add(url);
    failedAvatars = next;
  }

  function onWindowClick(): void {
    if (openMenu) openMenu = null;
  }
</script>

<svelte:window onclick={onWindowClick} />

<div class="feed-view">
  <header class="page-header feed-header">
    <div class="header-left">
      <h2 class="page-title">{app.tr('feed.title')}</h2>
      {#if app.feed.running}
        <span class="caption progress-text">
          <span class="spinner" aria-hidden="true"></span>
          {app.tr('feed.checking', {
            done: app.feed.progress.done,
            total: app.feed.progress.total,
          })}
        </span>
      {/if}
    </div>

    <div class="header-actions">
      <form class="add-form" onsubmit={(ev) => void onAddSubmit(ev)}>
        <input
          type="text"
          class="input input-sm add-input"
          placeholder={app.tr('feed.addPlaceholder')}
          aria-label={app.tr('feed.addPlaceholder')}
          bind:value={addInput}
          disabled={adding}
        />
        <button
          type="submit"
          class="btn btn-sm btn-primary"
          disabled={adding || !addInput.trim()}
        >
          <Icon name="plus" />
          {app.tr('feed.addButton')}
        </button>
      </form>

      <button type="button" class="btn btn-sm" onclick={() => void app.feed.run()}>
        <Icon name="refresh" />
        {app.tr('feed.checkAgain')}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        disabled={app.feed.totalNew === 0}
        onclick={() => void app.feed.markAllSeen()}
      >
        <Icon name="check" />
        {app.tr('feed.markAllSeen')}
      </button>
    </div>
  </header>

  <div class="feed-body">
    <aside class="follow-list">
      <button
        type="button"
        class="follow-row follow-all"
        class:active={app.feed.selectedUserId === null}
        onclick={() => app.feed.selectUser(null)}
      >
        <span class="all-icon"><Icon name="star" size={16} /></span>
        <span class="follow-name">{app.tr('feed.allNew')}</span>
        {#if app.feed.totalNew > 0}
          <span class="counter">{app.feed.totalNew}</span>
        {/if}
      </button>

      <div class="follow-divider"></div>

      {#each sortedFollows as follow (follow.userId)}
        {@const entry = app.feed.entries.get(follow.userId)}
        {@const count = entry?.newWorkIds.length ?? 0}
        {@const displayName = follow.snapshot.name || follow.userId}
        {@const avatarUrl = follow.snapshot.avatarUrl}
        {@const showAvatar = Boolean(avatarUrl) && !failedAvatars.has(avatarUrl)}
        <div
          class="follow-row"
          class:active={app.feed.selectedUserId === follow.userId}
        >
          <button
            type="button"
            class="follow-select"
            onclick={() => app.feed.selectUser(follow.userId)}
          >
            {#if showAvatar}
              <img
                class="avatar"
                src={avatarUrl}
                alt=""
                loading="lazy"
                decoding="async"
                onerror={() => markAvatarFailed(avatarUrl)}
              />
            {:else}
              <span class="avatar fallback" aria-hidden="true">
                {initialLetter(follow.snapshot.name, follow.userId)}
              </span>
            {/if}

            <span class="follow-name" title={displayName}>{displayName}</span>

            <span class="row-status">
              {#if entry?.status === 'loading'}
                <span class="spinner" aria-hidden="true"></span>
              {:else if entry?.status === 'error'}
                <span
                  class="error-mark"
                  title={entry.error || app.tr('error.generic')}
                  aria-label={entry.error || app.tr('error.generic')}
                >
                  <Icon name="alert" size={14} />
                </span>
              {/if}
              {#if count > 0}
                <span class="counter">{count}</span>
              {/if}
            </span>
          </button>

          <div class="menu-wrap">
            <button
              type="button"
              class="icon-btn icon-btn-xs row-menu-btn"
              class:open={openMenu === follow.userId}
              aria-label={app.tr('sidebar.menu')}
              onclick={(ev) => {
                ev.stopPropagation();
                openMenu = openMenu === follow.userId ? null : follow.userId;
              }}
            >
              <Icon name="more" />
            </button>

            {#if openMenu === follow.userId}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div class="menu row-menu" onclick={(ev) => ev.stopPropagation()}>
                <a
                  class="menu-item"
                  href={pixivAuthorUrl(follow.userId)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onclick={() => (openMenu = null)}
                >
                  {app.tr('feed.openPixiv')}
                  <Icon name="external" size={14} />
                </a>
                <button
                  type="button"
                  class="menu-item"
                  disabled={count === 0}
                  onclick={() => {
                    openMenu = null;
                    void app.feed.markSeen(follow.userId);
                  }}
                >
                  {app.tr('feed.markSeen')}
                </button>
                <button
                  type="button"
                  class="menu-item danger"
                  onclick={() => {
                    openMenu = null;
                    void app.feed.unfollow(follow.userId);
                  }}
                >
                  {app.tr('feed.unfollow')}
                </button>
              </div>
            {/if}
          </div>
        </div>
      {/each}
    </aside>

    <main class="feed-main">
      {#if app.follows.length === 0}
        <div class="empty-state">
          <Icon name="star" size={48} class="empty-icon" />
          <p>{app.tr('feed.emptyNoFollows')}</p>
        </div>
      {:else if app.feed.selectedUserId === null}
        {#if app.feed.allNewWorks.length === 0}
          <div class="empty-state">
            {#if app.feed.running}
              <span class="spinner" aria-hidden="true"></span>
              <p>
                {app.tr('feed.checking', {
                  done: app.feed.progress.done,
                  total: app.feed.progress.total,
                })}
              </p>
            {:else}
              <Icon name="check" size={48} class="empty-icon" />
              <p>{app.tr('feed.emptyNoNew')}</p>
            {/if}
          </div>
        {:else}
          <div class="feed-grid">
            {#each app.feed.allNewWorks as work (work.illustId)}
              <FeedCard {app} {work} isNew={true} />
            {/each}
          </div>
        {/if}
      {:else}
        {#if selectedEntry?.status === 'error'}
          <div class="banner banner-danger">
            <Icon name="alert" class="banner-icon" />
            <span>{selectedEntry.error || app.tr('error.generic')}</span>
          </div>
        {:else if !selectedEntry || selectedEntry.status === 'pending' || selectedEntry.status === 'loading' || selectedEntry.recentLoading}
          <div class="empty-state">
            <span class="spinner" aria-hidden="true"></span>
            <p>{app.tr('feed.loadingWorks')}</p>
          </div>
        {:else if !selectedEntry.recent || selectedEntry.recent.length === 0}
          <div class="empty-state">
            <Icon name="image" size={48} class="empty-icon" />
            <p>{app.tr('feed.emptyNoWorks')}</p>
          </div>
        {:else}
          {#if selectedFollow}
            <div class="user-subheader">
              <a
                class="user-subheader-link"
                href={pixivAuthorUrl(selectedFollow.userId)}
                target="_blank"
                rel="noopener noreferrer"
              >
                {selectedFollow.snapshot.name || selectedFollow.userId}
              </a>
              {#if selectedNewSet.size > 0}
                <button
                  type="button"
                  class="btn btn-sm"
                  onclick={() => void app.feed.markSeen(selectedFollow.userId)}
                >
                  <Icon name="check" />
                  {app.tr('feed.markSeen')}
                </button>
              {/if}
            </div>
          {/if}
          <div class="feed-grid">
            {#each selectedEntry.recent as work (work.illustId)}
              <FeedCard {app} {work} isNew={selectedNewSet.has(work.illustId)} />
            {/each}
          </div>
        {/if}
      {/if}
    </main>
  </div>
</div>

<style>
  .feed-view {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
    background: var(--bg-canvas);
  }

  .feed-header {
    flex-wrap: wrap;
    justify-content: space-between;
    border-bottom: 1px solid var(--border);
  }

  .header-left {
    display: flex;
    align-items: baseline;
    gap: 12px;
    min-width: 0;
  }

  .progress-text {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .header-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .add-form {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-right: 8px;
  }

  .add-input {
    width: 220px;
  }

  .feed-body {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }

  .follow-list {
    width: 264px;
    flex-shrink: 0;
    overflow-y: auto;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    border-right: 1px solid var(--border);
  }

  .follow-row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 48px;
    padding: 0 4px 0 8px;
    border: none;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--text-2);
    font-size: 14px;
    text-align: left;
    transition: background-color var(--dur-fast) var(--ease-standard);
  }

  .follow-row:hover {
    background: var(--fill);
    color: var(--text-1);
  }

  .follow-row.active {
    background: var(--color-brand-tint);
    color: var(--color-brand);
    font-weight: 700;
  }

  .follow-all {
    width: 100%;
    gap: 10px;
    padding-right: 12px;
    cursor: pointer;
  }

  .all-icon {
    width: 32px;
    height: 32px;
    flex-shrink: 0;
    border-radius: 50%;
    background: var(--bg-surface);
    color: var(--text-3);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .follow-row.active .all-icon {
    background: var(--color-brand);
    color: #ffffff;
  }

  .follow-divider {
    height: 1px;
    margin: 8px 4px;
    background: var(--border);
  }

  .follow-select {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 48px;
    padding: 0;
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .avatar {
    width: 32px;
    height: 32px;
    flex-shrink: 0;
    border-radius: 50%;
    object-fit: cover;
    background: var(--bg-surface);
  }

  .avatar.fallback {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    font-weight: 700;
    color: var(--text-3);
  }

  .follow-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row-status {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .error-mark {
    display: inline-flex;
    color: var(--color-danger);
    cursor: help;
  }

  .row-menu-btn {
    opacity: 0;
  }

  .follow-row:hover .row-menu-btn,
  .row-menu-btn:focus-visible,
  .row-menu-btn.open {
    opacity: 1;
  }

  .menu-wrap {
    position: relative;
    flex-shrink: 0;
  }

  .row-menu {
    right: 0;
    top: 100%;
    margin-top: 2px;
    font-weight: 400;
  }

  .feed-main {
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    padding: 24px;
  }

  .user-subheader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 16px;
  }

  .user-subheader-link {
    font-size: 18px;
    font-weight: 700;
    line-height: 26px;
    color: var(--text-1);
    text-decoration: none;
  }

  .user-subheader-link:hover {
    text-decoration: underline;
  }

  .feed-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(184px, 1fr));
    gap: 24px 16px;
  }
</style>
