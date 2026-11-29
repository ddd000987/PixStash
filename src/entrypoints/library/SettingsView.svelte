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
    RADIAL_FOLDER_ACTIONS,
    RADIAL_HOLD_MS_MAX,
    RADIAL_HOLD_MS_MIN,
    type HotkeySettings,
    type LanguageSetting,
    type ThemeSetting,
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

  const THEME_OPTIONS: readonly ThemeSetting[] = ['auto', 'light', 'dark'];
  const THUMB_STYLE_OPTIONS: readonly ThumbButtonStyle[] = [
    'pixstash',
    'heart',
  ];

  type EditableHotkey = keyof HotkeySettings;
  const HOTKEY_ACTIONS: EditableHotkey[] = [
    'stash',
    'stashWithPicker',
    'stashWork',
    'stashUser',
  ];

  let scrollEl = $state<HTMLElement | null>(null);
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

  const storageTotalBytes = $derived(
    totalUsageBytes !== null
      ? Math.max(totalUsageBytes, thumbBytes + archiveStats.thumbBytes)
      : thumbBytes + archiveStats.thumbBytes,
  );
  const storageOtherBytes = $derived(
    totalUsageBytes !== null
      ? Math.max(0, totalUsageBytes - thumbBytes - archiveStats.thumbBytes)
      : 0,
  );
  const thumbPct = $derived(
    storageTotalBytes > 0 ? (thumbBytes / storageTotalBytes) * 100 : 0,
  );
  const archiveThumbPct = $derived(
    storageTotalBytes > 0
      ? (archiveStats.thumbBytes / storageTotalBytes) * 100
      : 0,
  );
  const otherPct = $derived(
    storageTotalBytes > 0 ? (storageOtherBytes / storageTotalBytes) * 100 : 0,
  );

  // Reset scroll position and cancel hotkey recording when switching categories
  $effect(() => {
    void app.settingsCategory;
    recordingAction = null;
    if (scrollEl) scrollEl.scrollTop = 0;
  });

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
    void app.settings.keepPixivBookmarks;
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

<main class="settings" bind:this={scrollEl}>
  <div class="settings-inner">
    <header class="st-head">
      <h1>{app.tr(`settings.cat.${app.settingsCategory}`)}</h1>
      <p>{app.tr(`settings.catDesc.${app.settingsCategory}`)}</p>
    </header>

    {#if app.settingsCategory === 'general'}
      <!-- Appearance -->
      <section class="group">
        <h2>{app.tr('settings.section.appearance')}</h2>
        <div class="list">
          <div class="row">
            <div class="txt">
              <span>{app.tr('settings.theme')}</span>
              <p class="hint">{app.tr('settings.themeHint')}</p>
            </div>
            <div
              class="seg small"
              role="group"
              aria-label={app.tr('settings.theme')}
            >
              {#each THEME_OPTIONS as opt (opt)}
                <button
                  type="button"
                  aria-pressed={app.settings.theme === opt}
                  onclick={() => void app.updateSettings({ theme: opt })}
                >
                  {app.tr(`settings.theme.${opt}`)}
                </button>
              {/each}
            </div>
          </div>

          <div class="row">
            <div class="txt">
              <label for="setting-lang">{app.tr('library.language')}</label>
              <p class="hint">{app.tr('settings.languageHint')}</p>
            </div>
            <select
              id="setting-lang"
              class="select st-select"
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
        </div>
      </section>

      <!-- Library -->
      <section class="group">
        <h2>{app.tr('settings.section.library')}</h2>
        <div class="list">
          <div class="row">
            <div class="txt">
              <label for="setting-blur-r18">{app.tr('settings.blurR18')}</label>
            </div>
            <input
              id="setting-blur-r18"
              type="checkbox"
              role="switch"
              class="switch"
              aria-label={app.tr('settings.blurR18')}
              checked={app.settings.blurR18}
              onchange={(ev) =>
                void app.updateSettings({
                  blurR18: (ev.currentTarget as HTMLInputElement).checked,
                })}
            />
          </div>

          <div class="row">
            <div class="txt">
              <label for="setting-preview-hover">
                {app.tr('settings.previewOnHover')}
              </label>
            </div>
            <input
              id="setting-preview-hover"
              type="checkbox"
              role="switch"
              class="switch"
              aria-label={app.tr('settings.previewOnHover')}
              checked={app.settings.previewOnHover}
              onchange={(ev) =>
                void app.updateSettings({
                  previewOnHover: (ev.currentTarget as HTMLInputElement)
                    .checked,
                })}
            />
          </div>

          <div class="row">
            <div class="txt">
              <label for="setting-author-preview-hover">
                {app.tr('settings.authorPreviewOnHover')}
              </label>
            </div>
            <input
              id="setting-author-preview-hover"
              type="checkbox"
              role="switch"
              class="switch"
              aria-label={app.tr('settings.authorPreviewOnHover')}
              checked={app.settings.authorPreviewOnHover}
              onchange={(ev) =>
                void app.updateSettings({
                  authorPreviewOnHover: (ev.currentTarget as HTMLInputElement)
                    .checked,
                })}
            />
          </div>

          <div class="row">
            <div class="txt">
              <label for="setting-card-action">
                {app.tr('settings.showCardActionButton')}
              </label>
              <p class="hint">{app.tr('settings.showCardActionButtonHint')}</p>
            </div>
            <input
              id="setting-card-action"
              type="checkbox"
              role="switch"
              class="switch"
              aria-label={app.tr('settings.showCardActionButton')}
              checked={app.settings.showCardActionButton}
              onchange={(ev) =>
                void app.updateSettings({
                  showCardActionButton: (ev.currentTarget as HTMLInputElement)
                    .checked,
                })}
            />
          </div>

          <div class="row">
            <div class="txt">
              <label for="setting-show-subs">
                {app.tr('settings.showSubscriptionsInAll')}
              </label>
            </div>
            <input
              id="setting-show-subs"
              type="checkbox"
              role="switch"
              class="switch"
              aria-label={app.tr('settings.showSubscriptionsInAll')}
              checked={app.settings.showSubscriptionsInAll}
              onchange={(ev) =>
                void app.updateSettings({
                  showSubscriptionsInAll: (ev.currentTarget as HTMLInputElement)
                    .checked,
                })}
            />
          </div>
        </div>
      </section>
    {:else if app.settingsCategory === 'hotkeys'}
      <section class="group">
        <h2>{app.tr('settings.section.pixivPages')}</h2>
        <div class="list">
          {#each HOTKEY_ACTIONS as action (action)}
            {@const current = app.settings.hotkeys[action]}
            {@const def = DEFAULT_SETTINGS.hotkeys[action]}
            {@const isRecording = recordingAction === action}
            {@const pbdWarn = conflictsWithPbd(current)}
            {@const actionLabel = app.tr(`settings.hotkey.${action}`)}
            <div class="row">
              <div class="txt">
                <span>{actionLabel}</span>
                {#if hotkeyErrors[action]}
                  <p class="warn">
                    <Icon name="alert" size={14} />
                    <span>{hotkeyErrors[action]}</span>
                  </p>
                {:else if pbdWarn}
                  <p class="warn">
                    <Icon name="alert" size={14} />
                    <span>{app.tr('settings.hotkey.pbdWarning')}</span>
                  </p>
                {/if}
              </div>

              <div class="row-controls">
                <button
                  type="button"
                  class="kbd"
                  class:rec={isRecording}
                  aria-pressed={isRecording}
                  aria-label={app.tr('settings.hotkey.recordAria', {
                    name: actionLabel,
                    key: current,
                  })}
                  onclick={() => {
                    recordingAction = isRecording ? null : action;
                  }}
                >
                  {isRecording ? app.tr('settings.hotkey.recording') : current}
                </button>
                {#if current !== def}
                  <button
                    type="button"
                    class="icon-btn st-icon-btn"
                    aria-label={app.tr('settings.hotkey.resetTo', { key: def })}
                    title={app.tr('settings.hotkey.resetTo', { key: def })}
                    onclick={() => void resetHotkey(action)}
                  >
                    <Icon name="reset" size={16} />
                  </button>
                {:else}
                  <span class="reset-spacer" aria-hidden="true"></span>
                {/if}
              </div>
            </div>
          {/each}
        </div>
        <p class="group-hint">{app.tr('settings.hotkey.hint')}</p>
      </section>
    {:else if app.settingsCategory === 'pixiv'}
      <!-- Shown on Pixiv pages -->
      <section class="group">
        <h2>{app.tr('settings.section.pageElements')}</h2>
        <div class="list">
          <div class="row">
            <div class="txt">
              <label for="setting-stashed-markers">
                {app.tr('settings.showStashedMarkers')}
              </label>
            </div>
            <input
              id="setting-stashed-markers"
              type="checkbox"
              role="switch"
              class="switch"
              aria-label={app.tr('settings.showStashedMarkers')}
              checked={app.settings.showStashedMarkers}
              onchange={(ev) =>
                void app.updateSettings({
                  showStashedMarkers: (ev.currentTarget as HTMLInputElement)
                    .checked,
                })}
            />
          </div>

          <div class="row">
            <div class="txt">
              <label for="setting-pbd-badge">
                {app.tr('settings.showPbdBadge')}
              </label>
            </div>
            <input
              id="setting-pbd-badge"
              type="checkbox"
              role="switch"
              class="switch"
              aria-label={app.tr('settings.showPbdBadge')}
              checked={app.settings.showPbdBadge}
              onchange={(ev) =>
                void app.updateSettings({
                  showPbdBadge: (ev.currentTarget as HTMLInputElement).checked,
                })}
            />
          </div>

          <div class="row">
            <div class="txt">
              <label for="setting-library-btn">
                {app.tr('settings.showLibraryButton')}
              </label>
            </div>
            <input
              id="setting-library-btn"
              type="checkbox"
              role="switch"
              class="switch"
              aria-label={app.tr('settings.showLibraryButton')}
              checked={app.settings.showLibraryButton}
              onchange={(ev) =>
                void app.updateSettings({
                  showLibraryButton: (ev.currentTarget as HTMLInputElement)
                    .checked,
                })}
            />
          </div>

          <div class="row">
            <div class="txt">
              <label for="setting-image-stash">
                {app.tr('settings.showImageStashButtons')}
              </label>
            </div>
            <input
              id="setting-image-stash"
              type="checkbox"
              role="switch"
              class="switch"
              aria-label={app.tr('settings.showImageStashButtons')}
              checked={app.settings.showImageStashButtons}
              onchange={(ev) =>
                void app.updateSettings({
                  showImageStashButtons: (ev.currentTarget as HTMLInputElement)
                    .checked,
                })}
            />
          </div>

          <div class="row">
            <div class="txt">
              <label for="setting-thumb-stash">
                {app.tr('settings.showThumbStashButton')}
              </label>
            </div>
            <input
              id="setting-thumb-stash"
              type="checkbox"
              role="switch"
              class="switch"
              aria-label={app.tr('settings.showThumbStashButton')}
              checked={app.settings.showThumbStashButton}
              onchange={(ev) =>
                void app.updateSettings({
                  showThumbStashButton: (ev.currentTarget as HTMLInputElement)
                    .checked,
                })}
            />
          </div>

          <div class="row">
            <div class="txt">
              <label for="setting-author-stash">
                {app.tr('settings.showAuthorStashButton')}
              </label>
            </div>
            <input
              id="setting-author-stash"
              type="checkbox"
              role="switch"
              class="switch"
              aria-label={app.tr('settings.showAuthorStashButton')}
              checked={app.settings.showAuthorStashButton}
              onchange={(ev) =>
                void app.updateSettings({
                  showAuthorStashButton: (ev.currentTarget as HTMLInputElement)
                    .checked,
                })}
            />
          </div>
        </div>
      </section>

      <!-- Stash buttons and radial menu -->
      <section class="group">
        <h2>{app.tr('settings.section.stashButtons')}</h2>
        <div class="list">
          <div class="row">
            <div class="txt">
              <span>{app.tr('settings.thumbButtonStyle')}</span>
              <p class="hint">{app.tr('settings.thumbButtonStyleHint')}</p>
            </div>
            <div
              class="seg small"
              role="group"
              aria-label={app.tr('settings.thumbButtonStyle')}
            >
              {#each THUMB_STYLE_OPTIONS as style (style)}
                <button
                  type="button"
                  disabled={!app.settings.showThumbStashButton}
                  aria-pressed={app.settings.thumbButtonStyle === style}
                  onclick={() =>
                    void app.updateSettings({ thumbButtonStyle: style })}
                >
                  {app.tr(`settings.thumbButtonStyle.${style}`)}
                </button>
              {/each}
            </div>
          </div>

          <div class="row">
            <div class="txt">
              <label for="setting-radial-hold">
                {app.tr('settings.radialHoldMs')}
              </label>
              <p class="hint">{app.tr('settings.radialHoldMsHint')}</p>
            </div>
            <span class="numfield">
              <input
                id="setting-radial-hold"
                type="number"
                min={RADIAL_HOLD_MS_MIN}
                max={RADIAL_HOLD_MS_MAX}
                step="10"
                value={app.settings.radialHoldMs}
                onchange={onRadialHoldChange}
              />
              ms
            </span>
          </div>

          <div class="row">
            <div class="txt">
              <span>{app.tr('settings.radialFolderAction')}</span>
              <p class="hint">{app.tr('settings.radialFolderActionHint')}</p>
            </div>
            <div
              class="seg small"
              role="group"
              aria-label={app.tr('settings.radialFolderAction')}
            >
              {#each RADIAL_FOLDER_ACTIONS as action (action)}
                <button
                  type="button"
                  aria-pressed={app.settings.radialFolderAction === action}
                  onclick={() =>
                    void app.updateSettings({ radialFolderAction: action })}
                >
                  {app.tr(`settings.radialFolderAction.${action}`)}
                </button>
              {/each}
            </div>
          </div>

          {#if app.settings.thumbButtonStyle === 'heart'}
            <div class="row">
              <div class="txt">
                <label for="setting-heart-hold">
                  {app.tr('settings.heartHoldMs')}
                </label>
                <p class="hint">{app.tr('settings.heartHoldMsHint')}</p>
              </div>
              <span class="numfield">
                <input
                  id="setting-heart-hold"
                  type="number"
                  min={HEART_HOLD_MS_MIN}
                  max={HEART_HOLD_MS_MAX}
                  step="10"
                  disabled={!app.settings.showThumbStashButton}
                  value={app.settings.heartHoldMs}
                  onchange={onHeartHoldChange}
                />
                ms
              </span>
            </div>
          {/if}
        </div>
      </section>

      <!-- Network -->
      <section class="group">
        <h2>{app.tr('settings.section.network')}</h2>
        <div class="list">
          <div class="row">
            <div class="txt">
              <label for="setting-gap">{app.tr('settings.requestGap')}</label>
              <p class="hint">{app.tr('settings.requestGapHint')}</p>
            </div>
            <span class="numfield">
              <input
                id="setting-gap"
                type="number"
                min="200"
                max="10000"
                step="100"
                value={app.settings.requestGapMs}
                onchange={onRequestGapChange}
              />
              ms
            </span>
          </div>
        </div>
      </section>
    {:else if app.settingsCategory === 'archive'}
      <section class="statcard">
        <div class="acct acct-between">
          <div class="acct-text">
            <label for="setting-keep-bookmarks" class="card-label">
              {app.tr('settings.archive.keep')}
            </label>
            <p class="hint">{app.tr('settings.archive.keepHint')}</p>
          </div>
          <input
            id="setting-keep-bookmarks"
            type="checkbox"
            role="switch"
            class="switch"
            aria-label={app.tr('settings.archive.keep')}
            checked={app.settings.keepPixivBookmarks}
            onchange={(ev) =>
              void app.updateSettings({
                keepPixivBookmarks: (ev.currentTarget as HTMLInputElement)
                  .checked,
              })}
          />
        </div>

        {#if app.settings.keepPixivBookmarks}
          <div class="stats num">
            <div class="stat">
              <b>{archiveStats.archived}</b>
              <span>{app.tr('settings.archive.statKept')}</span>
            </div>
            <div class="stat">
              <b class:stat-danger={archiveStats.deleted > 0}>
                {archiveStats.deleted}
              </b>
              <span>{app.tr('settings.archive.statDeleted')}</span>
            </div>
            <div class="stat">
              <b>{archiveStats.removed}</b>
              <span>{app.tr('settings.archive.statRemoved')}</span>
            </div>
          </div>

          <div class="acct">
            <div class="acct-text scan-meta">
              {#if archiveScanning}
                <div class="status-line">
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
                <p class="status-text">
                  {app.tr(
                    !archiveLastScan.complete
                      ? 'settings.archive.lastScanIncomplete'
                      : 'settings.archive.lastScan',
                    {
                      mode: modeLabel,
                      time: formatDate(archiveLastScan.at, app.activeLang),
                    },
                  )}
                </p>
                <p class="hint">{formatScanCounts(archiveLastScan.counts)}</p>
              {:else}
                <p class="status-text">
                  {app.tr('settings.archive.neverScanned')}
                </p>
              {/if}

              <p class="hint">
                {app.tr('settings.archive.thumbStorage', {
                  count: archiveStats.thumbCount,
                  size: formatBytes(archiveStats.thumbBytes),
                })}
              </p>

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
                <p class="warn">
                  <Icon name="alert" size={14} />
                  <span>
                    {app.tr('settings.archive.unfinished', {
                      mode: unfinishedModeLabel,
                      time: formatDate(
                        archiveUnfinished.startedAt,
                        app.activeLang,
                      ),
                      phase: unfinishedPhaseLabel,
                    })}
                  </span>
                </p>
              {/if}

              {#if archiveError}
                <p class="status-error">{archiveError}</p>
              {/if}
            </div>

            <div class="btn-group">
              {#if !archiveScanning && archiveUnfinished}
                {@const unfinishedMode = archiveUnfinished.mode}
                <button
                  type="button"
                  class="st-btn primary"
                  onclick={() => void startArchiveScan(unfinishedMode, true)}
                >
                  {app.tr('settings.archive.continue')}
                </button>
                <button
                  type="button"
                  class="st-btn"
                  onclick={() => void startArchiveScan(unfinishedMode, false)}
                >
                  {app.tr('settings.archive.startOver')}
                </button>
              {:else}
                <button
                  type="button"
                  class="st-btn"
                  title={app.tr('settings.archive.quickScanTooltip')}
                  disabled={archiveScanning}
                  onclick={() => void startArchiveScan('quick')}
                >
                  {app.tr('settings.archive.quickScan')}
                </button>
                <button
                  type="button"
                  class="st-btn primary"
                  title={app.tr('settings.archive.fullScanTooltip')}
                  disabled={archiveScanning}
                  onclick={() => void startArchiveScan('full')}
                >
                  {app.tr('settings.archive.fullScan')}
                </button>
                {#if archiveScanning}
                  <button
                    type="button"
                    class="st-btn"
                    onclick={() => void cancelArchiveScan()}
                  >
                    {app.tr('settings.archive.cancel')}
                  </button>
                {/if}
              {/if}
            </div>
          </div>
        {/if}
      </section>

      <section class="group">
        <h2 class="danger">{app.tr('settings.section.dangerZone')}</h2>
        <div class="list danger">
          <div class="row">
            <div class="txt">
              <span>{app.tr('settings.archive.deleteArchive')}</span>
              <p class="hint">{app.tr('settings.archive.deleteArchiveHint')}</p>
            </div>
            <button
              type="button"
              class="st-btn danger"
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
        </div>
      </section>
    {:else if app.settingsCategory === 'storage'}
      <!-- Usage card -->
      <section class="statcard">
        <div class="acct acct-between">
          <b>
            {app.tr('settings.thumbs.totalStorage', {
              size: formatBytes(storageTotalBytes),
            })}
          </b>
          <b class="num total-size">{formatBytes(storageTotalBytes)}</b>
        </div>

        <div class="usage" aria-hidden="true">
          {#if thumbPct > 0}
            <span class="bar-thumbs" style="width: {thumbPct}%"></span>
          {/if}
          {#if archiveThumbPct > 0}
            <span class="bar-archive" style="width: {archiveThumbPct}%"></span>
          {/if}
          {#if otherPct > 0}
            <span class="bar-other" style="width: {otherPct}%"></span>
          {/if}
        </div>

        <div class="legend num">
          <span>
            <i class="swatch-thumbs"></i>
            {app.tr('settings.section.thumbnails')} {formatBytes(thumbBytes)}
          </span>
          <span>
            <i class="swatch-archive"></i>
            {app.tr('settings.section.bookmarkArchive')}
            {formatBytes(archiveStats.thumbBytes)}
          </span>
          {#if totalUsageBytes !== null}
            <span>
              <i class="swatch-other"></i>
              {app.tr('settings.storage.other')}
              {formatBytes(storageOtherBytes)}
            </span>
          {/if}
        </div>
      </section>

      <!-- Thumbnail cache -->
      <section class="group">
        <h2>{app.tr('settings.section.thumbnails')}</h2>
        <div class="list">
          <div class="row">
            <div class="txt">
              <label for="setting-cache-thumbs">
                {app.tr('settings.thumbs.cacheLocally')}
              </label>
              <p class="hint">
                {app.tr('settings.thumbs.usage', {
                  count: thumbCount,
                  size: formatBytes(thumbBytes),
                })}
              </p>
            </div>
            <input
              id="setting-cache-thumbs"
              type="checkbox"
              role="switch"
              class="switch"
              aria-label={app.tr('settings.thumbs.cacheLocally')}
              checked={app.settings.cacheThumbnails}
              onchange={(ev) =>
                void app.updateSettings({
                  cacheThumbnails: (ev.currentTarget as HTMLInputElement)
                    .checked,
                })}
            />
          </div>

          <div class="row">
            <div class="txt">
              <span>{app.tr('settings.thumbs.downloadMissing')}</span>
              <p class="hint">{app.tr('settings.thumbs.missingHint')}</p>
            </div>
            <button
              type="button"
              class="st-btn"
              disabled={pendingThumbs > 0}
              onclick={() => void downloadMissing()}
            >
              {#if pendingThumbs > 0}
                <span class="spinner" aria-hidden="true"></span>
                {app.tr('settings.thumbs.downloading', {
                  pending: pendingThumbs,
                })}
              {:else}
                {app.tr('settings.thumbs.downloadMissing')}
              {/if}
            </button>
          </div>
        </div>
      </section>

      <!-- Danger zone -->
      <section class="group">
        <h2 class="danger">{app.tr('settings.section.dangerZone')}</h2>
        <div class="list danger">
          <div class="row">
            <div class="txt">
              <span>{app.tr('settings.thumbs.clearCache')}</span>
              <p class="hint">{app.tr('settings.thumbs.clearCacheHint')}</p>
            </div>
            <button
              type="button"
              class="st-btn danger"
              disabled={thumbCount === 0}
              onclick={() => void clearCache()}
            >
              {app.tr('settings.thumbs.clearCache')}
            </button>
          </div>
        </div>
      </section>
    {:else if app.settingsCategory === 'cloud'}
      <!-- Cloud account card -->
      {#if cloudConfigured}
        <section class="statcard">
          {#if !app.cloudAccount}
            <div class="acct">
              <span class="avatar" aria-hidden="true">
                <Icon name="cloud" size={22} />
              </span>
              <div class="acct-text">
                <b>{app.tr('settings.section.cloud')}</b>
                <p class="status-text">{app.tr('settings.cloud.intro')}</p>
                {#if signInError}
                  <p class="status-error">{signInError}</p>
                {/if}
              </div>
              <button
                type="button"
                class="st-btn primary"
                disabled={signingIn}
                onclick={() => void handleSignIn()}
              >
                {app.tr('settings.cloud.signIn')}
              </button>
            </div>
          {:else}
            <div class="acct">
              <span class="avatar" aria-hidden="true">
                <Icon name="cloud" size={22} />
              </span>
              <div class="acct-text">
                <b>{app.tr('settings.section.cloud')}</b>
                <p class="status-text">
                  {app.tr('settings.cloud.signedInAs', {
                    email: app.cloudAccount.email,
                  })}
                </p>

                {#if syncStatus.running}
                  <p class="hint status-line">
                    <span class="spinner" aria-hidden="true"></span>
                    <span>{app.tr('settings.cloud.syncing')}</span>
                  </p>
                {:else if syncStatus.lastError}
                  <div class="status-error-row">
                    <span class="status-error">
                      {cloudErrorMessage(syncStatus.lastError)}
                    </span>
                    {#if syncStatus.lastError === 'authRequired'}
                      <button
                        type="button"
                        class="st-btn st-btn-sm primary"
                        disabled={signingIn}
                        onclick={() => void handleSignIn()}
                      >
                        {app.tr('settings.cloud.signInAgain')}
                      </button>
                    {/if}
                  </div>
                {:else if syncStatus.lastSuccessAt}
                  <p class="hint">
                    <span class="dot" aria-hidden="true"></span>
                    {app.tr('settings.cloud.lastSynced', {
                      time: formatDate(syncStatus.lastSuccessAt, app.activeLang),
                    })}
                  </p>
                {:else}
                  <p class="hint">{app.tr('settings.cloud.neverSynced')}</p>
                {/if}

                {#if publishError}
                  <p class="status-error">
                    {app.tr('settings.cloud.publishError', {
                      error: cloudErrorMessage(publishError),
                    })}
                  </p>
                {/if}

                {#if signInError}
                  <p class="status-error">{signInError}</p>
                {/if}
              </div>

              <div class="btn-group">
                <button
                  type="button"
                  class="st-btn primary"
                  disabled={syncStatus.running || signingIn}
                  onclick={() => void runCloudSync()}
                >
                  {app.tr('settings.cloud.syncNow')}
                </button>
                <button
                  type="button"
                  class="st-btn"
                  disabled={syncStatus.running || signingIn}
                  onclick={() => void handleSignOut()}
                >
                  {app.tr('settings.cloud.signOut')}
                </button>
              </div>
            </div>
          {/if}
        </section>

        <!-- Sync group -->
        {#if app.cloudAccount}
          <section class="group">
            <h2>{app.tr('settings.section.sync')}</h2>
            <div class="list">
              <div class="row">
                <div class="txt">
                  <label for="setting-auto-sync">
                    {app.tr('settings.cloud.autoSync')}
                  </label>
                  <p class="hint">{app.tr('settings.cloud.autoSyncHint')}</p>
                </div>
                <input
                  id="setting-auto-sync"
                  type="checkbox"
                  role="switch"
                  class="switch"
                  aria-label={app.tr('settings.cloud.autoSync')}
                  checked={app.settings.autoSync}
                  onchange={(ev) =>
                    void app.updateSettings({
                      autoSync: (ev.currentTarget as HTMLInputElement).checked,
                    })}
                />
              </div>

              {#if app.publications.length === 0}
                <div class="row">
                  <div class="txt">
                    <span>{app.tr('settings.cloud.publishedHeading')}</span>
                    <p class="hint">{app.tr('settings.cloud.noPublications')}</p>
                  </div>
                </div>
              {:else}
                <div class="row pub-header-row">
                  <div class="txt">
                    <span>{app.tr('settings.cloud.publishedHeading')}</span>
                  </div>
                </div>
                {#each app.publications as pub (pub.id)}
                  {@const info = publicationLabel(pub)}
                  <div class="row">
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
                    <div class="btn-group">
                      <button
                        type="button"
                        class="st-btn st-btn-sm"
                        onclick={() => void copyPublicationLink(pub)}
                      >
                        {app.tr('publish.copyLink')}
                      </button>
                      <button
                        type="button"
                        class="st-btn st-btn-sm danger"
                        onclick={() => void stopPublication(pub)}
                      >
                        {app.tr('publish.stopPublishing')}
                      </button>
                    </div>
                  </div>
                {/each}
              {/if}
            </div>
          </section>
        {/if}
      {/if}

      <!-- Backup files group -->
      <section class="group">
        <h2>{app.tr('settings.section.backupFiles')}</h2>
        <div class="list">
          <div class="row">
            <div class="txt">
              <span>{app.tr('settings.backup.export')}</span>
              <p class="hint">{app.tr('settings.backup.exportHint')}</p>
            </div>
            <button
              type="button"
              class="st-btn"
              onclick={() =>
                app.openExport({ type: 'all' }, app.tr('export.scope.all'))}
            >
              {app.tr('settings.backup.exportLibrary')}
            </button>
          </div>

          <div class="row">
            <div class="txt">
              <span>{app.tr('settings.backup.import')}</span>
              <p class="hint">{app.tr('settings.backup.importHint')}</p>
            </div>
            <div class="btn-group">
              <button
                type="button"
                class="st-btn"
                onclick={() => libraryImportInputEl?.click()}
              >
                <Icon name="import" size={15} />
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
                class="st-btn"
                onclick={() => partImportInputEl?.click()}
              >
                <Icon name="import" size={15} />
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
                class="st-btn"
                onclick={() => app.openLinkImport()}
              >
                <Icon name="link" size={15} />
                {app.tr('settings.backup.importLink')}
              </button>
            </div>
          </div>
        </div>
      </section>
    {/if}
  </div>
</main>

<style>
  .settings {
    flex: 1;
    min-width: 0;
    height: 100%;
    overflow-y: auto;
    padding: 36px 48px 80px;
    background: var(--bg-canvas);
  }

  .settings-inner {
    max-width: 760px;
    display: flex;
    flex-direction: column;
    gap: 28px;
  }

  .st-head h1 {
    margin: 0;
    font-size: 24px;
    font-weight: 700;
    line-height: 32px;
    color: var(--text-1);
  }

  .st-head p {
    margin: 4px 0 0;
    font-size: 14px;
    color: var(--text-3);
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .group > h2 {
    margin: 0 4px;
    font-size: 13px;
    font-weight: 600;
    line-height: 20px;
    color: var(--text-3);
  }

  .group > h2.danger {
    color: var(--color-danger);
  }

  .group-hint {
    margin: 0 4px;
    font-size: 12px;
    line-height: 18px;
    color: var(--text-3);
  }

  .list {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    overflow: hidden;
    background: var(--bg-raised);
  }

  .list.danger {
    border-color: color-mix(in srgb, var(--color-danger) 38%, transparent);
    background: var(--color-danger-tint);
  }

  .row {
    display: flex;
    align-items: center;
    gap: 12px 24px;
    padding: 14px 18px;
    flex-wrap: wrap;
  }

  .row + .row {
    border-top: 1px solid var(--border);
  }

  .row .txt {
    flex: 1 1 260px;
    min-width: 0;
  }

  .row .txt label {
    cursor: pointer;
  }

  .hint {
    margin: 2px 0 0;
    font-size: 12px;
    line-height: 18px;
    color: var(--text-3);
  }

  .warn {
    margin: 4px 0 0;
    font-size: 12px;
    line-height: 18px;
    color: var(--color-warning);
    display: flex;
    gap: 6px;
    align-items: center;
  }

  .row-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .btn-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  /* Switch matching prototype dimensions */
  input.switch {
    appearance: none;
    -webkit-appearance: none;
    flex: none;
    width: 44px;
    height: 26px;
    border-radius: var(--radius-full);
    background: var(--border-strong);
    position: relative;
    cursor: pointer;
    margin: 0;
    transition: background-color var(--dur-fast) var(--ease-standard);
  }

  input.switch::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--color-on-brand);
    box-shadow: var(--shadow-hover);
    transition: transform var(--dur-fast) var(--ease-standard);
  }

  input.switch:checked {
    background: var(--color-brand);
  }

  input.switch:checked::after {
    transform: translateX(18px);
  }

  /* Segmented control */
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
    font-size: 13px;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color var(--dur-fast) var(--ease-standard),
      color var(--dur-fast) var(--ease-standard);
  }

  .seg.small button {
    min-height: 28px;
    padding: 0 12px;
  }

  .seg button:hover:not(:disabled) {
    color: var(--text-1);
  }

  .seg button:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .seg button[aria-pressed='true'] {
    background: var(--bg-raised);
    color: var(--text-1);
    font-weight: 600;
    box-shadow:
      var(--shadow-hover),
      0 0 0 1px var(--border);
  }

  /* Buttons */
  .st-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 34px;
    padding: 0 14px;
    border-radius: var(--radius-full);
    border: 1px solid var(--border-strong);
    background: transparent;
    color: var(--text-1);
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color var(--dur-fast) var(--ease-standard),
      border-color var(--dur-fast) var(--ease-standard),
      color var(--dur-fast) var(--ease-standard);
  }

  .st-btn:hover:not(:disabled) {
    background: var(--fill-hover);
  }

  .st-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .st-btn-sm {
    min-height: 28px;
    padding: 0 12px;
    font-size: 12px;
  }

  .st-btn.primary {
    background: var(--color-brand);
    border-color: var(--color-brand);
    color: var(--color-on-brand);
    font-weight: 600;
  }

  .st-btn.primary:hover:not(:disabled) {
    background: var(--color-brand-hover);
    border-color: var(--color-brand-hover);
  }

  .st-btn.danger {
    border-color: color-mix(in srgb, var(--color-danger) 42%, transparent);
    color: var(--color-danger);
    background: transparent;
  }

  .st-btn.danger:hover:not(:disabled) {
    background: var(--color-danger-tint);
  }

  .st-icon-btn {
    width: 32px;
    height: 32px;
    border-radius: var(--radius-md);
  }

  .reset-spacer {
    display: inline-block;
    width: 32px;
    flex-shrink: 0;
  }

  /* Key chip */
  .kbd {
    min-width: 120px;
    height: 36px;
    padding: 0 14px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--bg-canvas);
    color: var(--text-1);
    font-family: var(--font-mono);
    font-size: 13px;
    cursor: pointer;
    transition:
      background-color var(--dur-fast) var(--ease-standard),
      border-color var(--dur-fast) var(--ease-standard),
      color var(--dur-fast) var(--ease-standard);
  }

  .kbd:hover {
    background: var(--fill-hover);
  }

  .kbd.rec {
    border-color: var(--color-brand);
    background: var(--color-brand-tint);
    color: var(--color-brand);
  }

  /* Select and number inputs */
  .st-select {
    height: 36px;
    padding: 0 32px 0 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-canvas);
  }

  .numfield {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--text-3);
    font-size: 13px;
    flex-shrink: 0;
  }

  .numfield input {
    width: 96px;
    height: 36px;
    padding: 0 10px;
    text-align: right;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--bg-canvas);
    color: var(--text-1);
    font-variant-numeric: tabular-nums;
  }

  .numfield input:focus {
    outline: none;
    border-color: var(--color-brand);
    box-shadow: var(--focus-ring);
  }

  .numfield input:disabled {
    opacity: 0.45;
  }

  /* Stat / account cards */
  .statcard {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 18px;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--bg-raised);
  }

  .card-label {
    font-weight: 600;
    cursor: pointer;
  }

  .stats {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
  }

  .stat {
    padding: 12px 14px;
    border-radius: var(--radius-md);
    background: var(--fill);
  }

  .stat b {
    display: block;
    font-size: 22px;
    line-height: 28px;
  }

  .stat b.stat-danger {
    color: var(--color-danger);
  }

  .stat span {
    font-size: 12px;
    color: var(--text-3);
  }

  .num {
    font-variant-numeric: tabular-nums;
  }

  .total-size {
    font-size: 22px;
    line-height: 28px;
  }

  /* Storage bar and legend */
  .usage {
    display: flex;
    height: 10px;
    border-radius: var(--radius-full);
    overflow: hidden;
    background: var(--fill);
  }

  .bar-thumbs,
  .swatch-thumbs {
    background: var(--color-brand);
  }

  .bar-archive,
  .swatch-archive {
    background: var(--color-warning);
  }

  .bar-other,
  .swatch-other {
    background: var(--text-4);
  }

  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 20px;
    font-size: 13px;
    color: var(--text-2);
  }

  .legend i {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 3px;
    margin-right: 6px;
    vertical-align: -1px;
  }

  /* Account / action rows inside statcard */
  .acct {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
  }

  .acct-between {
    justify-content: space-between;
  }

  .acct-text {
    flex: 1 1 220px;
    min-width: 0;
  }

  .scan-meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .avatar {
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: var(--color-brand-tint);
    color: var(--color-brand);
    display: grid;
    place-items: center;
    flex: none;
  }

  .dot {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--color-success);
    margin-right: 6px;
  }

  .status-text {
    margin: 2px 0 0;
    font-size: 13px;
    line-height: 20px;
    color: var(--text-2);
  }

  .status-line {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--text-2);
  }

  .status-error-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 4px;
  }

  .status-error {
    margin: 4px 0 0;
    font-size: 13px;
    line-height: 20px;
    color: var(--color-danger);
  }

  .status-error-row .status-error {
    margin: 0;
  }

  /* Published items */
  .pub-header-row {
    padding-bottom: 10px;
    font-weight: 600;
  }

  .pub-name-wrap {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1 1 200px;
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

  @media (max-width: 760px) {
    .settings {
      padding: 20px 16px 64px;
    }

    .stats {
      grid-template-columns: repeat(1, minmax(0, 1fr));
    }
  }
</style>
