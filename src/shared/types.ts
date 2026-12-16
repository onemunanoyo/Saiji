// ── NgWord ───────────────────────────────────────────────
import type { ToxicSettings, ToxicSettingsPatch } from './toxic';
export type NgWordPlatform = 'both' | 'youtube_live' | 'youtube_normal' | 'twitch';

export interface NgWord {
  word:     string;
  platform: NgWordPlatform;
}

// ── Storage ───────────────────────────────────────────────
export interface StorageSchema {
  /** 登録済み NGワード一覧 */
  ngWords: NgWord[];
  /** BAN された author-id の配列 */
  bannedIds: string[];
  /** フィルタリング全体の ON/OFF */
  filterEnabled: boolean;
  /** ブラックリスト最終リセット日時 (Unix ms) */
  blUpdatedAt: number;
  /** セッション中の非表示件数 (popup 表示用) */
  sessionFiltered: number;
  /** コメント送信ロック ON/OFF（寝落ち誤送信防止） */
  commentLockEnabled: boolean;
  toxicSettings: ToxicSettings;
}

export type StorageKey = keyof StorageSchema;

// ── Messages ──────────────────────────────────────────────
export type Message =
    | { type: 'JUDGE_TOXIC'; text: string }
    | { type: 'TOXIC_HEALTH' }
    | { type: 'UPDATE_TOXIC_SETTINGS'; patch: ToxicSettingsPatch }
    | { type: 'SYNC_TOXIC_SETTINGS'; settings: ToxicSettings }
    | { type: 'REMOUNT_OBSERVER' }
    | { type: 'ADD_TO_BLACKLIST' | 'REMOVE_FROM_BLACKLIST'; authorId: string }
    | { type: 'ADD_NG_WORD' | 'REMOVE_NG_WORD'; word: NgWord }
    | { type: 'COUNT_FILTERED' }
    | { type: 'SYNC_BLACKLIST';   bannedIds: string[] }
    | { type: 'SYNC_NG_WORDS';   ngWords: NgWord[] }   // string[] → NgWord[]
    | { type: 'RESET_COUNTER' }
    | { type: 'GET_STATS' }
    | { type: 'TOGGLE_FILTER';        enabled: boolean }
    | { type: 'TOGGLE_COMMENT_LOCK'; enabled: boolean };

export interface StatsResponse {
  filtered: number;
  banned:   number;
}

// ── Alarm names ───────────────────────────────────────────
export const ALARM_RESET_COUNTER   = 'ALARM_RESET_COUNTER'   as const;
export const ALARM_CLEAR_BLACKLIST = 'ALARM_CLEAR_BLACKLIST' as const;

// ── Platform ──────────────────────────────────────────────
export type Platform = 'youtube' | 'twitch';

// ── Filter result ─────────────────────────────────────────
export type FilterReason = 'ng_word' | 'blacklisted';

export interface FilterResult {
  removed:  boolean;
  reason:   FilterReason | null;
  authorId: string | null;
}

// ── FilterState（content_script のメモリ状態）────────────
export interface FilterState {
  ngWords:          NgWord[];   // string[] → NgWord[]
  bannedUsers:      Set<string>;
  violationCounter: Map<string, number>;
  archiveViolationIds: Set<string>;
  filterEnabled:    boolean;
  toxicSettings: ToxicSettings;
}

// ── WatchMode ─────────────────────────────────────────────
export type WatchMode = 'live' | 'archive' | 'normal';
