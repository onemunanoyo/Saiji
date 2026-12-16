import type { StorageSchema, StorageKey, NgWord } from './types';

import { defaults, normalizeWord, preferences } from './rules';

export const DEFAULT_STORAGE: StorageSchema = {
  preferences: defaults,
  ngWords:            [],
  bannedIds:          [],
  filterEnabled:      true,
  blUpdatedAt:        Date.now(),
  sessionFiltered:    0,
  commentLockEnabled: false,
};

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

export async function addBannedId(authorId: string): Promise<void> {
  const current = await getStorage('bannedIds');
  if (!authorId || current.includes(authorId)) return;
  await setStorage('bannedIds', [...current, authorId]);
}

export async function removeBannedId(authorId: string): Promise<void> {
  const current = await getStorage('bannedIds');
  await setStorage('bannedIds', current.filter(id => id !== authorId));
}

export async function clearBlacklist(): Promise<void> {
  await chrome.storage.local.set({ bannedIds: [], blUpdatedAt: Date.now() });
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
