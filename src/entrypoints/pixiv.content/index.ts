import { createHoverTracker, resolveTarget } from '../../content/target';
import { showToast } from '../../content/toast';
import { isTypingTarget, matchesHotkey } from '../../lib/hotkey';
import { resolveLanguage, setLanguage, t } from '../../lib/i18n';
import { sendRequest, type NewItem } from '../../lib/messages';
import { fetchWorkSnapshot, partialWorkSnapshot } from '../../lib/pixiv/api';
import {
  DEFAULT_SETTINGS,
  getSettings,
  onSettingsChanged,
  type Settings,
} from '../../lib/settings';
import { itemKey, UNSORTED_FOLDER_ID } from '../../lib/types';

export default defineContentScript({
  matches: ['*://www.pixiv.net/*'],
  runAt: 'document_idle',
  main() {
    let settings: Settings = {
      ...DEFAULT_SETTINGS,
      hotkeys: { ...DEFAULT_SETTINGS.hotkeys },
    };

    const applySettings = (next: Settings) => {
      settings = next;
      setLanguage(resolveLanguage(next.language));
    };

    void getSettings().then(applySettings);
    onSettingsChanged(applySettings);

    const hoverTracker = createHoverTracker();
    const inFlight = new Set<string>();

    async function stashWork(illustId: string): Promise<void> {
      const key = itemKey.work(illustId);
      if (inFlight.has(key)) return;
      inFlight.add(key);

      try {
        let partial = false;
        let snapshot;
        try {
          snapshot = await fetchWorkSnapshot(illustId);
        } catch {
          partial = true;
          snapshot = partialWorkSnapshot(illustId);
        }

        const item: NewItem = {
          key,
          type: 'work',
          pixivId: illustId,
          snapshot,
          ...(partial ? { needsRefresh: true } : {}),
        };

        const res = await sendRequest({
          type: 'stash',
          item,
          folderIds: [UNSORTED_FOLDER_ID],
        });

        const folderName = t('folder.unsorted');
        const title = snapshot.title || t('untitled');

        if (!res.ok) {
          showToast(t('toast.error', { message: res.error }), 'error');
        } else if (res.status === 'created') {
          if (partial) {
            showToast(t('toast.savedPartial', { folder: folderName }), 'info');
          } else {
            showToast(
              t('toast.saved', { title, folder: folderName }),
              'success',
            );
          }
        } else if (res.addedFolderIds.length === 0) {
          showToast(t('toast.alreadyIn', { title, folder: folderName }), 'info');
        } else {
          showToast(t('toast.saved', { title, folder: folderName }), 'success');
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        showToast(t('toast.error', { message }), 'error');
      } finally {
        inFlight.delete(key);
      }
    }

    window.addEventListener(
      'keydown',
      (ev) => {
        if (ev.repeat) return;
        if (isTypingTarget(document.activeElement)) return;

        const isStash =
          matchesHotkey(ev, settings.hotkeys.stash) ||
          matchesHotkey(ev, settings.hotkeys.stashWork);
        if (!isStash) return;

        ev.preventDefault();
        ev.stopPropagation();

        const target = resolveTarget(hoverTracker.getHovered(), window.location);
        if (!target) {
          showToast(t('toast.noTarget'), 'info');
          return;
        }

        void stashWork(target.illustId);
      },
      true,
    );
  },
});
