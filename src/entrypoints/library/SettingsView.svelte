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
  import type { LibraryState } from './state.svelte';

  let { app }: { app: LibraryState } = $props();

  type EditableHotkey = Exclude<keyof HotkeySettings, 'toggleFollow'>;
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
  <header class="settings-header">
    <button
      type="button"
      class="back-btn"
      onclick={() => app.closeSettings()}
    >
      ← {app.tr('settings.back')}
    </button>
    <h2>{app.tr('settings.title')}</h2>
  </header>

  <div class="settings-content">
    <!-- Language -->
    <section class="card-section">
      <h3>{app.tr('settings.section.language')}</h3>
      <div class="row">
        <label for="setting-lang">{app.tr('library.language')}</label>
        <select
          id="setting-lang"
          class="select"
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
      <h3>{app.tr('settings.section.hotkeys')}</h3>
      <div class="hotkey-list">
        {#each HOTKEY_ACTIONS as action (action)}
          {@const current = app.settings.hotkeys[action]}
          {@const isRecording = recordingAction === action}
          {@const pbdWarn = conflictsWithPbd(current)}
          <div class="hotkey-row">
            <div class="hotkey-info">
              <span class="hotkey-label">{app.tr(`settings.hotkey.${action}`)}</span>
              {#if hotkeyErrors[action]}
                <span class="inline-error">{hotkeyErrors[action]}</span>
              {:else if pbdWarn}
                <span class="inline-warn">
                  {app.tr('settings.hotkey.pbdWarning')}
                </span>
              {/if}
            </div>

            <div class="hotkey-controls">
              <kbd class="kbd" class:recording={isRecording}>
                {isRecording ? app.tr('settings.hotkey.recording') : current}
              </kbd>
              <button
                type="button"
                class="btn"
                onclick={() => {
                  recordingAction = isRecording ? null : action;
                }}
              >
                {app.tr('settings.hotkey.change')}
              </button>
              <button
                type="button"
                class="btn"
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
      <h3>{app.tr('settings.section.thumbnails')}</h3>
      <label class="toggle-row">
        <input
          type="checkbox"
          checked={app.settings.cacheThumbnails}
          onchange={(ev) =>
            void app.updateSettings({
              cacheThumbnails: (ev.currentTarget as HTMLInputElement).checked,
            })}
        />
        <span>{app.tr('settings.thumbs.cacheLocally')}</span>
      </label>

      <div class="usage-info">
        <div>
          {app.tr('settings.thumbs.usage', {
            count: thumbCount,
            size: formatBytes(thumbBytes),
          })}
        </div>
        {#if totalUsageBytes !== null}
          <div class="muted">
            {app.tr('settings.thumbs.totalStorage', {
              size: formatBytes(totalUsageBytes),
            })}
          </div>
        {/if}
      </div>

      <div class="btn-row">
        <button
          type="button"
          class="btn"
          disabled={pendingThumbs > 0}
          onclick={() => void downloadMissing()}
        >
          {#if pendingThumbs > 0}
            {app.tr('settings.thumbs.downloading', { pending: pendingThumbs })}
          {:else}
            {app.tr('settings.thumbs.downloadMissing')}
          {/if}
        </button>

        <button
          type="button"
          class="btn danger"
          disabled={thumbCount === 0}
          onclick={() => void clearCache()}
        >
          {app.tr('settings.thumbs.clearCache')}
        </button>
      </div>
    </section>

    <!-- Pixiv requests -->
    <section class="card-section">
      <h3>{app.tr('settings.section.pixivRequests')}</h3>
      <div class="row">
        <div>
          <label for="setting-gap">{app.tr('settings.requestGap')}</label>
          <div class="hint">{app.tr('settings.requestGapHint')}</div>
        </div>
        <input
          id="setting-gap"
          type="number"
          class="num-input"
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
      <h3>{app.tr('settings.section.pixivPages')}</h3>
      <label class="toggle-row">
        <input
          type="checkbox"
          checked={app.settings.showStashedMarkers}
          onchange={(ev) =>
            void app.updateSettings({
              showStashedMarkers: (ev.currentTarget as HTMLInputElement).checked,
            })}
        />
        <span>{app.tr('settings.showStashedMarkers')}</span>
      </label>
      <label class="toggle-row">
        <input
          type="checkbox"
          checked={app.settings.showPbdBadge}
          onchange={(ev) =>
            void app.updateSettings({
              showPbdBadge: (ev.currentTarget as HTMLInputElement).checked,
            })}
        />
        <span>{app.tr('settings.showPbdBadge')}</span>
      </label>
    </section>

    <!-- Library -->
    <section class="card-section">
      <h3>{app.tr('settings.section.library')}</h3>
      <label class="toggle-row">
        <input
          type="checkbox"
          checked={app.settings.blurR18}
          onchange={(ev) =>
            void app.updateSettings({
              blurR18: (ev.currentTarget as HTMLInputElement).checked,
            })}
        />
        <span>{app.tr('settings.blurR18')}</span>
      </label>
    </section>

    <!-- Backup -->
    <section class="card-section">
      <h3>{app.tr('settings.section.backup')}</h3>
      <div class="btn-row">
        <button
          type="button"
          class="btn"
          onclick={() =>
            app.openExport({ type: 'all' }, app.tr('export.scope.all'))}
        >
          {app.tr('settings.backup.exportLibrary')}
        </button>
        <button
          type="button"
          class="btn"
          onclick={() => libraryImportInputEl?.click()}
        >
          {app.tr('settings.backup.importLibrary')}
        </button>
        <input
          bind:this={libraryImportInputEl}
          type="file"
          accept=".json,.zip,application/json,application/zip"
          hidden
          onchange={onLibraryImportFileChange}
        />
      </div>
      <div class="btn-row">
        <button
          type="button"
          class="btn"
          onclick={() => partImportInputEl?.click()}
        >
          {app.tr('settings.backup.importPart')}
        </button>
        <input
          bind:this={partImportInputEl}
          type="file"
          accept=".json,.zip,application/json,application/zip"
          hidden
          onchange={onPartImportFileChange}
        />
      </div>
    </section>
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
  }

  .settings-header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 16px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .settings-header h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }

  .back-btn {
    font: inherit;
    font-size: 13px;
    padding: 5px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    cursor: pointer;
  }

  .back-btn:hover {
    border-color: var(--accent);
    color: var(--accent);
  }

  .settings-content {
    flex: 1;
    overflow-y: auto;
    padding: 18px 20px 36px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    max-width: 720px;
    width: 100%;
  }

  .card-section {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .card-section h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 13px;
  }

  .toggle-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    cursor: pointer;
  }

  .hint,
  .muted {
    font-size: 12px;
    color: var(--text-muted);
  }

  .select,
  .num-input {
    font: inherit;
    font-size: 13px;
    padding: 5px 9px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
  }

  .num-input {
    width: 110px;
  }

  .hotkey-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .hotkey-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .hotkey-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1;
  }

  .hotkey-label {
    font-size: 13px;
  }

  .inline-error {
    font-size: 11.5px;
    color: var(--danger);
  }

  .inline-warn {
    font-size: 11.5px;
    color: var(--warning);
  }

  .hotkey-controls {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .kbd {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px;
    padding: 4px 8px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    min-width: 72px;
    text-align: center;
  }

  .kbd.recording {
    border-color: var(--accent);
    color: var(--accent);
  }

  .usage-info {
    font-size: 13px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .btn-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .btn {
    font: inherit;
    font-size: 12.5px;
    padding: 5px 11px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    cursor: pointer;
  }

  .btn:hover:not(:disabled) {
    border-color: var(--accent);
    color: var(--accent);
  }

  .btn:disabled {
    opacity: 0.55;
    cursor: default;
  }

  .btn.danger {
    color: var(--danger);
    border-color: var(--danger);
  }
</style>
