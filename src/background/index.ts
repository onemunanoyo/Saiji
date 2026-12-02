import type { Message, StatsResponse } from '../shared/types';
import { judgeToxic, toxicHealth, reconcileToxicLifecycle } from './toxic';
import { applyToxicSettingsPatch, cleanToxicSettings } from '../shared/toxic';
import {
  ALARM_RESET_COUNTER,
  ALARM_CLEAR_BLACKLIST,
} from '../shared/types';
import {
  addBannedId,
  removeBannedId,
  addNgWord,
  removeNgWord,
  clearBlacklist,
  getStorage,
  getStorageAll,
  setStorage,
  DEFAULT_STORAGE,
} from '../shared/storage';

let storageWrites = Promise.resolve();
function updateStorage(write: () => Promise<void>): Promise<void> {
  const pending = storageWrites.then(write);
  storageWrites = pending.catch(() => {});
  return pending;
}

// ── alarm を確実に登録するユーティリティ ─────────────────
async function ensureAlarms(): Promise<void> {
  const alarms = await chrome.alarms.getAll();
  const names  = alarms.map(a => a.name);

  if (!names.includes(ALARM_RESET_COUNTER)) {
    chrome.alarms.create(ALARM_RESET_COUNTER,  { periodInMinutes: 15 });
  }
  if (!names.includes(ALARM_CLEAR_BLACKLIST)) {
    chrome.alarms.create(ALARM_CLEAR_BLACKLIST, { periodInMinutes: 60 * 24 * 7 });
  }
}

// ── インストール時初期化 ──────────────────────────────────
chrome.runtime.onInstalled.addListener(async () => {
  await updateStorage(async () => {
    const existing = await getStorageAll();
    await chrome.storage.local.set({ ...DEFAULT_STORAGE, ...existing });
  });

  await ensureAlarms();
  console.info('[Saiji BG] インストール完了・alarm 登録済み');
});

// ── ブラウザ再起動時：alarm が消えていたら再登録 ──────────
chrome.runtime.onStartup.addListener(async () => {
  await ensureAlarms();
  console.info('[Saiji BG] 起動確認・alarm チェック済み');
});

// ── alarm ─────────────────────────────────────────────────
chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name === ALARM_RESET_COUNTER) {
    broadcastToAllTabs({ type: 'RESET_COUNTER' });
  }

  if (alarm.name === ALARM_CLEAR_BLACKLIST) {
    await updateStorage(clearBlacklist);
    console.info('[Saiji BG] ブラックリスト週次リセット完了');
  }
});

// Re-evaluate model lifetime and remount selectors when a supported SPA changes route.
const reconcile = () => { void reconcileToxicLifecycle().catch(error => console.warn('[Saiji] classifier lifecycle', error)); };
chrome.webNavigation.onHistoryStateUpdated.addListener(details => {
  if (details.frameId !== 0 || !/^https?:\/\/(?:[^/]+\.)?(?:youtube\.com|twitch\.tv)\//i.test(details.url)) return;
  reconcile();
  chrome.tabs.sendMessage(details.tabId, { type: 'REMOUNT_OBSERVER' } satisfies Message)
      .catch(() => { /* CS 未注入タブは無視 */ });
});

chrome.tabs.onRemoved.addListener(reconcile);
chrome.tabs.onUpdated.addListener((_id, changes) => {
  if (changes.url !== undefined || changes.discarded !== undefined) reconcile();
});
chrome.tabs.onCreated.addListener(reconcile);
reconcile();

// ── メッセージ受信 ────────────────────────────────────────
chrome.runtime.onMessage.addListener(
    (msg: Message, _sender, sendResponse) => {
      if ((msg as { type: string }).type === 'BROWSER_INFERENCE') return false;
      void handleMessage(msg, sendResponse).catch(() => sendResponse({ ok: false, error: 'unavailable' }));
      return true; // 非同期 sendResponse のため
    }
);

async function handleMessage(
    msg: Message,
    sendResponse: (r?: unknown) => void,
): Promise<void> {
  switch (msg.type) {

    case 'JUDGE_TOXIC':
      sendResponse(await judgeToxic(msg.text));
      break;
    case 'TOXIC_HEALTH':
      sendResponse(await toxicHealth());
      break;

    case 'ADD_TO_BLACKLIST':
    case 'REMOVE_FROM_BLACKLIST':
      await updateStorage(() => msg.type === 'ADD_TO_BLACKLIST'
        ? addBannedId(msg.authorId) : removeBannedId(msg.authorId));
      sendResponse({ ok: true });
      break;

    case 'ADD_NG_WORD':
    case 'REMOVE_NG_WORD':
      await updateStorage(() => msg.type === 'ADD_NG_WORD'
        ? addNgWord(msg.word) : removeNgWord(msg.word.word, msg.word.platform));
      sendResponse({ ok: true });
      break;

    case 'UPDATE_TOXIC_SETTINGS':
      await updateStorage(async () => {
        const settings = applyToxicSettingsPatch(await getStorage('toxicSettings'), msg.patch);
        await setStorage('toxicSettings', settings);
        sendResponse({ ok: true, settings });
      });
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
  if (changes['toxicSettings'] || changes['filterEnabled']) {
    const changedBackend = changes['toxicSettings'] &&
      changes['toxicSettings'].oldValue?.backend !== changes['toxicSettings'].newValue?.backend;
    void reconcileToxicLifecycle(Boolean(changedBackend)).catch(error => console.warn('[Saiji] classifier release', error));
  }
  if (changes['toxicSettings']) {
    broadcastToAllTabs({ type: 'SYNC_TOXIC_SETTINGS', settings: cleanToxicSettings(changes['toxicSettings'].newValue) });
  }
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
