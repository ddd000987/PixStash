<script lang="ts">
  import { liveQuery } from 'dexie';
  import { db } from '../../lib/db';
  import { resolveLanguage, setLanguage, t, type Language } from '../../lib/i18n';
  import {
    getSettings,
    onSettingsChanged,
    setSettings,
    type LanguageSetting,
  } from '../../lib/settings';
  import type { Item } from '../../lib/types';

  const initialLang = resolveLanguage('auto');
  setLanguage(initialLang);

  let items = $state<Item[]>([]);
  let languageSetting = $state<LanguageSetting>('auto');
  let activeLang = $state<Language>(initialLang);

  function tr(key: string, params?: Record<string, string | number>): string {
    void activeLang;
    return t(key, params);
  }

  function applyLanguageSetting(setting: LanguageSetting) {
    languageSetting = setting;
    const resolved = resolveLanguage(setting);
    setLanguage(resolved);
    activeLang = resolved;
  }

  $effect(() => {
    document.title = tr('library.title');
    document.documentElement.lang = activeLang;
  });

  $effect(() => {
    let active = true;
    void getSettings().then((s) => {
      if (active) applyLanguageSetting(s.language);
    });
    const unsub = onSettingsChanged((s) => {
      applyLanguageSetting(s.language);
    });
    return () => {
      active = false;
      unsub();
    };
  });

  $effect(() => {
    const subscription = liveQuery(() =>
      db.items.orderBy('addedAt').reverse().toArray(),
    ).subscribe({
      next: (rows) => {
        items = rows;
      },
      error: (err) => {
        console.error('Failed to query items:', err);
      },
    });
    return () => {
      subscription.unsubscribe();
    };
  });

  async function onLanguageChange(ev: Event) {
    const next = (ev.currentTarget as HTMLSelectElement).value as LanguageSetting;
    applyLanguageSetting(next);
    await setSettings({ language: next });
  }

  function itemHref(item: Item): string {
    if (item.type === 'user') {
      return `https://www.pixiv.net/users/${item.pixivId}`;
    }
    return `https://www.pixiv.net/artworks/${item.pixivId}`;
  }

  function itemThumb(item: Item): string {
    if (item.type === 'user') return item.snapshot.avatarUrl;
    return item.snapshot.thumbUrl;
  }

  function itemTitle(item: Item): string {
    if (item.type === 'user') return item.snapshot.name || tr('untitled');
    return item.snapshot.title || tr('untitled');
  }

  function itemAuthor(item: Item): string {
    if (item.type === 'user') return '';
    return item.snapshot.userName;
  }
</script>

<div class="page">
  <header class="header">
    <div class="header-left">
      <h1>{tr('library.title')}</h1>
      <span class="count">{tr('library.itemCount', { count: items.length })}</span>
    </div>
    <label class="lang-control">
      <span>{tr('library.language')}</span>
      <select value={languageSetting} onchange={onLanguageChange}>
        <option value="auto">{tr('language.auto')}</option>
        <option value="en">{tr('language.en')}</option>
        <option value="zh-TW">{tr('language.zh-TW')}</option>
      </select>
    </label>
  </header>

  <main class="main">
    {#if items.length === 0}
      <p class="empty">{tr('library.empty')}</p>
    {:else}
      <div class="grid">
        {#each items as item (item.key)}
          <a
            class="card"
            href={itemHref(item)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <div class="thumb-wrap">
              {#if itemThumb(item)}
                <img
                  class="thumb"
                  src={itemThumb(item)}
                  alt={itemTitle(item)}
                  loading="lazy"
                />
              {:else}
                <div class="thumb-placeholder"></div>
              {/if}
              <span class="badge type-badge">{tr(`type.${item.type}`)}</span>
              {#if item.type === 'image'}
                <span class="badge page-badge">p{item.page + 1}</span>
              {/if}
            </div>
            <div class="meta">
              <div class="title" title={itemTitle(item)}>{itemTitle(item)}</div>
              {#if itemAuthor(item)}
                <div class="author" title={itemAuthor(item)}>{itemAuthor(item)}</div>
              {/if}
            </div>
          </a>
        {/each}
      </div>
    {/if}
  </main>
</div>

<style>
  :global(:root) {
    --bg: #f6f7f9;
    --surface: #ffffff;
    --surface-muted: #e5e7eb;
    --text: #111827;
    --text-muted: #6b7280;
    --border: #e5e7eb;
    --accent: #2563eb;
    --badge-bg: rgba(17, 24, 39, 0.78);
    --badge-text: #ffffff;
    --shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  }

  @media (prefers-color-scheme: dark) {
    :global(:root) {
      --bg: #111318;
      --surface: #1b1f27;
      --surface-muted: #2a303c;
      --text: #f3f4f6;
      --text-muted: #9ca3af;
      --border: #2d3340;
      --accent: #60a5fa;
      --badge-bg: rgba(0, 0, 0, 0.76);
      --badge-text: #f9fafb;
      --shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
    }
  }

  :global(*),
  :global(*::before),
  :global(*::after) {
    box-sizing: border-box;
  }

  :global(body) {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto,
      sans-serif;
    line-height: 1.4;
  }

  .page {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }

  .header {
    position: sticky;
    top: 0;
    z-index: 10;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
  }

  .header-left {
    display: flex;
    align-items: baseline;
    gap: 12px;
    min-width: 0;
  }

  h1 {
    margin: 0;
    font-size: 18px;
    font-weight: 600;
  }

  .count {
    font-size: 13px;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .lang-control {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--text-muted);
  }

  select {
    font: inherit;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 4px 8px;
  }

  .main {
    flex: 1;
    padding: 16px;
    width: 100%;
    max-width: 1440px;
    margin: 0 auto;
  }

  .empty {
    text-align: center;
    color: var(--text-muted);
    margin: 64px auto;
    max-width: 420px;
    font-size: 14px;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(156px, 1fr));
    gap: 12px;
  }

  .card {
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    overflow: hidden;
    text-decoration: none;
    color: inherit;
    box-shadow: var(--shadow);
    transition: transform 120ms ease, border-color 120ms ease;
  }

  .card:hover {
    transform: translateY(-2px);
    border-color: var(--accent);
  }

  .thumb-wrap {
    position: relative;
    aspect-ratio: 1 / 1;
    background: var(--surface-muted);
    overflow: hidden;
  }

  .thumb {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .thumb-placeholder {
    width: 100%;
    height: 100%;
  }

  .badge {
    position: absolute;
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 600;
    background: var(--badge-bg);
    color: var(--badge-text);
    line-height: 1.3;
  }

  .type-badge {
    top: 6px;
    left: 6px;
  }

  .page-badge {
    top: 6px;
    right: 6px;
  }

  .meta {
    padding: 8px 10px 10px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .title {
    font-size: 13px;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .author {
    font-size: 12px;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
