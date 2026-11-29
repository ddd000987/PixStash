<script lang="ts">
  import { onDestroy } from 'svelte';
  import { hasSignIn } from '../../lib/cloud/auth';
  import { getSyncStatus, onSyncStatusChanged } from '../../lib/cloud/status';
  import { isTypingTarget } from '../../lib/hotkey';
  import {
    DEFAULT_ARCHIVE_FILTERS,
    type ArchiveStatusFilter,
    type ArchiveVisibilityFilter,
  } from '../../lib/library/archiveQuery';
  import {
    type DeletedFilter,
    type ItemKind,
    type RatingFilter,
    type Sort,
    type TriFilter,
  } from '../../lib/library/query';
  import { pagerItems, type AuthorTab } from '../../lib/pixiv/userWorks';
  import { isPickerOpen } from '../../lib/radial/picker';
  import { isRadialMenuOpen } from '../../lib/radial/radialMenu';
  import {
    GRID_SIZE_MAX,
    GRID_SIZE_MIN,
    type CardInfoSetting,
    type GridLayoutSetting,
  } from '../../lib/settings';
  import { runCloudSync } from './cloudSync';
  import Icon from './Icon.svelte';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();

  // "Sync now" shown while signed in to Google Drive.
  const cloudConfigured = hasSignIn();
  const showSync = $derived(cloudConfigured && app.cloudAccount !== null);
  let syncRunning = $state(false);
  let lastSyncedAt = $state<number | undefined>(undefined);

  const syncTitle = $derived(
    syncRunning
      ? app.tr('settings.cloud.syncing')
      : `${app.tr('toolbar.syncNow')}\n${
          lastSyncedAt
            ? app.tr('settings.cloud.lastSynced', {
                time: new Date(lastSyncedAt).toLocaleString(),
              })
            : app.tr('settings.cloud.neverSynced')
        }`,
  );

  $effect(() => {
    if (!showSync) return;
    let alive = true;
    void getSyncStatus().then((status) => {
      if (!alive) return;
      syncRunning = status.running;
      lastSyncedAt = status.lastSuccessAt;
    });
    const stop = onSyncStatusChanged((next) => {
      syncRunning = next.running;
      lastSyncedAt = next.lastSuccessAt;
    });
    return () => {
      alive = false;
      stop();
    };
  });

  function syncNow(): void {
    if (syncRunning) return;
    void runCloudSync(app, { toastErrors: true });
  }

  const KINDS: readonly ItemKind[] = ['work', 'image', 'ugoira', 'user'];
  const RATING_FILTERS: readonly RatingFilter[] = [0, 1, 2, 3, 4, 5];
  const SORTS: readonly Sort[] = [
    'addedDesc',
    'addedAsc',
    'createdDesc',
    'createdAsc',
  ];
  const TRI_OPTIONS: readonly TriFilter[] = ['any', 'only', 'exclude'];
  const DELETED_OPTIONS: readonly DeletedFilter[] = ['any', 'only', 'hide'];
  const ARCHIVE_STATUS_OPTIONS: readonly ArchiveStatusFilter[] = [
    'all',
    'deleted',
    'removed',
  ];
  const ARCHIVE_VIS_OPTIONS: readonly ArchiveVisibilityFilter[] = [
    'all',
    'public',
    'private',
  ];
  const LAYOUT_OPTIONS: readonly GridLayoutSetting[] = ['justified', 'square'];
  const CARD_INFO_OPTIONS: readonly CardInfoSetting[] = [
    'always',
    'hover',
    'hidden',
  ];

  // Debounced search text
  let searchInputEl = $state<HTMLInputElement | null>(null);
  let searchDraft = $state('');
  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  function clearSearchTimer() {
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
  }

  $effect(() => {
    const ext = app.filters.text;
    if (!searchTimer && ext !== searchDraft) {
      searchDraft = ext;
    }
  });

  function onSearchInput(ev: Event) {
    const val = (ev.currentTarget as HTMLInputElement).value;
    searchDraft = val;
    clearSearchTimer();
    searchTimer = setTimeout(() => {
      searchTimer = null;
      app.filters = { ...app.filters, text: val };
    }, 150);
  }

  // Debounced grid size slider
  let gridSizeDraft = $state(200);
  let gridSizeTimer: ReturnType<typeof setTimeout> | null = null;

  function clearGridSizeTimer() {
    if (gridSizeTimer) {
      clearTimeout(gridSizeTimer);
      gridSizeTimer = null;
    }
  }

  $effect(() => {
    const ext = app.settings.gridSize;
    if (!gridSizeTimer && ext !== gridSizeDraft) {
      gridSizeDraft = ext;
    }
  });

  function onGridSizeInput(ev: Event) {
    const val = Number((ev.currentTarget as HTMLInputElement).value);
    gridSizeDraft = val;
    clearGridSizeTimer();
    gridSizeTimer = setTimeout(() => {
      gridSizeTimer = null;
      void app.updateSettings({ gridSize: val });
    }, 150);
  }

  onDestroy(() => {
    clearSearchTimer();
    clearGridSizeTimer();
  });

  // Popovers (only one open at a time)
  type PopKind = 'filter' | 'sort' | 'display';
  let openPop = $state<PopKind | null>(null);
  let filterBtnEl = $state<HTMLButtonElement | null>(null);
  let sortBtnEl = $state<HTMLButtonElement | null>(null);
  let displayBtnEl = $state<HTMLButtonElement | null>(null);

  function togglePop(kind: PopKind) {
    openPop = openPop === kind ? null : kind;
    tagDropdownOpen = false;
    authorDropdownOpen = false;
  }

  function closePop(restoreFocus = false) {
    const prev = openPop;
    openPop = null;
    tagDropdownOpen = false;
    authorDropdownOpen = false;
    if (restoreFocus && prev) {
      const btn =
        prev === 'filter'
          ? filterBtnEl
          : prev === 'sort'
            ? sortBtnEl
            : displayBtnEl;
      btn?.focus();
    }
  }

  /** Keeps an open popover inside the viewport horizontally and vertically. */
  function clampPopover(node: HTMLElement) {
    const update = () => {
      node.style.transform = '';
      node.style.maxHeight = '';
      const rect = node.getBoundingClientRect();
      const pad = 16;
      let dx = 0;
      if (rect.left < pad) {
        dx = pad - rect.left;
      } else if (rect.right > window.innerWidth - pad) {
        dx = window.innerWidth - pad - rect.right;
      }
      if (dx !== 0) {
        node.style.transform = `translateX(${Math.round(dx)}px)`;
      }
      const availH = window.innerHeight - rect.top - pad;
      if (availH > 120 && rect.height > availH) {
        node.style.maxHeight = `${Math.floor(availH)}px`;
        node.style.overflowY = 'auto';
      } else {
        node.style.overflowY = '';
      }
    };
    requestAnimationFrame(update);
    window.addEventListener('resize', update);
    return {
      destroy() {
        window.removeEventListener('resize', update);
      },
    };
  }

  function selectKind(kind: ItemKind | 'all') {
    app.filters = {
      ...app.filters,
      kinds: kind === 'all' ? [] : [kind],
    };
  }

  function toggleRating(rating: RatingFilter) {
    const cur = app.filters.ratings;
    const next = cur.includes(rating)
      ? cur.filter((r) => r !== rating)
      : [...cur, rating];
    app.filters = { ...app.filters, ratings: next };
  }

  // Tag suggestions dropdown
  let tagInput = $state('');
  let tagDropdownOpen = $state(false);
  const tagSuggestions = $derived.by(() => {
    const q = tagInput.trim().toLowerCase();
    return app.allTags
      .filter(
        (entry) =>
          !app.filters.tags.includes(entry.tag) &&
          (!q || entry.tag.toLowerCase().includes(q)),
      )
      .slice(0, 12);
  });

  function pickTag(tag: string) {
    app.addTagFilter(tag);
    tagInput = '';
    tagDropdownOpen = false;
  }

  function onTagKeydown(ev: KeyboardEvent) {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      const first = tagSuggestions[0];
      if (first) {
        pickTag(first.tag);
      } else if (tagInput.trim()) {
        pickTag(tagInput.trim());
      }
    } else if (ev.key === 'Escape' && tagDropdownOpen) {
      ev.preventDefault();
      ev.stopPropagation();
      tagDropdownOpen = false;
    }
  }

  // Author suggestions dropdown
  let authorInput = $state('');
  let authorDropdownOpen = $state(false);
  const activeAuthor = $derived(
    app.filters.authorId
      ? (app.allAuthors.find((a) => a.userId === app.filters.authorId) ?? {
          userId: app.filters.authorId,
          name: app.filters.authorId,
          count: 0,
        })
      : null,
  );
  const authorSuggestions = $derived.by(() => {
    const q = authorInput.trim().toLowerCase();
    return app.allAuthors
      .filter(
        (a) =>
          !q ||
          a.name.toLowerCase().includes(q) ||
          a.userId.includes(q),
      )
      .slice(0, 12);
  });

  function pickAuthor(userId: string) {
    app.filters = { ...app.filters, authorId: userId };
    authorInput = '';
    authorDropdownOpen = false;
  }

  function clearAuthor() {
    app.filters = { ...app.filters, authorId: null };
  }

  const isArchiveView = $derived(app.view.kind === 'pixivBookmarks');
  const isAuthorView = $derived(app.view.kind === 'author');
  const AUTHOR_TABS: readonly AuthorTab[] = ['all', 'illust', 'manga'];
  const authorTabCounts = $derived.by(() => {
    const p = app.authorProfile;
    const illust = p?.illustIds.length ?? 0;
    const manga = p?.mangaIds.length ?? 0;
    return { all: illust + manga, illust, manga };
  });
  const pager = $derived(pagerItems(app.authorPage, app.authorPageCount));

  interface FilterChip {
    id: string;
    label: string;
    clear: () => void;
  }

  const activeChips = $derived.by((): FilterChip[] => {
    const chips: FilterChip[] = [];
    if (!isArchiveView) {
      const sortedRatings = [...app.filters.ratings].sort((a, b) => a - b);
      for (const r of sortedRatings) {
        chips.push({
          id: `rating:${r}`,
          label:
            r === 0
              ? app.tr('rating.notRated')
              : app.tr('rating.short', { count: r }),
          clear: () => toggleRating(r),
        });
      }
    }
    if (app.filters.ai !== 'any') {
      chips.push({
        id: `ai:${app.filters.ai}`,
        label: app.tr(`toolbar.ai.${app.filters.ai}`),
        clear: () => {
          app.filters = { ...app.filters, ai: 'any' };
        },
      });
    }
    if (app.filters.r18 !== 'any') {
      chips.push({
        id: `r18:${app.filters.r18}`,
        label: app.tr(`toolbar.r18.${app.filters.r18}`),
        clear: () => {
          app.filters = { ...app.filters, r18: 'any' };
        },
      });
    }
    if (!isArchiveView && app.filters.deleted !== 'any') {
      chips.push({
        id: `deleted:${app.filters.deleted}`,
        label: app.tr(`toolbar.deleted.${app.filters.deleted}`),
        clear: () => {
          app.filters = { ...app.filters, deleted: 'any' };
        },
      });
    }
    if (isArchiveView) {
      if (app.archiveFilters.status !== 'all') {
        chips.push({
          id: `archiveStatus:${app.archiveFilters.status}`,
          label:
            app.archiveFilters.status === 'deleted'
              ? app.tr('archive.filter.statusDeleted')
              : app.tr('archive.filter.statusRemoved'),
          clear: () => {
            app.archiveFilters = { ...app.archiveFilters, status: 'all' };
          },
        });
      }
      if (app.archiveFilters.visibility !== 'all') {
        chips.push({
          id: `archiveVis:${app.archiveFilters.visibility}`,
          label:
            app.archiveFilters.visibility === 'public'
              ? app.tr('archive.filter.visPublic')
              : app.tr('archive.filter.visPrivate'),
          clear: () => {
            app.archiveFilters = { ...app.archiveFilters, visibility: 'all' };
          },
        });
      }
    }
    for (const tag of app.filters.tags) {
      chips.push({
        id: `tag:${tag}`,
        label: app.tr('toolbar.chip.tag', { tag }),
        clear: () => app.removeTagFilter(tag),
      });
    }
    if (activeAuthor) {
      const name = activeAuthor.name || activeAuthor.userId;
      chips.push({
        id: `author:${activeAuthor.userId}`,
        label: app.tr('toolbar.chip.author', { name }),
        clear: clearAuthor,
      });
    }
    return chips;
  });

  function clearFacetFilters() {
    app.filters = {
      ...app.filters,
      ratings: [],
      tags: [],
      authorId: null,
      ai: 'any',
      r18: 'any',
      deleted: 'any',
    };
    app.archiveFilters = { ...DEFAULT_ARCHIVE_FILTERS };
    tagInput = '';
    authorInput = '';
    tagDropdownOpen = false;
    authorDropdownOpen = false;
  }

  async function toggleBlurR18() {
    await app.updateSettings({ blurR18: !app.settings.blurR18 });
  }

  function onWindowKeydown(ev: KeyboardEvent) {
    if (ev.key === 'Escape') {
      if (tagDropdownOpen || authorDropdownOpen) {
        tagDropdownOpen = false;
        authorDropdownOpen = false;
        return;
      }
      if (openPop) {
        ev.preventDefault();
        closePop(true);
        return;
      }
    }

    if (
      ev.key === '/' &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      !ev.altKey &&
      !isAuthorView &&
      !app.settingsOpen &&
      !app.hasOpenDialog &&
      !isRadialMenuOpen() &&
      !isPickerOpen() &&
      !isTypingTarget(document.activeElement)
    ) {
      ev.preventDefault();
      searchInputEl?.focus();
    }
  }
</script>

<svelte:window
  onclick={() => {
    if (openPop || tagDropdownOpen || authorDropdownOpen) {
      openPop = null;
      tagDropdownOpen = false;
      authorDropdownOpen = false;
    }
  }}
  onkeydown={onWindowKeydown}
/>

<header class="toolbar">
  <div class="tb-row">
    <div class="heading">
      {#if isAuthorView}
        <button
          type="button"
          class="tb-icon-btn back-btn"
          aria-label={app.tr('author.back')}
          title={app.tr('author.back')}
          onclick={() => app.closeAuthor()}
        >
          <Icon name="back" size={18} />
        </button>
      {/if}
      <h1 title={app.viewTitle}>{app.viewTitle}</h1>
      <span class="sub num">
        {app.tr('library.itemCount', {
          count: isAuthorView ? authorTabCounts.all : app.filteredItems.length,
        })}
      </span>
    </div>

    {#if !isAuthorView}
      <label class="search">
        <span class="visually-hidden">{app.tr('toolbar.searchAria')}</span>
        <Icon name="search" size={16} class="search-ic" />
        <input
          bind:this={searchInputEl}
          type="search"
          aria-label={app.tr('toolbar.searchAria')}
          placeholder={app.tr('toolbar.searchPlaceholder')}
          value={searchDraft}
          oninput={onSearchInput}
          autocomplete="off"
        />
      </label>
    {/if}

    <div class="tb-actions">
      <button
        type="button"
        class="tb-btn ghost"
        aria-pressed={app.selectMode}
        onclick={() => app.setSelectMode(!app.selectMode)}
      >
        <Icon name="selectMode" size={18} />
        <span class="btn-text">{app.tr('toolbar.selectMode')}</span>
      </button>

      <button
        type="button"
        class="tb-icon-btn lg"
        aria-pressed={app.settings.blurR18}
        aria-label={app.tr('toolbar.blurR18')}
        title={app.tr('toolbar.blurR18')}
        onclick={() => void toggleBlurR18()}
      >
        <Icon name="eyeOff" size={20} />
      </button>

      {#if showSync}
        <button
          type="button"
          class="tb-icon-btn lg"
          aria-label={syncRunning
            ? app.tr('settings.cloud.syncing')
            : app.tr('toolbar.syncNow')}
          title={syncTitle}
          aria-busy={syncRunning}
          disabled={syncRunning}
          onclick={syncNow}
        >
          <Icon name="sync" size={20} class={syncRunning ? 'sync-spin' : ''} />
        </button>
      {/if}
    </div>
  </div>

  {#if isAuthorView}
    <div class="tb-row author-row">
      <div class="seg" role="group" aria-label={app.tr('author.tabs')}>
        {#each AUTHOR_TABS as tab (tab)}
          <button
            type="button"
            aria-pressed={app.authorTab === tab}
            onclick={() => app.setAuthorTab(tab)}
          >
            {app.tr(`author.tab.${tab}`)}
            {#if app.authorProfile}
              <span class="tab-count num">{authorTabCounts[tab]}</span>
            {/if}
          </button>
        {/each}
      </div>

      {#if app.authorPageCount > 1}
        <nav class="pager" aria-label={app.tr('author.pages')}>
          <button
            type="button"
            class="tb-icon-btn"
            aria-label={app.tr('author.prevPage')}
            title={app.tr('author.prevPage')}
            disabled={app.authorPage <= 1}
            onclick={() => app.setAuthorPage(app.authorPage - 1)}
          >
            <Icon name="chevronLeft" size={16} />
          </button>
          {#each pager as page, idx (page ?? `gap-${idx}`)}
            {#if page === null}
              <span class="pager-gap" aria-hidden="true">…</span>
            {:else}
              <button
                type="button"
                class="pager-btn num"
                aria-current={page === app.authorPage ? 'page' : undefined}
                onclick={() => app.setAuthorPage(page)}
              >
                {page}
              </button>
            {/if}
          {/each}
          <button
            type="button"
            class="tb-icon-btn"
            aria-label={app.tr('author.nextPage')}
            title={app.tr('author.nextPage')}
            disabled={app.authorPage >= app.authorPageCount}
            onclick={() => app.setAuthorPage(app.authorPage + 1)}
          >
            <Icon name="chevronRight" size={16} />
          </button>
        </nav>
      {/if}
    </div>
  {:else}
    <div class="tb-row">
      <div class="seg" role="group" aria-label={app.tr('toolbar.kindGroup')}>
        <button
          type="button"
          aria-pressed={app.filters.kinds.length === 0}
          onclick={() => selectKind('all')}
        >
          {app.tr('toolbar.kind.all')}
        </button>
        {#each KINDS as kind (kind)}
          <button
            type="button"
            aria-pressed={app.filters.kinds.includes(kind)}
            onclick={() => selectKind(kind)}
          >
            {app.tr(`type.${kind}`)}
          </button>
        {/each}
      </div>

      <div class="spacer"></div>

      <!-- Filter popover -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="pop-wrap" onclick={(ev) => ev.stopPropagation()}>
        <button
          bind:this={filterBtnEl}
          type="button"
          class="tb-btn"
          aria-expanded={openPop === 'filter'}
          onclick={() => togglePop('filter')}
        >
          <Icon name="filter" size={16} />
          <span>{app.tr('toolbar.filter')}</span>
          {#if activeChips.length > 0}
            <span
              class="pop-badge num"
              aria-label={app.tr('toolbar.filterActive', {
                count: activeChips.length,
              })}
            >
              {activeChips.length}
            </span>
          {/if}
        </button>

        {#if openPop === 'filter'}
          <div
            class="popover"
            role="dialog"
            tabindex="-1"
            aria-label={app.tr('toolbar.filter')}
            use:clampPopover
            onclick={() => {
              tagDropdownOpen = false;
              authorDropdownOpen = false;
            }}
          >
            {#if !isArchiveView}
              <div class="pop-group">
                <div class="pop-label">{app.tr('toolbar.filter.rating')}</div>
                <div
                  class="chip-set"
                  role="group"
                  aria-label={app.tr('toolbar.rating.filter')}
                >
                  {#each RATING_FILTERS as rating (rating)}
                    {@const label =
                      rating === 0
                        ? app.tr('rating.notRated')
                        : app.tr('rating.short', { count: rating })}
                    {@const fullName =
                      rating === 0 ? undefined : app.tr(`rating.n${rating}`)}
                    <button
                      type="button"
                      class="toggle-chip"
                      aria-pressed={app.filters.ratings.includes(rating)}
                      aria-label={fullName}
                      title={fullName}
                      onclick={() => toggleRating(rating)}
                    >
                      {label}
                    </button>
                  {/each}
                </div>
              </div>
            {/if}

            <div class="pop-group">
              <div class="pop-label">{app.tr('toolbar.filter.ai')}</div>
              <div
                class="seg small"
                role="group"
                aria-label={app.tr('toolbar.filter.ai')}
              >
                {#each TRI_OPTIONS as opt (opt)}
                  <button
                    type="button"
                    aria-pressed={app.filters.ai === opt}
                    onclick={() => {
                      app.filters = { ...app.filters, ai: opt };
                    }}
                  >
                    {opt === 'any'
                      ? app.tr('toolbar.filter.any')
                      : app.tr(`toolbar.ai.${opt}`)}
                  </button>
                {/each}
              </div>
            </div>

            <div class="pop-group">
              <div class="pop-label">{app.tr('toolbar.filter.r18')}</div>
              <div
                class="seg small"
                role="group"
                aria-label={app.tr('toolbar.filter.r18')}
              >
                {#each TRI_OPTIONS as opt (opt)}
                  <button
                    type="button"
                    aria-pressed={app.filters.r18 === opt}
                    onclick={() => {
                      app.filters = { ...app.filters, r18: opt };
                    }}
                  >
                    {opt === 'any'
                      ? app.tr('toolbar.filter.any')
                      : app.tr(`toolbar.r18.${opt}`)}
                  </button>
                {/each}
              </div>
            </div>

            {#if !isArchiveView}
              <div class="pop-group">
                <div class="pop-label">{app.tr('toolbar.filter.deleted')}</div>
                <div
                  class="seg small"
                  role="group"
                  aria-label={app.tr('toolbar.filter.deleted')}
                >
                  {#each DELETED_OPTIONS as opt (opt)}
                    <button
                      type="button"
                      aria-pressed={app.filters.deleted === opt}
                      onclick={() => {
                        app.filters = { ...app.filters, deleted: opt };
                      }}
                    >
                      {opt === 'any'
                        ? app.tr('toolbar.filter.any')
                        : app.tr(`toolbar.deleted.${opt}`)}
                    </button>
                  {/each}
                </div>
              </div>
            {:else}
              <div class="pop-group">
                <div
                  class="seg small"
                  role="group"
                  aria-label={app.tr('archive.filter.statusAll')}
                >
                  {#each ARCHIVE_STATUS_OPTIONS as opt (opt)}
                    <button
                      type="button"
                      aria-pressed={app.archiveFilters.status === opt}
                      onclick={() => {
                        app.archiveFilters = {
                          ...app.archiveFilters,
                          status: opt,
                        };
                      }}
                    >
                      {opt === 'all'
                        ? app.tr('archive.filter.statusAll')
                        : opt === 'deleted'
                          ? app.tr('archive.filter.statusDeleted')
                          : app.tr('archive.filter.statusRemoved')}
                    </button>
                  {/each}
                </div>
              </div>

              <div class="pop-group">
                <div
                  class="seg small"
                  role="group"
                  aria-label={app.tr('archive.filter.visAll')}
                >
                  {#each ARCHIVE_VIS_OPTIONS as opt (opt)}
                    <button
                      type="button"
                      aria-pressed={app.archiveFilters.visibility === opt}
                      onclick={() => {
                        app.archiveFilters = {
                          ...app.archiveFilters,
                          visibility: opt,
                        };
                      }}
                    >
                      {opt === 'all'
                        ? app.tr('archive.filter.visAll')
                        : opt === 'public'
                          ? app.tr('archive.filter.visPublic')
                          : app.tr('archive.filter.visPrivate')}
                    </button>
                  {/each}
                </div>
              </div>
            {/if}

            <div class="pop-two">
              <!-- Tag filter -->
              <div class="pop-group">
                <label class="pop-label" for="tb-tag-input">
                  {app.tr('toolbar.filter.tags')}
                </label>
                <div class="combo" onclick={(ev) => ev.stopPropagation()}>
                  <input
                    id="tb-tag-input"
                    type="text"
                    class="field"
                    placeholder={app.tr('toolbar.tagsPlaceholder')}
                    bind:value={tagInput}
                    onfocus={() => {
                      tagDropdownOpen = true;
                      authorDropdownOpen = false;
                    }}
                    oninput={() => (tagDropdownOpen = true)}
                    onkeydown={onTagKeydown}
                    autocomplete="off"
                  />
                  {#if tagDropdownOpen && tagSuggestions.length > 0}
                    <div class="menu combo-list">
                      {#each tagSuggestions as entry (entry.tag)}
                        <button
                          type="button"
                          class="menu-item"
                          onclick={() => pickTag(entry.tag)}
                        >
                          <span class="menu-label">{entry.tag}</span>
                          <span class="menu-item-meta num">{entry.count}</span>
                        </button>
                      {/each}
                    </div>
                  {/if}
                </div>
              </div>

              <!-- Author filter -->
              <div class="pop-group">
                <label class="pop-label" for="tb-author-input">
                  {app.tr('toolbar.filter.author')}
                </label>
                <div class="combo" onclick={(ev) => ev.stopPropagation()}>
                  {#if activeAuthor}
                    <span class="active-author">
                      <span class="menu-label">
                        {activeAuthor.name || activeAuthor.userId}
                      </span>
                      <button
                        type="button"
                        class="icon-btn icon-btn-xs"
                        aria-label={app.tr('toolbar.clearAuthor')}
                        onclick={clearAuthor}
                      >
                        <Icon name="close" size={12} />
                      </button>
                    </span>
                  {:else}
                    <input
                      id="tb-author-input"
                      type="text"
                      class="field"
                      placeholder={app.tr('toolbar.authorPlaceholder')}
                      bind:value={authorInput}
                      onfocus={() => {
                        authorDropdownOpen = true;
                        tagDropdownOpen = false;
                      }}
                      oninput={() => (authorDropdownOpen = true)}
                      onkeydown={(ev) => {
                        if (ev.key === 'Enter' && authorSuggestions[0]) {
                          ev.preventDefault();
                          pickAuthor(authorSuggestions[0].userId);
                        } else if (ev.key === 'Escape' && authorDropdownOpen) {
                          ev.preventDefault();
                          ev.stopPropagation();
                          authorDropdownOpen = false;
                        }
                      }}
                      autocomplete="off"
                    />
                    {#if authorDropdownOpen && authorSuggestions.length > 0}
                      <div class="menu combo-list align-right">
                        {#each authorSuggestions as author (author.userId)}
                          <button
                            type="button"
                            class="menu-item"
                            onclick={() => pickAuthor(author.userId)}
                          >
                            <span class="menu-label">
                              {author.name || app.tr('unknownUser')}
                            </span>
                            <span class="menu-item-meta num">
                              {author.count}
                            </span>
                          </button>
                        {/each}
                      </div>
                    {/if}
                  {/if}
                </div>
              </div>
            </div>

            <div class="pop-foot">
              <button
                type="button"
                class="link-btn"
                disabled={activeChips.length === 0}
                onclick={clearFacetFilters}
              >
                {app.tr('toolbar.clearFilters')}
              </button>
              <span class="pop-match num">
                {app.tr('toolbar.filter.matchCount', {
                  count: app.filteredItems.length,
                })}
              </span>
            </div>
          </div>
        {/if}
      </div>

      <!-- Sort popover -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="pop-wrap" onclick={(ev) => ev.stopPropagation()}>
        <button
          bind:this={sortBtnEl}
          type="button"
          class="tb-btn"
          aria-expanded={openPop === 'sort'}
          aria-haspopup="menu"
          onclick={() => togglePop('sort')}
        >
          <Icon name="sort" size={16} />
          <span>{app.tr(`toolbar.sort.${app.sort}`)}</span>
        </button>

        {#if openPop === 'sort'}
          <div
            class="popover pop-menu"
            role="menu"
            aria-label={app.tr('toolbar.sort')}
            use:clampPopover
          >
            {#each SORTS as sortOpt (sortOpt)}
              <button
                type="button"
                class="pop-menu-item"
                role="menuitemradio"
                aria-checked={app.sort === sortOpt}
                onclick={() => {
                  app.sort = sortOpt;
                  closePop();
                }}
              >
                <span class="tick" aria-hidden="true">
                  {#if app.sort === sortOpt}
                    <Icon name="check" size={16} />
                  {/if}
                </span>
                <span>{app.tr(`toolbar.sort.${sortOpt}`)}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>

      <!-- Display popover -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="pop-wrap" onclick={(ev) => ev.stopPropagation()}>
        <button
          bind:this={displayBtnEl}
          type="button"
          class="tb-btn"
          aria-expanded={openPop === 'display'}
          onclick={() => togglePop('display')}
        >
          <Icon name="sliders" size={16} />
          <span class="btn-text">{app.tr('toolbar.display')}</span>
        </button>

        {#if openPop === 'display'}
          <div
            class="popover"
            role="dialog"
            aria-label={app.tr('toolbar.display')}
            use:clampPopover
          >
            <div class="pop-group">
              <label class="pop-label" for="tb-grid-size">
                <span>{app.tr('toolbar.gridSize')}</span>
                <span class="num">{gridSizeDraft} px</span>
              </label>
              <input
                id="tb-grid-size"
                type="range"
                min={GRID_SIZE_MIN}
                max={GRID_SIZE_MAX}
                step={10}
                value={gridSizeDraft}
                oninput={onGridSizeInput}
              />
            </div>

            <div class="pop-group">
              <div class="pop-label">{app.tr('toolbar.layout')}</div>
              <div
                class="seg small"
                role="group"
                aria-label={app.tr('toolbar.layout')}
              >
                {#each LAYOUT_OPTIONS as layout (layout)}
                  <button
                    type="button"
                    aria-pressed={app.settings.gridLayout === layout}
                    onclick={() => void app.updateSettings({ gridLayout: layout })}
                  >
                    {app.tr(`toolbar.layout.${layout}`)}
                  </button>
                {/each}
              </div>
            </div>

            <div class="pop-group">
              <div class="pop-label">{app.tr('toolbar.cardInfo')}</div>
              <div
                class="seg small"
                role="group"
                aria-label={app.tr('toolbar.cardInfo')}
              >
                {#each CARD_INFO_OPTIONS as info (info)}
                  <button
                    type="button"
                    aria-pressed={app.settings.cardInfo === info}
                    onclick={() => void app.updateSettings({ cardInfo: info })}
                  >
                    {app.tr(`toolbar.cardInfo.${info}`)}
                  </button>
                {/each}
              </div>
            </div>
          </div>
        {/if}
      </div>
    </div>

    {#if activeChips.length > 0}
      <div class="chips">
        {#each activeChips as chip (chip.id)}
          <button
            type="button"
            class="chip"
            aria-label={app.tr('toolbar.chip.remove', { label: chip.label })}
            onclick={chip.clear}
          >
            <span>{chip.label}</span>
            <Icon name="close" size={13} />
          </button>
        {/each}
        <button type="button" class="link-btn" onclick={clearFacetFilters}>
          {app.tr('toolbar.clearFilters')}
        </button>
      </div>
    {/if}
  {/if}
</header>

<style>
  .toolbar :global(.sync-spin) {
    animation: spin 1s linear infinite;
  }

  @media (prefers-reduced-motion: reduce) {
    .toolbar :global(.sync-spin) {
      animation: none;
    }
  }

  .num {
    font-variant-numeric: tabular-nums;
  }

  .toolbar {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 24px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-canvas);
  }

  .tb-row {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .heading {
    display: flex;
    align-items: baseline;
    gap: 10px;
    min-width: 0;
    margin-right: 8px;
  }

  .heading h1 {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
    line-height: 28px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    text-wrap: balance;
  }

  .heading .sub {
    color: var(--text-3);
    font-size: 13px;
    white-space: nowrap;
  }

  .back-btn {
    align-self: center;
    margin-right: -4px;
  }

  .search {
    flex: 1 1 260px;
    max-width: 520px;
    position: relative;
    display: flex;
    align-items: center;
  }

  .search :global(.search-ic) {
    position: absolute;
    left: 12px;
    color: var(--text-3);
    pointer-events: none;
  }

  .search input {
    width: 100%;
    height: 38px;
    padding: 0 12px 0 38px;
    border-radius: var(--radius-full);
    border: 1px solid transparent;
    background: var(--fill);
    color: var(--text-1);
    outline: none;
    transition:
      background-color var(--dur-fast) var(--ease-standard),
      border-color var(--dur-fast) var(--ease-standard),
      box-shadow var(--dur-fast) var(--ease-standard);
  }

  .search input::placeholder {
    color: var(--text-3);
  }

  .search input:hover {
    background: var(--fill-hover);
  }

  .search input:focus {
    background: var(--bg-canvas);
    border-color: var(--color-brand);
    box-shadow: var(--focus-ring);
  }

  .tb-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-left: auto;
  }

  .tb-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 34px;
    padding: 0 14px;
    border-radius: var(--radius-full);
    border: 1px solid var(--border-strong);
    background: transparent;
    color: var(--text-1);
    font-size: 14px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    user-select: none;
    transition:
      background-color var(--dur-fast) var(--ease-standard),
      border-color var(--dur-fast) var(--ease-standard),
      color var(--dur-fast) var(--ease-standard);
  }

  .tb-btn:hover:not(:disabled) {
    background: var(--fill-hover);
  }

  .tb-btn[aria-pressed='true'],
  .tb-btn[aria-expanded='true'] {
    background: var(--color-brand-tint);
    border-color: transparent;
    color: var(--color-brand);
  }

  .tb-btn.ghost {
    border-color: transparent;
  }

  .pop-badge {
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: var(--radius-full);
    background: var(--color-brand);
    color: var(--color-on-brand);
    font-size: 11px;
    font-weight: 700;
    display: inline-grid;
    place-items: center;
  }

  .tb-icon-btn {
    width: 32px;
    height: 32px;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--text-3);
    flex: none;
    cursor: pointer;
    transition:
      background-color var(--dur-fast) var(--ease-standard),
      color var(--dur-fast) var(--ease-standard);
  }

  .tb-icon-btn:hover:not(:disabled) {
    background: var(--fill-hover);
    color: var(--text-1);
  }

  .tb-icon-btn[aria-pressed='true'] {
    background: var(--color-brand-tint);
    color: var(--color-brand);
  }

  .tb-icon-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .tb-icon-btn.lg {
    width: 38px;
    height: 38px;
  }

  .seg {
    display: inline-flex;
    padding: 3px;
    gap: 2px;
    border-radius: var(--radius-full);
    background: var(--fill);
    flex-wrap: wrap;
  }

  .seg button {
    min-height: 30px;
    padding: 0 14px;
    border: 0;
    border-radius: var(--radius-full);
    background: transparent;
    color: var(--text-2);
    font-size: 14px;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color var(--dur-fast) var(--ease-standard),
      color var(--dur-fast) var(--ease-standard);
  }

  .seg button:hover {
    color: var(--text-1);
  }

  .seg button[aria-pressed='true'] {
    background: var(--bg-raised);
    color: var(--text-1);
    font-weight: 600;
    box-shadow:
      0 1px 2px rgba(0, 0, 0, 0.12),
      0 0 0 1px var(--border);
  }

  .seg.small button {
    min-height: 28px;
    padding: 0 12px;
    font-size: 13px;
  }

  .spacer {
    flex: 1;
  }

  /* Active filter chips (Row 3) */
  .chips {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 28px;
    padding: 0 8px 0 12px;
    border-radius: var(--radius-full);
    background: var(--color-brand-tint);
    color: var(--color-brand);
    border: 0;
    font-size: 13px;
    cursor: pointer;
    transition: background-color var(--dur-fast) var(--ease-standard);
  }

  .chip:hover {
    background: var(--color-brand-tint-strong);
  }

  .link-btn {
    border: 0;
    background: transparent;
    color: var(--color-brand);
    padding: 4px 6px;
    font-size: 13px;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .link-btn:hover:not(:disabled) {
    text-decoration: underline;
  }

  .link-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }

  /* Popovers */
  .pop-wrap {
    position: relative;
  }

  .popover {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    z-index: 30;
    width: 340px;
    max-width: calc(100vw - 32px);
    background: var(--bg-raised);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-pop);
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .popover.pop-menu {
    width: 240px;
    padding: 6px;
    gap: 0;
  }

  .pop-group {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .pop-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-3);
    display: flex;
    justify-content: space-between;
  }

  .chip-set {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .toggle-chip {
    height: 30px;
    padding: 0 12px;
    border-radius: var(--radius-full);
    border: 1px solid var(--border-strong);
    background: transparent;
    color: var(--text-2);
    font-size: 13px;
    cursor: pointer;
    transition:
      background-color var(--dur-fast) var(--ease-standard),
      border-color var(--dur-fast) var(--ease-standard),
      color var(--dur-fast) var(--ease-standard);
  }

  .toggle-chip:hover {
    background: var(--fill-hover);
    color: var(--text-1);
  }

  .toggle-chip[aria-pressed='true'] {
    background: var(--color-brand);
    border-color: var(--color-brand);
    color: var(--color-on-brand);
    font-weight: 600;
  }

  .field {
    height: 34px;
    width: 100%;
    padding: 0 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--bg-canvas);
    color: var(--text-1);
    font-size: 13px;
    outline: none;
  }

  .field::placeholder {
    color: var(--text-3);
  }

  .field:focus {
    border-color: var(--color-brand);
    box-shadow: var(--focus-ring);
  }

  .pop-two {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .pop-foot {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }

  .pop-match {
    font-size: 13px;
    color: var(--text-3);
  }

  .pop-menu-item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 36px;
    padding: 0 10px;
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    text-align: left;
    color: var(--text-1);
    font-size: 14px;
    cursor: pointer;
  }

  .pop-menu-item:hover {
    background: var(--fill-hover);
  }

  .pop-menu-item .tick {
    width: 16px;
    display: inline-grid;
    place-items: center;
    color: var(--color-brand);
    flex: none;
  }

  input[type='range'] {
    width: 100%;
    accent-color: var(--color-brand);
  }

  .combo {
    position: relative;
  }

  .combo-list {
    left: 0;
    top: calc(100% + 4px);
    min-width: 180px;
    max-width: 260px;
    max-height: 220px;
  }

  .combo-list.align-right {
    left: auto;
    right: 0;
  }

  .active-author {
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    height: 34px;
    width: 100%;
    padding: 0 4px 0 10px;
    border-radius: var(--radius-md);
    background: var(--color-brand-tint);
    color: var(--color-brand);
    font-size: 13px;
    font-weight: 600;
  }

  .active-author .icon-btn {
    color: inherit;
  }

  /* Author view row & pager */
  .author-row {
    justify-content: space-between;
  }

  .tab-count {
    margin-left: 6px;
    font-weight: 400;
    opacity: 0.75;
  }

  .pager {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .pager-btn {
    min-width: 32px;
    height: 32px;
    padding: 0 8px;
    border: 0;
    border-radius: var(--radius-full);
    background: transparent;
    color: var(--text-2);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }

  .pager-btn:hover {
    color: var(--text-1);
    background: var(--fill-hover);
  }

  .pager-btn[aria-current='page'] {
    background: var(--text-1);
    color: var(--bg-canvas);
  }

  .pager-gap {
    min-width: 20px;
    text-align: center;
    color: var(--text-3);
  }

  @media (max-width: 760px) {
    .toolbar {
      padding: 10px 16px;
    }

    .search {
      order: 5;
      flex-basis: 100%;
      max-width: none;
    }

    .tb-actions .btn-text {
      display: none;
    }
  }
</style>
