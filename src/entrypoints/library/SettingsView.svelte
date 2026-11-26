<script lang="ts">
  import { db } from '../../lib/db';
  import {
    conflictsWithPbd,
    hotkeyFromEvent,
    parseHotkey,
  } from '../../lib/hotkey';
  import {
    DEFAULT_SETTINGS,
    type HotkeySettings,
    type LanguageSetting,
  } from '../../lib/settings';
  import { formatBytes } from './helpers';
  import Icon from './Icon.svelte';
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();

  type EditableHotkey = keyof HotkeySettings;
  const HOTKEY_ACTIONS: EditableHotkey[] = [
    'stash',
    'stashWithPicker',
    'stashWork',
    'stashUser',
  ];

  let recordingAction = $state<EditableHotkey | null>(null);
  let hotkeyErrors = $state<Partial<Record<EditableHotkey, string>>>({});
  let libraryImportInputEl = $state<HTMLInputElement | null>(null);
  let partImportInputEl = $state<HTMLInputElement | null>(null);

  // Thumbnail storage usage
  let thumbCount = $state(0);
  let thumbBytes = $state(0);
  let totalUsageBytes = $state<number | null>(null);
  let pendingThumbs = $state(0);
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  async function computeStorageUsage() {
    let count = 0;
    let bytes = 0;
    try {
      await db.thumbs.each((row) => {
        count += 1;
        bytes += row.blob?.size ?? 0;
      });
    } catch (err) {
      console.error('Failed to compute thumb usage:', err);
    }
    thumbCount = count;
    thumbBytes = bytes;

    try {
      if (navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        totalUsageBytes = typeof est.usage === 'number' ? est.usage : null;
      }
    } catch {
      totalUsageBytes = null;
    }
  }

  // Recompute usage whenever thumbKeys change
  $effect(() => {
    void app.thumbKeys;
    void computeStorageUsage();
  });

  function stopPolling() {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  async function checkQueueStatus() {
    const res = await app.runRequest({ type: 'getThumbQueueStatus' });
    if (res) {
      pendingThumbs = res.pending;
      if (res.pending <= 0) {
        stopPolling();
      }
    } else {
      stopPolling();
    }
  }

  function startPolling() {
    if (pollTimer !== null) return;
    pollTimer = setInterval(() => {
      void checkQueueStatus();
    }, 1000);
  }

  // Check if a thumbnail download is already running when opening settings
  $effect(() => {
    void checkQueueStatus().then(() => {
      if (pendingThumbs > 0) startPolling();
    });
    return () => {
      stopPolling();
    };
  });

  function canonicalizeHotkey(hk: string): string {
    const p = parseHotkey(hk);
    if (!p) return hk.trim().toLowerCase();
    return `${p.ctrl ? 'C' : ''}${p.alt ? 'A' : ''}${p.shift ? 'S' : ''}${p.meta ? 'M' : ''}:${p.code}`;
  }

  // Hotkey recording listener
  $effect(() => {
    const action = recordingAction;
    if (!action) return;

    const onKeyDown = (ev: KeyboardEvent) => {
      ev.preventDefault();
      ev.stopPropagation();

      if (ev.code === 'Escape') {
        recordingAction = null;
        return;
      }

      const nextKey = hotkeyFromEvent(ev);
      if (!nextKey) return;

      const nextCanon = canonicalizeHotkey(nextKey);
      const duplicate = HOTKEY_ACTIONS.some(
        (other) =>
          other !== action &&
          canonicalizeHotkey(app.settings.hotkeys[other]) === nextCanon,
      );

      if (duplicate) {
        hotkeyErrors = {
          ...hotkeyErrors,
          [action]: app.tr('settings.hotkey.duplicate'),
        };
        recordingAction = null;
        return;
      }

      const cleared = { ...hotkeyErrors };
      delete cleared[action];
      hotkeyErrors = cleared;
      recordingAction = null;

      void app.updateSettings({
        hotkeys: { [action]: nextKey },
      });
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  });

  async function resetHotkey(action: EditableHotkey) {
    const def = DEFAULT_SETTINGS.hotkeys[action];
    const defCanon = canonicalizeHotkey(def);
    const duplicate = HOTKEY_ACTIONS.some(
      (other) =>
        other !== action &&
        canonicalizeHotkey(app.settings.hotkeys[other]) === defCanon,
    );
    if (duplicate) {
      hotkeyErrors = {
        ...hotkeyErrors,
        [action]: app.tr('settings.hotkey.duplicate'),
      };
      return;
    }
    const cleared = { ...hotkeyErrors };
    delete cleared[action];
    hotkeyErrors = cleared;
    await app.updateSettings({ hotkeys: { [action]: def } });
  }

  async function downloadMissing() {
    const res = await app.runRequest({ type: 'cacheMissingThumbs' });
    if (!res) return;
    if (res.queued === 0) {
      app.pushToast(app.tr('settings.thumbs.noneMissing'));
      pendingThumbs = 0;
    } else {
      pendingThumbs = res.queued;
      app.pushToast(
        app.tr('settings.thumbs.downloadQueued', { count: res.queued }),
      );
      startPolling();
    }
  }

  async function clearCache() {
    const ok = await app.confirm({
      title: app.tr('settings.thumbs.confirmClearTitle'),
      body: app.tr('settings.thumbs.confirmClearBody'),
      confirmLabel: app.tr('dialog.confirm'),
      danger: true,
    });
    if (!ok) return;
    const res = await app.runRequest({ type: 'clearThumbCache' });
    if (res) {
      app.pushToast(app.tr('settings.thumbs.cleared', { count: res.removed }));
      void computeStorageUsage();
    }
  }

  async function onRequestGapChange(ev: Event) {
    const raw = Number((ev.currentTarget as HTMLInputElement).value);
    const clamped = Number.isFinite(raw)
      ? Math.min(10000, Math.max(200, Math.round(raw)))
      : DEFAULT_SETTINGS.requestGapMs;
    (ev.currentTarget as HTMLInputElement).value = String(clamped);
    await app.updateSettings({ requestGapMs: clamped });
  }

  function onLibraryImportFileChange(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      app.openLibraryImport(file);
    }
  }

  function onPartImportFileChange(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      app.openPartImport(file);
    }
  }
</script>

<div class="settings-page">
  <header class="page-header settings-header">
    <button
      type="button"
      class="icon-btn"
      aria-label={app.tr('settings.back')}
      title={app.tr('settings.back')}
      onclick={() => app.closeSettings()}
    >
      <Icon name="back" size={20} />
    </button>
    <h2 class="page-title">{app.tr('settings.title')}</h2>
  </header>

  <div class="settings-scroll">
    <div class="settings-content">
      <!-- Language -->
      <section class="card-section">
        <h3 class="card-title">{app.tr('settings.section.language')}</h3>
        <div class="row">
          <label for="setting-lang">{app.tr('library.language')}</label>
          <select
            id="setting-lang"
            class="select select-sm"
            value={app.settings.language}
            onchange={(ev) =>
              void app.updateSettings({
                language: (ev.currentTarget as HTMLSelectElement)
                  .value as LanguageSetting,
              })}
          >
            <option value="auto">{app.tr('language.auto')}</option>
            <option value="en">{app.tr('language.en')}</option>
            <option value="zh-TW">{app.tr('language.zh-TW')}</option>
          </select>
        </div>
      </section>

      <!-- Hotkeys -->
      <section class="card-section">
        <h3 class="card-title">{app.tr('settings.section.hotkeys')}</h3>
        <div class="list">
          {#each HOTKEY_ACTIONS as action (action)}
            {@const current = app.settings.hotkeys[action]}
            {@const isRecording = recordingAction === action}
            {@const pbdWarn = conflictsWithPbd(current)}
            <div class="row hotkey-row">
              <div class="row-info">
                <span>{app.tr(`settings.hotkey.${action}`)}</span>
                {#if hotkeyErrors[action]}
                  <span class="inline-error">{hotkeyErrors[action]}</span>
                {:else if pbdWarn}
                  <span class="inline-warn">
                    {app.tr('settings.hotkey.pbdWarning')}
                  </span>
                {/if}
              </div>

              <div class="row-controls">
                <kbd class="kbd" class:recording={isRecording}>
                  {isRecording ? app.tr('settings.hotkey.recording') : current}
                </kbd>
                <button
                  type="button"
                  class="btn btn-xs"
                  aria-pressed={isRecording}
                  onclick={() => {
                    recordingAction = isRecording ? null : action;
                  }}
                >
                  {app.tr('settings.hotkey.change')}
                </button>
                <button
                  type="button"
                  class="btn btn-xs"
                  disabled={current === DEFAULT_SETTINGS.hotkeys[action]}
                  onclick={() => void resetHotkey(action)}
                >
                  {app.tr('settings.hotkey.reset')}
                </button>
              </div>
            </div>
          {/each}
        </div>
      </section>

      <!-- Thumbnails -->
      <section class="card-section">
        <h3 class="card-title">{app.tr('settings.section.thumbnails')}</h3>
        <label class="row toggle-row">
          <span>{app.tr('settings.thumbs.cacheLocally')}</span>
          <input
            type="checkbox"
            class="switch"
            checked={app.settings.cacheThumbnails}
            onchange={(ev) =>
              void app.updateSettings({
                cacheThumbnails: (ev.currentTarget as HTMLInputElement).checked,
              })}
          />
        </label>

        <div class="usage-info">
          <div>
            {app.tr('settings.thumbs.usage', {
              count: thumbCount,
              size: formatBytes(thumbBytes),
            })}
          </div>
          {#if totalUsageBytes !== null}
            <div class="hint">
              {app.tr('settings.thumbs.totalStorage', {
                size: formatBytes(totalUsageBytes),
              })}
            </div>
          {/if}
        </div>

        <div class="btn-row">
          <button
            type="button"
            class="btn btn-sm"
            disabled={pendingThumbs > 0}
            onclick={() => void downloadMissing()}
          >
            {#if pendingThumbs > 0}
              <span class="spinner" aria-hidden="true"></span>
              {app.tr('settings.thumbs.downloading', { pending: pendingThumbs })}
            {:else}
              {app.tr('settings.thumbs.downloadMissing')}
            {/if}
          </button>

          <button
            type="button"
            class="btn btn-sm btn-danger-soft"
            disabled={thumbCount === 0}
            onclick={() => void clearCache()}
          >
            {app.tr('settings.thumbs.clearCache')}
          </button>
        </div>
      </section>

      <!-- Pixiv requests -->
      <section class="card-section">
        <h3 class="card-title">{app.tr('settings.section.pixivRequests')}</h3>
        <div class="row">
          <div class="row-info">
            <label for="setting-gap">{app.tr('settings.requestGap')}</label>
            <span class="hint">{app.tr('settings.requestGapHint')}</span>
          </div>
          <input
            id="setting-gap"
            type="number"
            class="input input-sm num-input"
            min="200"
            max="10000"
            step="100"
            value={app.settings.requestGapMs}
            onchange={onRequestGapChange}
          />
        </div>
      </section>

      <!-- Pixiv pages -->
      <section class="card-section">
        <h3 class="card-title">{app.tr('settings.section.pixivPages')}</h3>
        <div class="list">
          <label class="row toggle-row">
            <span>{app.tr('settings.showStashedMarkers')}</span>
            <input
              type="checkbox"
              class="switch"
              checked={app.settings.showStashedMarkers}
              onchange={(ev) =>
                void app.updateSettings({
                  showStashedMarkers: (ev.currentTarget as HTMLInputElement).checked,
                })}
            />
          </label>
          <label class="row toggle-row">
            <span>{app.tr('settings.showPbdBadge')}</span>
            <input
              type="checkbox"
              class="switch"
              checked={app.settings.showPbdBadge}
              onchange={(ev) =>
                void app.updateSettings({
                  showPbdBadge: (ev.currentTarget as HTMLInputElement).checked,
                })}
            />
          </label>
          <label class="row toggle-row">
            <span>{app.tr('settings.showLibraryButton')}</span>
            <input
              type="checkbox"
              class="switch"
              checked={app.settings.showLibraryButton}
              onchange={(ev) =>
                void app.updateSettings({
                  showLibraryButton: (ev.currentTarget as HTMLInputElement).checked,
                })}
            />
          </label>
          <label class="row toggle-row">
            <span>{app.tr('settings.showImageStashButtons')}</span>
            <input
              type="checkbox"
              class="switch"
              checked={app.settings.showImageStashButtons}
              onchange={(ev) =>
                void app.updateSettings({
                  showImageStashButtons: (ev.currentTarget as HTMLInputElement).checked,
                })}
            />
          </label>
          <label class="row toggle-row">
            <span>{app.tr('settings.showThumbStashButton')}</span>
            <input
              type="checkbox"
              class="switch"
              checked={app.settings.showThumbStashButton}
              onchange={(ev) =>
                void app.updateSettings({
                  showThumbStashButton: (ev.currentTarget as HTMLInputElement).checked,
                })}
            />
          </label>
          <label class="row toggle-row">
            <span>{app.tr('settings.showAuthorStashButton')}</span>
            <input
              type="checkbox"
              class="switch"
              checked={app.settings.showAuthorStashButton}
              onchange={(ev) =>
                void app.updateSettings({
                  showAuthorStashButton: (ev.currentTarget as HTMLInputElement).checked,
                })}
            />
          </label>
        </div>
      </section>

      <!-- Library -->
      <section class="card-section">
        <h3 class="card-title">{app.tr('settings.section.library')}</h3>
        <div class="list">
          <label class="row toggle-row">
            <span>{app.tr('settings.blurR18')}</span>
            <input
              type="checkbox"
              class="switch"
              checked={app.settings.blurR18}
              onchange={(ev) =>
                void app.updateSettings({
                  blurR18: (ev.currentTarget as HTMLInputElement).checked,
                })}
            />
          </label>
          <label class="row toggle-row">
            <span>{app.tr('settings.previewOnHover')}</span>
            <input
              type="checkbox"
              class="switch"
              checked={app.settings.previewOnHover}
              onchange={(ev) =>
                void app.updateSettings({
                  previewOnHover: (ev.currentTarget as HTMLInputElement).checked,
                })}
            />
          </label>
        </div>
      </section>

      <!-- Backup -->
      <section class="card-section">
        <h3 class="card-title">{app.tr('settings.section.backup')}</h3>
        <div class="btn-row">
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => app.openExport({ type: 'all' }, app.tr('export.scope.all'))}
          >
            {app.tr('settings.backup.exportLibrary')}
          </button>
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => libraryImportInputEl?.click()}
          >
            <Icon name="import" />
            {app.tr('settings.backup.importLibrary')}
          </button>
          <input
            bind:this={libraryImportInputEl}
            type="file"
            accept=".json,.zip,application/json,application/zip"
            hidden
            onchange={onLibraryImportFileChange}
          />
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => partImportInputEl?.click()}
          >
            <Icon name="import" />
            {app.tr('settings.backup.importPart')}
          </button>
          <input
            bind:this={partImportInputEl}
            type="file"
            accept=".json,.zip,application/json,application/zip"
            hidden
            onchange={onPartImportFileChange}
          />
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => app.openLinkImport()}
          >
            <Icon name="link" />
            {app.tr('settings.backup.importLink')}
          </button>
        </div>
      </section>
    </div>
  </div>
</div>

<style>
  .settings-page {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
    background: var(--bg-canvas);
  }

  .settings-header {
    padding-left: 12px;
    border-bottom: 1px solid var(--border);
  }

  .settings-scroll {
    flex: 1;
    overflow-y: auto;
  }

  .settings-content {
    max-width: 720px;
    padding: 24px 24px 64px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .card-section {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 20px 24px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-canvas);
  }

  .card-title {
    font-size: 16px;
    font-weight: 700;
    line-height: 24px;
  }

  .list {
    display: flex;
    flex-direction: column;
  }

  .list > .row + .row {
    border-top: 1px solid var(--border);
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    min-height: 44px;
    font-size: 14px;
  }

  .hotkey-row {
    flex-wrap: wrap;
    padding: 8px 0;
  }

  .toggle-row {
    cursor: pointer;
  }

  .row-info {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }

  .row-controls {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .hint {
    font-size: 12px;
    line-height: 20px;
    color: var(--text-3);
  }

  .inline-warn {
    font-size: 12px;
    line-height: 20px;
    color: var(--color-warning);
  }

  .num-input {
    width: 120px;
  }

  .usage-info {
    font-size: 14px;
    display: flex;
    flex-direction: column;
  }

  .btn-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
