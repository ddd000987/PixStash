<script lang="ts">
  import type {
    ArchiveLastScan,
    ArchiveProgress,
    ArchiveScanCounts,
    ArchiveScanMode,
    ArchiveScanResult,
    ArchiveStats,
  } from '../../lib/bookmarkArchive';
  import {
    BOOKMARK_ARCHIVE_LAST_SCAN_KEY,
    BOOKMARK_ARCHIVE_PROGRESS_KEY,
    parseArchiveLastScan,
    parseArchiveScanCheckpoint,
  } from '../../lib/bookmarkArchive';
  import {
    getAuth,
    hasSignIn,
    requestGoogleApiPermission,
  } from '../../lib/cloud/auth';
  import { driveShareLink } from '../../lib/cloud/drive';
  import { createDriveClient } from '../../lib/cloud/driveApi';
  import {
    getSyncStatus,
    onSyncStatusChanged,
    type SyncStatus,
  } from '../../lib/cloud/status';
  import type { Publication } from '../../lib/cloud/types';
  import { db } from '../../lib/db';
  import {
    conflictsWithPbd,
    hotkeyFromEvent,
    parseHotkey,
  } from '../../lib/hotkey';
  import { sendRequest, type ArchiveUnfinishedScan } from '../../lib/messages';
  import {
    clampHeartHoldMs,
    clampRadialHoldMs,
    DEFAULT_SETTINGS,
    HEART_HOLD_MS_MAX,
    HEART_HOLD_MS_MIN,
    RADIAL_HOLD_MS_MAX,
    RADIAL_HOLD_MS_MIN,
    type HotkeySettings,
    type LanguageSetting,
    type ThumbButtonStyle,
  } from '../../lib/settings';
  import {
    cloudErrorMessage as sharedCloudErrorMessage,
    runCloudSync as sharedRunCloudSync,
  } from './cloudSync';
  import { formatBytes, formatDate } from './helpers';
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
  let disposed = false;

  // Cloud sync
  const cloudConfigured = hasSignIn();
  let syncStatus = $state<SyncStatus>({ running: false });
  let signingIn = $state(false);
  let signInError = $state<string | null>(null);

  // Pixiv bookmark archive
  let archiveStats = $state<ArchiveStats>({
    archived: 0,
    deleted: 0,
    removed: 0,
    thumbCount: 0,
    thumbBytes: 0,
  });
  let archiveScanning = $state(false);
  let archiveProgress = $state<ArchiveProgress | null>(null);
  let archiveLastScan = $state<ArchiveLastScan | null>(null);
  let archiveUnfinished = $state<ArchiveUnfinishedScan | null>(null);
  let archiveError = $state<string | null>(null);

  async function loadArchiveStats(): Promise<void> {
    try {
      const res = await sendRequest({ type: 'archiveStats' });
      if (res && res.ok) {
        archiveStats = {
          archived: res.archived,
          deleted: res.deleted,
          removed: res.removed,
          thumbCount: res.thumbCount,
          thumbBytes: res.thumbBytes,
        };
        archiveScanning = res.scanning;
        archiveLastScan = res.lastScan;
        archiveUnfinished = res.unfinished;
      }
    } catch (err) {
      console.error('Failed to load archive stats:', err);
    }
  }

  function formatArchiveError(result: {
    ok: false;
    error: string;
    message?: string;
  }): string {
    if (result.error === 'noUserId') {
      return app.tr('settings.archive.error.noUserId');
    }
    if (result.error === 'busy') {
      return app.tr('settings.archive.error.busy');
    }
    if (result.error === 'rateLimited') {
      return app.tr('settings.archive.error.rateLimited');
    }
    if (result.error === 'noProgress') {
      return app.tr('settings.archive.error.noProgress');
    }
    if (result.error === 'userMismatch') {
      return app.tr('settings.archive.error.userMismatch');
    }
    return app.formatError(result);
  }

  function formatScanCounts(counts: ArchiveScanCounts): string {
    const parts: string[] = [
      app.tr('settings.archive.resultSaved', { count: counts.saved }),
      app.tr('settings.archive.resultUpdated', { count: counts.updated }),
    ];
    if (counts.newlyDeleted > 0) {
      parts.push(
        app.tr('settings.archive.resultNewlyDeleted', {
          count: counts.newlyDeleted,
        }),
      );
    }
    if (counts.deletedBeforeArchived > 0) {
      parts.push(
        app.tr('settings.archive.resultDeletedBefore', {
          count: counts.deletedBeforeArchived,
        }),
      );
    }
    if (counts.removed > 0) {
      parts.push(
        app.tr('settings.archive.resultRemoved', { count: counts.removed }),
      );
    }
    if (counts.thumbsSaved > 0) {
      parts.push(
        app.tr('settings.archive.resultThumbsSaved', {
          count: counts.thumbsSaved,
        }),
      );
    }
    if (counts.thumbsFailed > 0) {
      parts.push(
        app.tr('settings.archive.resultThumbsFailed', {
          count: counts.thumbsFailed,
        }),
      );
    }
    return parts.join(app.tr('list.separator'));
  }

  function handleArchiveScanDone(result: ArchiveScanResult): void {
    archiveScanning = false;
    archiveProgress = null;
    if (!result.ok) {
      if (result.error === 'busy') {
        archiveScanning = true;
      }
      archiveError = formatArchiveError(result);
    } else {
      archiveError = null;
    }
    void loadArchiveStats();
  }

  async function startArchiveScan(
    mode: ArchiveScanMode,
    resume = false,
  ): Promise<void> {
    if (archiveScanning) return;
    archiveError = null;
    archiveScanning = true;
    archiveProgress = null;
    try {
      const res = await sendRequest({ type: 'archiveScan', mode, resume });
      if (!res) {
        archiveScanning = false;
        archiveError = app.tr('error.generic');
        return;
      }
      if (!res.ok) {
        archiveScanning = res.error === 'busy';
        archiveError = formatArchiveError(res);
        void loadArchiveStats();
      }
    } catch (err) {
      archiveScanning = false;
      archiveProgress = null;
      const message = err instanceof Error ? err.message : String(err);
      archiveError = app.tr('error.genericDetail', { message });
    }
  }

  async function cancelArchiveScan(): Promise<void> {
    try {
      await sendRequest({ type: 'archiveCancel' });
    } catch {
      // Ignore cancel errors
    }
  }

  async function deleteArchive(): Promise<void> {
    const ok = await app.confirm({
      title: app.tr('settings.archive.confirmDeleteTitle'),
      body: app.tr('settings.archive.confirmDeleteBody'),
      confirmLabel: app.tr('dialog.delete'),
      danger: true,
    });
    if (!ok) return;
    const res = await app.runRequest({ type: 'archiveClear' });
    if (res) {
      archiveLastScan = null;
      archiveUnfinished = null;
      archiveError = null;
      app.pushToast(app.tr('settings.archive.deleted'));
      void loadArchiveStats();
    }
  }

  $effect(() => {
    if (!app.settings.keepPixivBookmarks) return;
    void app.pixivBookmarks;
    void app.archiveThumbKeys;
    void loadArchiveStats();
  });

  $effect(() => {
    if (!app.settings.keepPixivBookmarks) return;

    const onMessage = (msg: unknown) => {
      if (!msg || typeof msg !== 'object') return;
      const rec = msg as Record<string, unknown>;
      if (rec.type === 'archiveProgress') {
        const phase = rec.phase === 'thumbs' ? 'thumbs' : 'list';
        const done = typeof rec.done === 'number' ? rec.done : 0;
        const total = typeof rec.total === 'number' ? rec.total : 0;
        archiveScanning = true;
        archiveProgress = { phase, done, total };
        archiveError = null;
      } else if (rec.type === 'archiveScanDone' && rec.result) {
        handleArchiveScanDone(rec.result as ArchiveScanResult);
      }
    };

    const onStorageChange = (
      changes: Record<string, { newValue?: unknown }>,
      areaName: string,
    ) => {
      if (areaName !== 'local') return;
      if (BOOKMARK_ARCHIVE_LAST_SCAN_KEY in changes) {
        const next = changes[BOOKMARK_ARCHIVE_LAST_SCAN_KEY]?.newValue;
        archiveLastScan = parseArchiveLastScan(next);
      }
      if (BOOKMARK_ARCHIVE_PROGRESS_KEY in changes) {
        const next = parseArchiveScanCheckpoint(
          changes[BOOKMARK_ARCHIVE_PROGRESS_KEY]?.newValue,
        );
        archiveUnfinished =
          !archiveScanning && next
            ? {
                mode: next.mode,
                startedAt: next.startedAt,
                phase: next.phase,
                updatedAt: next.updatedAt,
              }
            : null;
      }
    };

    browser.runtime.onMessage.addListener(onMessage);
    browser.storage.onChanged.addListener(onStorageChange);
    return () => {
      browser.runtime.onMessage.removeListener(onMessage);
      browser.storage.onChanged.removeListener(onStorageChange);
    };
  });

  const publishError = $derived(
    (syncStatus as SyncStatus & { publishError?: string }).publishError ?? null,
  );

  $effect(() => {
    if (!cloudConfigured) return;
    let alive = true;

    void getSyncStatus().then((status) => {
      if (alive) syncStatus = status;
    });

    const stopStatus = onSyncStatusChanged((next) => {
      syncStatus = next;
    });

    return () => {
      alive = false;
      stopStatus();
    };
  });

  function publicationLabel(pub: Publication): {
    text: string;
    sourceDeleted: boolean;
  } {
    if (pub.kind === 'category') {
      const cat = app.categories.find((c) => c.id === pub.sourceId);
      if (cat) return { text: cat.name, sourceDeleted: false };
    } else {
      const folder = app.folders.find((f) => f.id === pub.sourceId);
      if (folder) {
        return { text: app.folderDisplayName(folder), sourceDeleted: false };
      }
    }
    return {
      text: app.tr('settings.cloud.sourceDeleted', { name: pub.name }),
      sourceDeleted: true,
    };
  }

  async function copyPublicationLink(pub: Publication): Promise<void> {
    try {
      await navigator.clipboard.writeText(driveShareLink({ fileId: pub.id }));
      app.pushToast(app.tr('publish.linkCopied'));
    } catch {
      app.pushToast(app.tr('error.generic'), 'error');
    }
  }

  async function stopPublication(pub: Publication): Promise<void> {
    const label = publicationLabel(pub).text;
    const ok = await app.confirm({
      title: app.tr('publish.confirmStopTitle'),
      body: app.tr('publish.confirmStopBody', { name: label }),
      confirmLabel: app.tr('publish.stopAction'),
      danger: true,
    });
    if (!ok) return;
    const res = await app.runRequest({ type: 'cloudUnpublish', id: pub.id });
    if (res) {
      app.pushToast(app.tr('publish.toastStopped'));
    }
  }

  function cloudErrorMessage(code: string): string {
    return sharedCloudErrorMessage(app, code);
  }

  // Errors are shown through the status line only.
  function runCloudSync(): Promise<void> {
    return sharedRunCloudSync(app);
  }

  async function handleSignIn(): Promise<void> {
    if (signingIn) return;
    signInError = null;
    signingIn = true;

    // Request host permission synchronously within the click gesture.
    let granted = false;
    try {
      granted = await requestGoogleApiPermission();
    } catch {
      signingIn = false;
      if (!disposed) {
        signInError = app.tr('settings.cloud.permissionDenied');
      }
      return;
    }
    if (disposed) {
      signingIn = false;
      return;
    }
    if (!granted) {
      signingIn = false;
      signInError = app.tr('settings.cloud.permissionDenied');
      return;
    }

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
      app.cloudAccount = account;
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
    if (disposed) return;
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
    if (disposed || pollTimer !== null) return;
    pollTimer = setInterval(() => {
      void checkQueueStatus();
    }, 1000);
  }

  // Check if a thumbnail download is already running when opening settings
  $effect(() => {
    disposed = false;
    void checkQueueStatus().then(() => {
      if (!disposed && pendingThumbs > 0) startPolling();
    });
    return () => {
      disposed = true;
      stopPolling();
    };
  });

  const anyDialogOpen = $derived(
    Boolean(
      app.confirmDialog ||
        app.exportDialog ||
        app.libraryImportDialog ||
        app.partImportDialog ||
        app.linkImportDialog ||
        app.syncChoiceDialog ||
        app.publishDialog ||
        app.subscribeDialog,
    ),
  );

  $effect(() => {
    if (anyDialogOpen && recordingAction !== null) {
      recordingAction = null;
    }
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
      if (document.querySelector('dialog[open]')) {
        recordingAction = null;
        return;
      }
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
      if (!disposed) {
        startPolling();
      }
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
      const cleared = app.tr('settings.thumbs.cleared', { count: res.removed });
      const msg =
        res.kept > 0
          ? `${cleared} ${app.tr('settings.thumbs.clearedKept', { count: res.kept })}`
          : cleared;
      app.pushToast(msg);
      void computeStorageUsage();
    }
  }

  async function onRequestGapChange(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement;
    const raw = input.valueAsNumber;
    const clamped = Number.isFinite(raw)
      ? Math.min(10000, Math.max(200, Math.round(raw)))
      : DEFAULT_SETTINGS.requestGapMs;
    input.value = String(clamped);
    await app.updateSettings({ requestGapMs: clamped });
  }

  async function onRadialHoldChange(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement;
    const raw = input.valueAsNumber;
    const clamped = clampRadialHoldMs(raw);
    input.value = String(clamped);
    await app.updateSettings({ radialHoldMs: clamped });
  }

  async function onHeartHoldChange(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement;
    const raw = input.valueAsNumber;
    const clamped = clampHeartHoldMs(raw);
    input.value = String(clamped);
    await app.updateSettings({ heartHoldMs: clamped });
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
          <div class="row">
            <div class="row-info">
              <label for="setting-thumb-style">
                {app.tr('settings.thumbButtonStyle')}
              </label>
              <span class="hint">{app.tr('settings.thumbButtonStyleHint')}</span>
            </div>
            <select
              id="setting-thumb-style"
              class="select select-sm"
              disabled={!app.settings.showThumbStashButton}
              value={app.settings.thumbButtonStyle}
              onchange={(ev) =>
                void app.updateSettings({
                  thumbButtonStyle: (ev.currentTarget as HTMLSelectElement)
                    .value as ThumbButtonStyle,
                })}
            >
              <option value="pixstash">
                {app.tr('settings.thumbButtonStyle.pixstash')}
              </option>
              <option value="heart">
                {app.tr('settings.thumbButtonStyle.heart')}
              </option>
            </select>
          </div>
          {#if app.settings.thumbButtonStyle === 'heart'}
            <div class="row">
              <div class="row-info">
                <label for="setting-heart-hold">
                  {app.tr('settings.heartHoldMs')}
                </label>
                <span class="hint">{app.tr('settings.heartHoldMsHint')}</span>
              </div>
              <input
                id="setting-heart-hold"
                type="number"
                class="input input-sm num-input"
                min={HEART_HOLD_MS_MIN}
                max={HEART_HOLD_MS_MAX}
                step="10"
                disabled={!app.settings.showThumbStashButton}
                value={app.settings.heartHoldMs}
                onchange={onHeartHoldChange}
              />
            </div>
          {/if}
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
          <div class="row">
            <div class="row-info">
              <label for="setting-radial-hold">
                {app.tr('settings.radialHoldMs')}
              </label>
              <span class="hint">{app.tr('settings.radialHoldMsHint')}</span>
            </div>
            <input
              id="setting-radial-hold"
              type="number"
              class="input input-sm num-input"
              min={RADIAL_HOLD_MS_MIN}
              max={RADIAL_HOLD_MS_MAX}
              step="10"
              value={app.settings.radialHoldMs}
              onchange={onRadialHoldChange}
            />
          </div>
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
          <label class="row toggle-row">
            <span>{app.tr('settings.showSubscriptionsInAll')}</span>
            <input
              type="checkbox"
              class="switch"
              checked={app.settings.showSubscriptionsInAll}
              onchange={(ev) =>
                void app.updateSettings({
                  showSubscriptionsInAll: (ev.currentTarget as HTMLInputElement)
                    .checked,
                })}
            />
          </label>
          <label class="row toggle-row">
            <div class="row-info">
              <span>{app.tr('settings.showCardActionButton')}</span>
              <span class="hint">{app.tr('settings.showCardActionButtonHint')}</span>
            </div>
            <input
              type="checkbox"
              class="switch"
              checked={app.settings.showCardActionButton}
              onchange={(ev) =>
                void app.updateSettings({
                  showCardActionButton: (ev.currentTarget as HTMLInputElement)
                    .checked,
                })}
            />
          </label>
        </div>
      </section>

      <!-- Pixiv bookmarks archive -->
      <section class="card-section">
        <h3 class="card-title">{app.tr('settings.section.bookmarkArchive')}</h3>
        <label class="row toggle-row">
          <div class="row-info">
            <span>{app.tr('settings.archive.keep')}</span>
            <span class="hint">{app.tr('settings.archive.keepHint')}</span>
          </div>
          <input
            type="checkbox"
            class="switch"
            checked={app.settings.keepPixivBookmarks}
            onchange={(ev) =>
              void app.updateSettings({
                keepPixivBookmarks: (ev.currentTarget as HTMLInputElement)
                  .checked,
              })}
          />
        </label>

        {#if app.settings.keepPixivBookmarks}
          <div class="usage-info">
            <div>
              {app.tr('settings.archive.counts', {
                archived: archiveStats.archived,
                deleted: archiveStats.deleted,
                removed: archiveStats.removed,
              })}
            </div>
            <div class="hint">
              {app.tr('settings.archive.thumbStorage', {
                count: archiveStats.thumbCount,
                size: formatBytes(archiveStats.thumbBytes),
              })}
            </div>
          </div>

          <div class="cloud-meta">
            {#if archiveScanning}
              <div class="cloud-status hint">
                <span class="spinner" aria-hidden="true"></span>
                <span>
                  {#if archiveProgress?.phase === 'thumbs'}
                    {app.tr('settings.archive.progressThumbs', {
                      done: archiveProgress.done,
                      total: archiveProgress.total,
                    })}
                  {:else if archiveProgress?.phase === 'list'}
                    {app.tr('settings.archive.progressList', {
                      done: archiveProgress.done,
                      total: archiveProgress.total,
                    })}
                  {:else}
                    {app.tr('settings.archive.scanning')}
                  {/if}
                </span>
              </div>
            {:else if archiveLastScan}
              {@const modeLabel = app.tr(
                archiveLastScan.mode === 'quick'
                  ? 'settings.archive.quickScan'
                  : 'settings.archive.fullScan',
              )}
              <div class="cloud-status hint">
                {app.tr(
                  !archiveLastScan.complete
                    ? 'settings.archive.lastScanIncomplete'
                    : 'settings.archive.lastScan',
                  {
                    mode: modeLabel,
                    time: formatDate(archiveLastScan.at, app.activeLang),
                  },
                )}
              </div>
              <div class="hint">{formatScanCounts(archiveLastScan.counts)}</div>
            {:else}
              <div class="cloud-status hint">
                {app.tr('settings.archive.neverScanned')}
              </div>
            {/if}

            {#if !archiveScanning && archiveUnfinished}
              {@const unfinishedModeLabel = app.tr(
                archiveUnfinished.mode === 'quick'
                  ? 'settings.archive.quickScan'
                  : 'settings.archive.fullScan',
              )}
              {@const unfinishedPhaseLabel = app.tr(
                archiveUnfinished.phase === 'thumbs'
                  ? 'settings.archive.phaseThumbs'
                  : 'settings.archive.phaseList',
              )}
              <div class="cloud-status hint">
                {app.tr('settings.archive.unfinished', {
                  mode: unfinishedModeLabel,
                  time: formatDate(archiveUnfinished.startedAt, app.activeLang),
                  phase: unfinishedPhaseLabel,
                })}
              </div>
            {/if}

            {#if archiveError}
              <div class="cloud-status cloud-status-error">
                <span>{archiveError}</span>
              </div>
            {/if}
          </div>

          <div class="btn-row">
            {#if !archiveScanning && archiveUnfinished}
              {@const unfinishedMode = archiveUnfinished.mode}
              <button
                type="button"
                class="btn btn-sm"
                onclick={() => void startArchiveScan(unfinishedMode, true)}
              >
                {app.tr('settings.archive.continue')}
              </button>

              <button
                type="button"
                class="btn btn-sm"
                onclick={() => void startArchiveScan(unfinishedMode, false)}
              >
                {app.tr('settings.archive.startOver')}
              </button>
            {:else}
              <button
                type="button"
                class="btn btn-sm"
                title={app.tr('settings.archive.fullScanTooltip')}
                disabled={archiveScanning}
                onclick={() => void startArchiveScan('full')}
              >
                {app.tr('settings.archive.fullScan')}
              </button>

              <button
                type="button"
                class="btn btn-sm"
                title={app.tr('settings.archive.quickScanTooltip')}
                disabled={archiveScanning}
                onclick={() => void startArchiveScan('quick')}
              >
                {app.tr('settings.archive.quickScan')}
              </button>

              {#if archiveScanning}
                <button
                  type="button"
                  class="btn btn-sm"
                  onclick={() => void cancelArchiveScan()}
                >
                  {app.tr('settings.archive.cancel')}
                </button>
              {/if}
            {/if}

            <button
              type="button"
              class="btn btn-sm btn-danger-soft"
              disabled={archiveScanning ||
                (archiveStats.archived === 0 &&
                  archiveStats.thumbCount === 0 &&
                  !archiveLastScan &&
                  !archiveUnfinished)}
              onclick={() => void deleteArchive()}
            >
              {app.tr('settings.archive.deleteArchive')}
            </button>
          </div>
        {/if}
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
            accept=".json,.zip,.pixstash,application/json,application/zip"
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
            accept=".json,.zip,.pixstash,application/json,application/zip"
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

          {#if !app.cloudAccount}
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
                  email: app.cloudAccount.email,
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
                    time: formatDate(syncStatus.lastSuccessAt, app.activeLang),
                  })}
                </div>
              {:else}
                <div class="cloud-status hint">
                  {app.tr('settings.cloud.neverSynced')}
                </div>
              {/if}

              {#if publishError}
                <div class="cloud-status cloud-status-error">
                  <span>
                    {app.tr('settings.cloud.publishError', {
                      error: cloudErrorMessage(publishError),
                    })}
                  </span>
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

            <div class="published-block">
              <h4 class="sub-heading">{app.tr('settings.cloud.publishedHeading')}</h4>
              {#if app.publications.length === 0}
                <p class="hint">{app.tr('settings.cloud.noPublications')}</p>
              {:else}
                <div class="list">
                  {#each app.publications as pub (pub.id)}
                    {@const info = publicationLabel(pub)}
                    <div class="row pub-row">
                      <div class="pub-name-wrap">
                        <Icon name="cloud" size={14} class="pub-icon" />
                        {#if pub.encryption}
                          <span
                            class="pub-lock"
                            title={app.tr('password.protectedBadge')}
                          >
                            <Icon name="lock" size={13} />
                          </span>
                        {/if}
                        <span
                          class="pub-name"
                          class:pub-deleted={info.sourceDeleted}
                          title={info.text}
                        >
                          {info.text}
                        </span>
                      </div>
                      <div class="row-controls">
                        <button
                          type="button"
                          class="btn btn-xs"
                          onclick={() => void copyPublicationLink(pub)}
                        >
                          {app.tr('publish.copyLink')}
                        </button>
                        <button
                          type="button"
                          class="btn btn-xs btn-danger-soft"
                          onclick={() => void stopPublication(pub)}
                        >
                          {app.tr('publish.stopPublishing')}
                        </button>
                      </div>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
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

  .published-block {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }

  .sub-heading {
    font-size: 14px;
    font-weight: 700;
    line-height: 22px;
    color: var(--text-1);
  }

  .pub-row {
    flex-wrap: wrap;
    padding: 6px 0;
  }

  .pub-name-wrap {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }

  .pub-name-wrap :global(.pub-icon) {
    color: var(--color-brand);
  }

  .pub-lock {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    color: var(--text-3);
  }

  .pub-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .pub-deleted {
    color: var(--text-3);
  }
</style>
