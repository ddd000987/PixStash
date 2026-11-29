import {
  handleAuthorButtonClick,
  handleAuthorButtonRadial,
  handleImageButtonClick,
  handleImageButtonRadial,
  handleThumbButtonClick,
  handleThumbButtonRadial,
  handleStashAction,
  handleStashUserAction,
  handleStashWithPickerAction,
  handleStashWorkAction,
  isStashMenuOpen,
  setRadialFolderAction,
} from '../../content/actions';
import { createBookmarkArchiveController } from '../../content/bookmarkArchive';
import { handleFetchJsonInTab } from '../../content/fetchJson';
import {
  createMarkersController,
  createStashStateStore,
} from '../../content/markers';
import { createAuthorStashButton } from '../../content/authorStashButton';
import { createImageStashButtons } from '../../content/imageStashButtons';
import { createLibraryButton } from '../../content/libraryButton';
import { createThumbStashButton } from '../../content/thumbStashButton';
import { createPbdBadge } from '../../content/pbdBadge';
import {
  buildImageItem,
  buildUserItem,
  buildWorkItem,
  getImageSnapshot,
  getUserSnapshot,
  getWorkSnapshot,
} from '../../content/snapshots';
import { createHoverTracker } from '../../content/target';
import { isTypingTarget, matchesHotkey } from '../../lib/hotkey';
import { resolveLanguage, setLanguage } from '../../lib/i18n';
import {
  sendRequest,
  type DbChangedMessage,
  type FetchJsonInTabMessage,
  type FetchSnapshotInTabMessage,
  type FetchSnapshotInTabResult,
  type WorkStashState,
} from '../../lib/messages';
import { itemKey } from '../../lib/types';
import {
  DEFAULT_SETTINGS,
  getSettings,
  onSettingsChanged,
  type Settings,
} from '../../lib/settings';

function isDbChangedMessage(msg: unknown): msg is DbChangedMessage {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    (msg as { type?: unknown }).type === 'dbChanged' &&
    Array.isArray((msg as { keys?: unknown }).keys)
  );
}

function isFetchSnapshotInTabMessage(
  msg: unknown,
): msg is FetchSnapshotInTabMessage {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    (msg as { type?: unknown }).type === 'fetchSnapshotInTab'
  );
}

function isFetchJsonInTabMessage(msg: unknown): msg is FetchJsonInTabMessage {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    (msg as { type?: unknown }).type === 'fetchJsonInTab'
  );
}

async function handleFetchSnapshotInTab(
  msg: FetchSnapshotInTabMessage,
): Promise<FetchSnapshotInTabResult> {
  try {
    if (msg.kind === 'work') {
      const { snapshot, partial, notFound } = await getWorkSnapshot(msg.id);
      if (notFound) return { ok: false, error: 'notFound' };
      if (partial) return { ok: false, error: 'fetchFailed' };
      return { ok: true, item: buildWorkItem(msg.id, snapshot, false) };
    }
    if (msg.kind === 'image') {
      const page = msg.page ?? 0;
      const { snapshot, partial, notFound } = await getImageSnapshot(
        msg.id,
        page,
      );
      if (notFound) return { ok: false, error: 'notFound' };
      if (partial) return { ok: false, error: 'fetchFailed' };
      return {
        ok: true,
        item: buildImageItem(msg.id, page, false, snapshot, false),
      };
    }
    if (msg.kind === 'user') {
      const { snapshot, partial } = await getUserSnapshot(msg.id);
      if (partial) return { ok: false, error: 'fetchFailed' };
      return { ok: true, item: buildUserItem(msg.id, snapshot, false) };
    }
    return { ok: false, error: 'fetchFailed' };
  } catch (err) {
    return {
      ok: false,
      error: 'fetchFailed',
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export default defineContentScript({
  matches: ['*://www.pixiv.net/*'],
  runAt: 'document_idle',
  main() {
    let settings: Settings = {
      ...DEFAULT_SETTINGS,
      hotkeys: { ...DEFAULT_SETTINGS.hotkeys },
    };

    const store = createStashStateStore(
      async (ids): Promise<Record<string, WorkStashState>> => {
        const res = await sendRequest({ type: 'getStashState', illustIds: ids });
        return res.ok ? res.states : {};
      },
    );

    const markers = createMarkersController(store);
    const pbdBadge = createPbdBadge(store);
    const libraryButton = createLibraryButton();
    const holdMs = () => settings.radialHoldMs;
    const imageButtons = createImageStashButtons({
      store,
      onClick: handleImageButtonClick,
      onRadial: handleImageButtonRadial,
      holdMs,
    });
    const thumbButton = createThumbStashButton({
      store,
      onClick: handleThumbButtonClick,
      onRadial: (illustId) => handleThumbButtonRadial(illustId),
      holdMs,
      heartHoldMs: () => settings.heartHoldMs,
    });
    const authorButton = createAuthorStashButton({
      isStashed: async (userId) => {
        const res = await sendRequest({
          type: 'getItemState',
          key: itemKey.user(userId),
        });
        return res.ok && res.exists;
      },
      onClick: handleAuthorButtonClick,
      onRadial: handleAuthorButtonRadial,
      holdMs,
    });
    const bookmarkArchive = createBookmarkArchiveController({
      getArchivedBookmarks: async (ids) => {
        const res = await sendRequest({
          type: 'getArchivedBookmarks',
          ids,
        });
        return res.ok ? res.bookmarks : {};
      },
    });
    const hoverTracker = createHoverTracker();

    const applySettings = (next: Settings) => {
      settings = next;
      setLanguage(resolveLanguage(next.language));
      setRadialFolderAction(next.radialFolderAction);
      markers.setEnabled(next.showStashedMarkers);
      pbdBadge.setEnabled(next.showPbdBadge);
      pbdBadge.refresh();
      libraryButton.setEnabled(next.showLibraryButton);
      libraryButton.refresh();
      imageButtons.setEnabled(next.showImageStashButtons);
      imageButtons.refresh();
      thumbButton.setStyle(next.thumbButtonStyle);
      thumbButton.setEnabled(next.showThumbStashButton);
      thumbButton.refresh();
      authorButton.setEnabled(next.showAuthorStashButton);
      authorButton.refresh();
      bookmarkArchive.setEnabled(next.keepPixivBookmarks);
    };

    applySettings(settings);
    void getSettings().then(applySettings);
    onSettingsChanged(applySettings);

    browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (isDbChangedMessage(msg)) {
        markers.handleDbChanged(msg);
        authorButton.handleDbChanged(msg);
        return undefined;
      }
      if (isFetchSnapshotInTabMessage(msg)) {
        void handleFetchSnapshotInTab(msg).then(sendResponse);
        return true;
      }
      if (isFetchJsonInTabMessage(msg)) {
        void handleFetchJsonInTab(msg).then(sendResponse);
        return true;
      }
      return undefined;
    });

    window.addEventListener(
      'keydown',
      (ev) => {
        if (ev.repeat || ev.isComposing) return;
        if (isStashMenuOpen()) return;
        if (isTypingTarget(document.activeElement)) return;

        const hovered = hoverTracker.getHovered();

        if (matchesHotkey(ev, settings.hotkeys.stash)) {
          ev.preventDefault();
          ev.stopPropagation();
          handleStashAction(hovered, window.location);
        } else if (matchesHotkey(ev, settings.hotkeys.stashWithPicker)) {
          ev.preventDefault();
          ev.stopPropagation();
          handleStashWithPickerAction(hovered, window.location);
        } else if (matchesHotkey(ev, settings.hotkeys.stashWork)) {
          ev.preventDefault();
          ev.stopPropagation();
          handleStashWorkAction(hovered, window.location);
        } else if (matchesHotkey(ev, settings.hotkeys.stashUser)) {
          ev.preventDefault();
          ev.stopPropagation();
          handleStashUserAction(hovered, window.location);
        }
      },
      true,
    );
  },
});
