import type { StorageSchema, StorageKey, NgWord } from './types';

import { defaults, normalizeWord, preferences } from './rules';

export const DEFAULT_STORAGE: StorageSchema = {
  preferences: defaults,
  superChat: 'normal',
  ngWords:            [],
  bannedIds:          [],
  autoMutes: [],
  legacyMutes: [],
  filterEnabled:      true,
  blUpdatedAt:        Date.now(),
  sessionFiltered:    0,
  commentLockEnabled: false,
};

// Keep original spellings and unknown v1 entries intact until the user edits a list.
export async function initializeStorage(): Promise<void> {
  const raw = await chrome.storage.local.get(null);
  const missing = Object.fromEntries(Object.entries(DEFAULT_STORAGE)
    .filter(([key]) => !Object.prototype.hasOwnProperty.call(raw, key)));
  if (!('legacyMutes' in raw) && !('autoMutes' in raw) && Array.isArray(raw.bannedIds)) {
    missing.legacyMutes = raw.bannedIds.filter(id => typeof id === 'string');
  }
  if (Object.keys(missing).length) await chrome.storage.local.set(missing);
}

function cleanNgWords(words: unknown): NgWord[] {
  if (!Array.isArray(words)) return [];
  return words.flatMap((entry): NgWord[] => {
    if (typeof entry === 'string') {
      const word = entry.trim();
      return word ? [{ word, platform: 'both' }] : [];
    }
    if (!entry || typeof entry !== 'object') return [];

    const raw = entry as { word?: unknown; platform?: unknown };
    if (typeof raw.word !== 'string') return [];
    const word = raw.word.trim();
    if (!word) return [];

    // v1.0.1 renamed 'youtube' to 'youtube_live' without a storage migration.
    const platform = (raw.platform === 'youtube' ? 'youtube_live' : raw.platform) as NgWord['platform'] | undefined;
    if (platform !== 'both' && platform !== 'youtube_live' && platform !== 'youtube_normal' && platform !== 'twitch') return [];
    return [{ word, platform }];
  });
}

export async function getStorage<K extends StorageKey>(key: K): Promise<StorageSchema[K]> {
  const result = await chrome.storage.local.get(key);
  let val = result[key] ?? DEFAULT_STORAGE[key];
  if (key === 'preferences') val = preferences(val);
  if (key === 'ngWords') {
    val = cleanNgWords(val);
  }
  return val as StorageSchema[K];
}

export async function setStorage<K extends StorageKey>(key: K, value: StorageSchema[K]): Promise<void> {
  await chrome.storage.local.set({ [key]: value });
}

export async function getStorageAll(): Promise<StorageSchema> {
  const result = await chrome.storage.local.get(null);
  const merged = Object.fromEntries(Object.entries(DEFAULT_STORAGE)
    .map(([key, fallback]) => [key, result[key] ?? fallback])) as StorageSchema;
  merged.preferences = preferences(merged.preferences);
  merged.ngWords = cleanNgWords(merged.ngWords);
  return merged;
}

const week = 7 * 24 * 60 * 60 * 1000;

export async function updateMute(id: string, action: 'manual' | 'auto' | 'remove', now = Date.now()) {
  if (!id) return;
  const ids = new Set(await getStorage('bannedIds'));
  // A concurrent automatic decision cannot shorten an existing manual mute.
  if (action === 'auto' && ids.has(id)) return;
  const autoMutes = (await getStorage('autoMutes')).filter(m => m.id !== id && ids.has(m.id));
  const legacyMutes = (await getStorage('legacyMutes')).filter(old => old !== id);
  if (action === 'auto') autoMutes.push({ id, until: now + week });
  if (action === 'remove') ids.delete(id);
  else ids.add(id);
  await chrome.storage.local.set({ bannedIds: [...ids], autoMutes, legacyMutes });
}

export async function expireMutes(now = Date.now()) {
  const current = await getStorage('autoMutes');
  const expired = new Set(current.filter(m => m.until <= now).map(m => m.id));
  if (!expired.size) return;
  const bannedIds = (await getStorage('bannedIds')).filter(id => !expired.has(id));
  await chrome.storage.local.set({ bannedIds, autoMutes: current.filter(m => !expired.has(m.id)) });
}

export async function addNgWord(word: NgWord): Promise<void> {
  const current = await getStorage('ngWords');
  if (!word.word.trim()) return;
  // 正規化した上で重複チェック（w・ｗ・Wは同一扱い）
  if (current.some(w => normalizeWord(w.word) === normalizeWord(word.word) && w.platform === word.platform)) return;
  await setStorage('ngWords', [...current, word]);
}

export async function removeNgWord(word: string, platform: NgWord['platform']): Promise<void> {
  const current = await getStorage('ngWords');
  await setStorage('ngWords', current.filter(w => !(w.word === word && w.platform === platform)));
}
