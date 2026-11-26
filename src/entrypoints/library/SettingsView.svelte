<script lang="ts">
  import {
    getAuth,
    hasSignIn,
    requestGoogleApiPermission,
  } from '../../lib/cloud/auth';
  import { createDriveClient } from '../../lib/cloud/driveApi';
  import {
    getSyncStatus,
    onSyncStatusChanged,
    type SyncStatus,
  } from '../../lib/cloud/status';
  import type { CloudAccount } from '../../lib/cloud/types';
  import { db } from '../../lib/db';
  import {
    conflictsWithPbd,
    hotkeyFromEvent,
    parseHotkey,
  } from '../../lib/hotkey';
  import { sendRequest } from '../../lib/messages';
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

  // Cloud sync
  const cloudConfigured = hasSignIn();
  const CLOUD_ERROR_CODES = new Set([
    'authRequired',
    'notConfigured',
    'network',
    'rateLimited',
    'forbidden',
    'notFound',
    'invalidRemote',
    'newerVersion',
    'needsChoice',
  ]);
  let cloudAccount = $state<CloudAccount | null>(null);
  let syncStatus = $state<SyncStatus>({ running: false });
  let signingIn = $state(false);
  let signInError = $state<string | null>(null);

  function parseAccount(raw: unknown): CloudAccount | null {
    if (!raw || typeof raw !== 'object') return null;
    const rec = raw as Record<string, unknown>;
    if (
      typeof rec.email === 'string' &&
      rec.email.length > 0 &&
      typeof rec.name === 'string'
    ) {
      return { email: rec.email, name: rec.name };
    }
    return null;
  }

  $effect(() => {
    if (!cloudConfigured) return;
    let alive = true;

    void getAuth()
      .getAccount()
      .then((acc) => {
        if (alive) cloudAccount = acc;
      });
    void getSyncStatus().then((status) => {
      if (alive) syncStatus = status;
    });

    const onAccountChange = (
      changes: Record<string, { newValue?: unknown }>,
      areaName: string,
    ) => {
      if (areaName !== 'local') return;
      if (!('cloudAccount' in changes)) return;
      cloudAccount = parseAccount(changes.cloudAccount?.newValue);
    };
    browser.storage.onChanged.addListener(onAccountChange);
    const stopStatus = onSyncStatusChanged((next) => {
      syncStatus = next;
    });

    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(onAccountChange);
      stopStatus();
    };
  });

  function cloudErrorMessage(code: string): string {
    const key = CLOUD_ERROR_CODES.has(code)
      ? `settings.cloud.error.${code}`
      : 'settings.cloud.error.network';
    return app.tr(key);
  }

  async function runCloudSync(): Promise<void> {
    try {
      const res = await sendRequest({ type: 'cloudSync' });
      if (!res) return;
      if (res.ok) {
        app.pushToast(app.tr(`settings.cloud.done.${res.outcome}`));
        return;
      }
      if (res.error === 'needsChoice') {
        const choice = await app.askSyncChoice();
        if (!choice) return;
        const next = await sendRequest({ type: 'cloudSync', choice });
        if (next && next.ok) {
          app.pushToast(app.tr(`settings.cloud.done.${next.outcome}`));
        }
      }
    } catch {
      // Errors are shown through the status line only.
    }
  }

  async function handleSignIn(): Promise<void> {
    if (signingIn) return;
    signInError = null;

    // Request host permission synchronously within the click gesture.
    let granted = false;
    try {
      granted = await requestGoogleApiPermission();
    } catch {
      signInError = app.tr('settings.cloud.permissionDenied');
      return;
    }
    if (!granted) {
      signInError = app.tr('settings.cloud.permissionDenied');
      return;
    }

    signingIn = true;
    try {
      const auth = getAuth();
      const res = await auth.signIn();
      if (!res.ok) {
        if (res.error === 'cancelled') {
          signInError = app.tr('settings.cloud.signInCancelled');
        } else if (res.error === 'scopeDenied') {
          signInError = app.tr('settings.cloud.signInScopeDenied');
        } else {
          signInError = app.tr('settings.cloud.signInFailed');
        }
        return;
      }

      const drive = createDriveClient(auth.getAccessToken);
      const account = await drive.getAccount();
      await auth.setAccount(account);
      cloudAccount = account;
      await sendRequest({ type: 'cloudSignedIn' });
    } catch {
      signInError = app.tr('settings.cloud.signInFailed');
      return;
    } finally {
      signingIn = false;
    }

    await runCloudSync();
  }

  async function handleSignOut(): Promise<void> {
    const ok = await app.confirm({
      title: app.tr('settings.cloud.signOutConfirmTitle'),
      body: app.tr('settings.cloud.signOutConfirmBody'),
      confirmLabel: app.tr('settings.cloud.signOut'),
      danger: true,
    });
    if (!ok) return;
    signInError = null;
    await app.runRequest({ type: 'cloudSignOut' });
  }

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

      <!-- Cloud -->
      {#if cloudConfigured}
        <section class="card-section">
          <h3 class="card-title">{app.tr('settings.section.cloud')}</h3>

          {#if !cloudAccount}
            <p class="cloud-intro">{app.tr('settings.cloud.intro')}</p>
            <div class="btn-row">
              <button
                type="button"
                class="btn btn-sm btn-primary"
                disabled={signingIn}
                onclick={() => void handleSignIn()}
              >
                {app.tr('settings.cloud.signIn')}
              </button>
            </div>
            {#if signInError}
              <span class="inline-error">{signInError}</span>
            {/if}
          {:else}
            <div class="cloud-meta">
              <div class="cloud-account">
                {app.tr('settings.cloud.signedInAs', {
                  email: cloudAccount.email,
                })}
              </div>

              {#if syncStatus.running}
                <div class="cloud-status hint">
                  <span class="spinner" aria-hidden="true"></span>
                  <span>{app.tr('settings.cloud.syncing')}</span>
                </div>
              {:else if syncStatus.lastError}
                <div class="cloud-status cloud-status-error">
                  <span>{cloudErrorMessage(syncStatus.lastError)}</span>
                  {#if syncStatus.lastError === 'authRequired'}
                    <button
                      type="button"
                      class="btn btn-xs btn-primary"
                      disabled={signingIn}
                      onclick={() => void handleSignIn()}
                    >
                      {app.tr('settings.cloud.signInAgain')}
                    </button>
                  {/if}
                </div>
              {:else if syncStatus.lastSuccessAt}
                <div class="cloud-status hint">
                  {app.tr('settings.cloud.lastSynced', {
                    time: new Date(syncStatus.lastSuccessAt).toLocaleString(),
                  })}
                </div>
              {:else}
                <div class="cloud-status hint">
                  {app.tr('settings.cloud.neverSynced')}
                </div>
              {/if}

              {#if signInError}
                <span class="inline-error">{signInError}</span>
              {/if}
            </div>

            <div class="btn-row">
              <button
                type="button"
                class="btn btn-sm"
                disabled={syncStatus.running || signingIn}
                onclick={() => void runCloudSync()}
              >
                {app.tr('settings.cloud.syncNow')}
              </button>
              <button
                type="button"
                class="btn btn-sm btn-danger-soft"
                disabled={syncStatus.running || signingIn}
                onclick={() => void handleSignOut()}
              >
                {app.tr('settings.cloud.signOut')}
              </button>
            </div>

            <label class="row toggle-row">
              <div class="row-info">
                <span>{app.tr('settings.cloud.autoSync')}</span>
                <span class="hint">{app.tr('settings.cloud.autoSyncHint')}</span>
              </div>
              <input
                type="checkbox"
                class="switch"
                checked={app.settings.autoSync}
                onchange={(ev) =>
                  void app.updateSettings({
                    autoSync: (ev.currentTarget as HTMLInputElement).checked,
                  })}
              />
            </label>
          {/if}
        </section>
      {/if}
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

  .cloud-intro {
    font-size: 14px;
    line-height: 22px;
    color: var(--text-2);
  }

  .cloud-meta {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .cloud-account {
    font-size: 14px;
    line-height: 22px;
  }

  .cloud-status {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .cloud-status-error {
    font-size: 13px;
    line-height: 20px;
    color: var(--color-danger);
  }
</style>
