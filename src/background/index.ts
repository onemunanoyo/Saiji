import { defaults } from '../shared/rules';
import type { Message, StatsResponse } from '../shared/types';
import {
  updateMute,
  expireMutes,
  addNgWord,
  removeNgWord,
  getStorage,
  getStorageAll,
  setStorage,
} from '../shared/storage';

let storageWrites = Promise.resolve();
function updateStorage(write: () => Promise<void>): Promise<void> {
  const pending = storageWrites.then(write);
  storageWrites = pending.catch(() => {});
  return pending;
}

const expiryAlarm = 'saiji-expire-mutes';

async function startExpiry() {
  await Promise.all(['ALARM_RESET_COUNTER', 'ALARM_CLEAR_BLACKLIST'].map(name => chrome.alarms.clear(name)));
  await chrome.alarms.create(expiryAlarm, { periodInMinutes: 1 });
  await updateStorage(() => expireMutes());
}

chrome.runtime.onInstalled.addListener(async () => {
  await updateStorage(async () => {
    const existing = await getStorageAll();
    const raw = await chrome.storage.local.get(['legacyMutes', 'autoMutes']);
    // Older versions never recorded why an author was blocked.
    if (!raw.legacyMutes && !raw.autoMutes) existing.legacyMutes = existing.bannedIds;
    await chrome.storage.local.set(existing);
  });
  await startExpiry();
  await caches.delete('saiji-model-3530d6bb0492c4038f61092c7c2db0598747b424');
});
chrome.runtime.onStartup.addListener(startExpiry);
chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name === expiryAlarm) await updateStorage(() => expireMutes());
});

chrome.webNavigation.onHistoryStateUpdated.addListener(details => {
  if (details.frameId !== 0 || !/^https?:\/\/(?:[^/]+\.)?(?:youtube\.com|twitch\.tv)\//i.test(details.url)) return;
  chrome.tabs.sendMessage(details.tabId, { type: 'REMOUNT_OBSERVER' } satisfies Message)
      .catch(() => { /* CS 未注入タブは無視 */ });
});

// ── メッセージ受信 ────────────────────────────────────────
chrome.runtime.onMessage.addListener(
    (msg: Message, _sender, sendResponse) => {
      void handleMessage(msg, sendResponse).catch(() => sendResponse({ ok: false, error: 'unavailable' }));
      return true; // 非同期 sendResponse のため
    }
);

async function handleMessage(
    msg: Message,
    sendResponse: (r?: unknown) => void,
): Promise<void> {
  switch (msg.type) {

    case 'SET_OPTION':
      if (!Object.prototype.hasOwnProperty.call(defaults, msg.key) || typeof msg.value !== 'boolean') {
        sendResponse({ ok: false });
        break;
      }
      await updateStorage(async () => {
        await setStorage('preferences', { ...await getStorage('preferences'), [msg.key]: msg.value });
      });
      sendResponse({ ok: true });
      break;

    case 'AUTO_MUTE':
    case 'ADD_TO_BLACKLIST':
    case 'REMOVE_FROM_BLACKLIST':
      await updateStorage(() => updateMute(msg.authorId,
        msg.type === 'AUTO_MUTE' ? 'auto' : msg.type === 'ADD_TO_BLACKLIST' ? 'manual' : 'remove'));
      sendResponse({ ok: true });
      break;

    case 'ADD_NG_WORD':
    case 'REMOVE_NG_WORD':
      await updateStorage(() => msg.type === 'ADD_NG_WORD'
        ? addNgWord(msg.word) : removeNgWord(msg.word.word, msg.word.platform));
      sendResponse({ ok: true });
      break;

    case 'COUNT_FILTERED':
      await updateStorage(async () => {
        await setStorage('sessionFiltered', await getStorage('sessionFiltered') + 1);
      });
      sendResponse();
      break;

    case 'GET_STATS': {
      const [filtered, bannedIds] = await Promise.all([
        getStorage('sessionFiltered'),
        getStorage('bannedIds'),
      ]);
      const res: StatsResponse = { filtered, banned: bannedIds.length };
      sendResponse(res);
      break;
    }

    case 'TOGGLE_FILTER': {
      await setStorage('filterEnabled', msg.enabled);
      broadcastToAllTabs(msg);
      sendResponse();
      break;
    }

    case 'TOGGLE_COMMENT_LOCK': {
      await setStorage('commentLockEnabled', msg.enabled);
      broadcastToAllTabs(msg);
      sendResponse();
      break;
    }

    default:
      sendResponse();
  }
}

// ── storage 変更監視（NGワード変更を CS に伝播）────────────
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes['ngWords'] || changes['bannedIds']) {
    void updateStorage(async () => {
      if (changes['ngWords']) await broadcastToAllTabs({ type: 'SYNC_NG_WORDS', ngWords: await getStorage('ngWords') });
      if (changes['bannedIds']) await broadcastToAllTabs({ type: 'SYNC_BLACKLIST', bannedIds: await getStorage('bannedIds') });
    }).catch(error => console.warn('[Saiji] storage sync', error));
  }
});

// ── ユーティリティ ────────────────────────────────────────
async function broadcastToAllTabs(msg: Message): Promise<void> {
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(
      tabs.map(tab => {
        if (!tab.id) return Promise.resolve();
        return chrome.tabs.sendMessage(tab.id, msg).catch(() => {});
      })
  );
}
