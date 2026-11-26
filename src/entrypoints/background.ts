import { db, ensureUnsortedFolder } from '../lib/db';
import {
  isRequest,
  type AnyRequest,
  type AnyResponse,
  type DbChangedMessage,
} from '../lib/messages';
import {
  createFolder,
  getItemState,
  getStashState,
  listFolders,
  removeItems,
  updateMemberships,
} from '../lib/repo';
import { stashItem } from '../lib/stash';

const PXIMG_REFERER_RULE_ID = 1;

async function registerPximgRefererRule(): Promise<void> {
  await browser.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [PXIMG_REFERER_RULE_ID],
    addRules: [
      {
        id: PXIMG_REFERER_RULE_ID,
        priority: 1,
        action: {
          type: 'modifyHeaders' as const,
          requestHeaders: [
            {
              header: 'Referer',
              operation: 'set' as const,
              value: 'https://www.pixiv.net/',
            },
          ],
        },
        condition: {
          requestDomains: ['i.pximg.net'],
          initiatorDomains: [browser.runtime.id],
          resourceTypes: ['image' as const, 'xmlhttprequest' as const],
        },
      },
    ],
  });
}

async function openOrFocusLibrary(): Promise<void> {
  const libraryUrl = browser.runtime.getURL('/library.html');
  // tabs.query({ url }) silently ignores the filter without the "tabs"
  // permission, so look up our own extension pages with getContexts instead.
  const contexts = await browser.runtime.getContexts({
    contextTypes: [browser.runtime.ContextType.TAB],
    documentUrls: [libraryUrl],
  });
  const existing = contexts.find((c) => c.tabId >= 0);
  if (existing) {
    await browser.tabs.update(existing.tabId, { active: true });
    if (existing.windowId >= 0) {
      await browser.windows.update(existing.windowId, { focused: true });
    }
    return;
  }
  await browser.tabs.create({ url: libraryUrl });
}

async function broadcastDbChanged(
  keys: string[],
  foldersChanged?: boolean,
): Promise<void> {
  const message: DbChangedMessage = {
    type: 'dbChanged',
    keys,
    ...(foldersChanged ? { foldersChanged: true } : {}),
  };
  const tabs = await browser.tabs.query({ url: '*://www.pixiv.net/*' });
  for (const tab of tabs) {
    if (tab.id !== undefined) {
      browser.tabs.sendMessage(tab.id, message).catch(() => {
        // Ignore tabs without an active content script.
      });
    }
  }
}

export default defineBackground(() => {
  void ensureUnsortedFolder(db);
  void registerPximgRefererRule();

  browser.action.onClicked.addListener(() => {
    void openOrFocusLibrary();
  });

  // Use sendResponse + `return true`: returning a Promise from the listener is
  // not supported by every Chromium version we target.
  browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!isRequest(msg)) return undefined;

    void handleRequest(msg).then(sendResponse);
    return true;
  });
});

async function handleRequest(msg: AnyRequest): Promise<AnyResponse> {
  try {
    switch (msg.type) {
      case 'stash': {
        await ensureUnsortedFolder(db);
        const result = await stashItem(db, msg.item, msg.folderIds);
        if (result.ok) {
          void broadcastDbChanged([result.key]);
        }
        return result;
      }
      case 'getStashState':
        return await getStashState(db, msg.illustIds);
      case 'getItemState':
        return await getItemState(db, msg.key);
      case 'listFolders':
        await ensureUnsortedFolder(db);
        return await listFolders(db);
      case 'createFolder': {
        await ensureUnsortedFolder(db);
        const result = await createFolder(db, msg.name, msg.categoryId);
        if (result.ok) {
          void broadcastDbChanged([], true);
        }
        return result;
      }
      case 'updateMemberships': {
        const result = await updateMemberships(
          db,
          msg.key,
          msg.add,
          msg.remove,
        );
        if (result.ok && (result.added.length > 0 || result.removed.length > 0)) {
          void broadcastDbChanged([msg.key]);
        }
        return result;
      }
      case 'removeItems': {
        const result = await removeItems(db, msg.keys);
        if (result.ok && result.removed > 0) {
          void broadcastDbChanged(msg.keys);
        }
        return result;
      }
    }
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}
