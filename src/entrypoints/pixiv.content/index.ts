import {
  handleStashAction,
  handleStashUserAction,
  handleStashWithPickerAction,
  handleStashWorkAction,
} from '../../content/actions';
import {
  createMarkersController,
  createStashStateStore,
} from '../../content/markers';
import { createPbdBadge } from '../../content/pbdBadge';
import { isPickerOpen } from '../../content/picker';
import { createHoverTracker } from '../../content/target';
import { isTypingTarget, matchesHotkey } from '../../lib/hotkey';
import { resolveLanguage, setLanguage } from '../../lib/i18n';
import {
  sendRequest,
  type DbChangedMessage,
  type WorkStashState,
} from '../../lib/messages';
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
    const hoverTracker = createHoverTracker();

    const applySettings = (next: Settings) => {
      settings = next;
      setLanguage(resolveLanguage(next.language));
      markers.setEnabled(next.showStashedMarkers);
      pbdBadge.setEnabled(next.showPbdBadge);
      pbdBadge.refresh();
    };

    applySettings(settings);
    void getSettings().then(applySettings);
    onSettingsChanged(applySettings);

    browser.runtime.onMessage.addListener((msg) => {
      if (isDbChangedMessage(msg)) {
        markers.handleDbChanged(msg);
      }
    });

    window.addEventListener(
      'keydown',
      (ev) => {
        if (ev.repeat || ev.isComposing) return;
        if (isPickerOpen()) return;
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
