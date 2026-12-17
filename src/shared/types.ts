import type { Preferences, Option } from './rules';
// ── NgWord ───────────────────────────────────────────────
export type NgWordPlatform = 'both' | 'youtube_live' | 'youtube_normal' | 'twitch';

export interface NgWord {
  word:     string;
  platform: NgWordPlatform;
}

// ── Storage ───────────────────────────────────────────────
export interface StorageSchema {
  superChat: import('./superchat').SuperChat;
  preferences: Preferences;
  /** 登録済み NGワード一覧 */
  ngWords: NgWord[];
  /** BAN された author-id の配列 */
  bannedIds: string[];
  autoMutes: { id: string; until: number }[];
  legacyMutes: string[];
  /** フィルタリング全体の ON/OFF */
  filterEnabled: boolean;
  /** ブラックリスト最終リセット日時 (Unix ms) */
  blUpdatedAt: number;
  /** セッション中の非表示件数 (popup 表示用) */
  sessionFiltered: number;
  /** コメント送信ロック ON/OFF（寝落ち誤送信防止） */
  commentLockEnabled: boolean;
}

export type StorageKey = keyof StorageSchema;

// ── Messages ──────────────────────────────────────────────
export type Message =
    | { type: 'SET_OPTION'; key: Option; value: boolean }
    | { type: 'REMOUNT_OBSERVER' }
    | { type: 'ADD_TO_BLACKLIST' | 'REMOVE_FROM_BLACKLIST'; authorId: string }
    | { type: 'ADD_NG_WORD' | 'REMOVE_NG_WORD'; word: NgWord }
    | { type: 'COUNT_FILTERED' }
    | { type: 'SYNC_BLACKLIST';   bannedIds: string[] }
    | { type: 'SYNC_NG_WORDS';   ngWords: NgWord[] }   // string[] → NgWord[]
    | { type: 'AUTO_MUTE'; authorId: string }
    | { type: 'GET_STATS' }
    | { type: 'TOGGLE_FILTER';        enabled: boolean }
    | { type: 'TOGGLE_COMMENT_LOCK'; enabled: boolean };

export interface StatsResponse {
  filtered: number;
  banned:   number;
}

// ── Platform ──────────────────────────────────────────────
export type Platform = 'youtube' | 'twitch';

// ── Filter result ─────────────────────────────────────────
export type FilterReason = 'ng_word' | 'preference' | 'attack' | 'blacklisted';

export interface FilterResult {
  commitStrike?: () => void;
  removed:  boolean;
  reason:   FilterReason | null;
  authorId: string | null;
}

// ── FilterState（content_script のメモリ状態）────────────
export interface FilterState {
  violationSource?: string;
  preferences: Preferences;
  ngWords:          NgWord[];   // string[] → NgWord[]
  bannedUsers:      Set<string>;
  violationCounter: Map<string, number[]>;
  seenViolationKeys: Set<string>;
  filterEnabled:    boolean;
}

// ── WatchMode ─────────────────────────────────────────────
export type WatchMode = 'live' | 'archive' | 'normal';
