<script lang="ts">
  import { onMount } from 'svelte';
  import { sortFollowsForFeed } from '../../lib/library/feed';
  import FeedCard from './FeedCard.svelte';
  import { pixivAuthorUrl } from './helpers';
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
  <header class="feed-header">
    <div class="header-left">
      <h2 class="feed-title">{app.tr('feed.title')}</h2>
      {#if app.feed.running}
        <span class="progress-text">
          <span class="spinner" aria-hidden="true"></span>
          {app.tr('feed.checking', {
            done: app.feed.progress.done,
            total: app.feed.progress.total,
          })}
        </span>
      {/if}
    </div>

    <div class="header-actions">
      <button
        type="button"
        class="tool-btn"
        onclick={() => void app.feed.run()}
      >
        {app.tr('feed.checkAgain')}
      </button>
      <button
        type="button"
        class="tool-btn"
        disabled={app.feed.totalNew === 0}
        onclick={() => void app.feed.markAllSeen()}
      >
        {app.tr('feed.markAllSeen')}
      </button>

      <form class="add-form" onsubmit={(ev) => void onAddSubmit(ev)}>
        <input
          type="text"
          class="add-input"
          placeholder={app.tr('feed.addPlaceholder')}
          aria-label={app.tr('feed.addPlaceholder')}
          bind:value={addInput}
          disabled={adding}
        />
        <button
          type="submit"
          class="tool-btn primary"
          disabled={adding || !addInput.trim()}
        >
          {app.tr('feed.addButton')}
        </button>
      </form>
    </div>
  </header>

  <div class="feed-body">
    <aside class="follow-list">
      <button
        type="button"
        class="follow-all-btn"
        class:active={app.feed.selectedUserId === null}
        onclick={() => app.feed.selectUser(null)}
      >
        <span class="follow-name">{app.tr('feed.allNew')}</span>
        {#if app.feed.totalNew > 0}
          <span class="count-badge">{app.feed.totalNew}</span>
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
                  !
                </span>
              {/if}
              {#if count > 0}
                <span class="count-badge">{count}</span>
              {/if}
            </span>
          </button>

          <div class="menu-wrap">
            <button
              type="button"
              class="icon-btn"
              aria-label={app.tr('sidebar.menu')}
              onclick={(ev) => {
                ev.stopPropagation();
                openMenu =
                  openMenu === follow.userId ? null : follow.userId;
              }}
            >
              ⋯
            </button>

            {#if openMenu === follow.userId}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div class="menu" onclick={(ev) => ev.stopPropagation()}>
                <a
                  class="menu-item"
                  href={pixivAuthorUrl(follow.userId)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onclick={() => (openMenu = null)}
                >
                  {app.tr('feed.openPixiv')}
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
        <div class="empty-state">{app.tr('feed.emptyNoFollows')}</div>
      {:else if app.feed.selectedUserId === null}
        {#if app.feed.allNewWorks.length === 0}
          <div class="empty-state">
            {#if app.feed.running}
              {app.tr('feed.checking', {
                done: app.feed.progress.done,
                total: app.feed.progress.total,
              })}
            {:else}
              {app.tr('feed.emptyNoNew')}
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
          <div class="error-banner">
            {selectedEntry.error || app.tr('error.generic')}
          </div>
        {:else if !selectedEntry || selectedEntry.status === 'pending' || selectedEntry.status === 'loading' || selectedEntry.recentLoading}
          <div class="empty-state">
            <span class="spinner" aria-hidden="true"></span>
            {app.tr('feed.loadingWorks')}
          </div>
        {:else if !selectedEntry.recent || selectedEntry.recent.length === 0}
          <div class="empty-state">{app.tr('feed.emptyNoWorks')}</div>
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
                  class="tool-btn"
                  onclick={() => void app.feed.markSeen(selectedFollow.userId)}
                >
                  {app.tr('feed.markSeen')}
                </button>
              {/if}
            </div>
          {/if}
          <div class="feed-grid">
            {#each selectedEntry.recent as work (work.illustId)}
              <FeedCard
                {app}
                {work}
                isNew={selectedNewSet.has(work.illustId)}
              />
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
  }

  .feed-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 14px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .header-left {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .feed-title {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }

  .progress-text {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }

  .header-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .add-form {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-left: 4px;
  }

  .add-input {
    width: 210px;
    font: inherit;
    font-size: 12.5px;
    padding: 5px 9px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
  }

  .tool-btn {
    font: inherit;
    font-size: 12px;
    padding: 5px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    cursor: pointer;
    white-space: nowrap;
  }

  .tool-btn:hover:not(:disabled) {
    border-color: var(--accent);
    color: var(--accent);
  }

  .tool-btn.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: #ffffff;
  }

  .tool-btn.primary:hover:not(:disabled) {
    opacity: 0.92;
    color: #ffffff;
  }

  .tool-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .feed-body {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }

  .follow-list {
    width: 260px;
    flex-shrink: 0;
    background: var(--surface);
    border-right: 1px solid var(--border);
    overflow-y: auto;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .follow-all-btn {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 10px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
  }

  .follow-all-btn:hover {
    background: var(--surface-muted);
  }

  .follow-all-btn.active {
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 600;
  }

  .follow-divider {
    height: 1px;
    background: var(--border);
    margin: 4px 2px;
  }

  .follow-row {
    display: flex;
    align-items: center;
    gap: 2px;
    border-radius: 6px;
    padding: 2px 4px 2px 4px;
    position: relative;
  }

  .follow-row:hover {
    background: var(--surface-muted);
  }

  .follow-row.active {
    background: var(--accent-soft);
    color: var(--accent);
  }

  .follow-select {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 4px;
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 13px;
    text-align: left;
    cursor: pointer;
  }

  .avatar {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    object-fit: cover;
    background: var(--surface-muted);
    flex-shrink: 0;
  }

  .avatar.fallback {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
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
    gap: 4px;
    flex-shrink: 0;
  }

  .count-badge {
    font-size: 11px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--accent);
    color: #ffffff;
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }

  .error-mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 17px;
    height: 17px;
    border-radius: 50%;
    background: var(--danger);
    color: #ffffff;
    font-size: 11px;
    font-weight: 700;
    cursor: help;
  }

  .menu-wrap {
    position: relative;
    flex-shrink: 0;
  }

  .icon-btn {
    border: none;
    background: transparent;
    color: var(--text-muted);
    font: inherit;
    font-size: 14px;
    line-height: 1;
    width: 24px;
    height: 24px;
    border-radius: 5px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .icon-btn:hover {
    background: var(--surface-muted);
    color: var(--text);
  }

  .menu {
    position: absolute;
    right: 0;
    top: 100%;
    margin-top: 2px;
    min-width: 140px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.2);
    padding: 4px;
    z-index: 50;
    display: flex;
    flex-direction: column;
  }

  .menu-item {
    border: none;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: 12px;
    padding: 6px 8px;
    border-radius: 5px;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
    display: block;
  }

  .menu-item:hover:not(:disabled) {
    background: var(--surface-muted);
  }

  .menu-item:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .menu-item.danger {
    color: var(--danger);
  }

  .feed-main {
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    padding: 16px;
  }

  .user-subheader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 12px;
  }

  .user-subheader-link {
    font-size: 15px;
    font-weight: 600;
    color: var(--text);
    text-decoration: none;
  }

  .user-subheader-link:hover {
    color: var(--accent);
    text-decoration: underline;
  }

  .feed-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
    gap: 12px;
  }

  .empty-state {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 48px 20px;
    color: var(--text-muted);
    font-size: 13.5px;
    text-align: center;
  }

  .error-banner {
    padding: 12px 14px;
    border-radius: 8px;
    border: 1px solid var(--danger);
    background: rgba(220, 38, 38, 0.08);
    color: var(--danger);
    font-size: 13px;
  }

  .spinner {
    width: 13px;
    height: 13px;
    border: 2px solid currentColor;
    border-top-color: transparent;
    border-radius: 50%;
    animation: spin 700ms linear infinite;
    display: inline-block;
    flex-shrink: 0;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
