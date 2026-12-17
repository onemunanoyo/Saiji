import type { NgWord, Platform, WatchMode } from './types';

export const defaults = {
  insults: true,
  demands: true,
  criticism: false,
  orders: false,
  ranking: false,
  looseSpacing: false,
  spam: true,
  repeats: false,
};
export type Preferences = typeof defaults;
export type Option = keyof Preferences;

export function preferences(raw: unknown): Preferences {
  const result = { ...defaults };
  if (raw && typeof raw === 'object') {
    for (const key of Object.keys(defaults) as Option[]) {
      const value = (raw as Record<string, unknown>)[key];
      if (typeof value === 'boolean') result[key] = value;
    }
  }
  return result;
}

export function normalizeWord(text: string): string {
  return text.replace(/[Ａ-Ｚａ-ｚ０-９]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xfee0)).toLowerCase();
}

// Only adjacent slots and listed modifiers. Never skip arbitrary words between
// the activity and the imperative (e.g. 引退を撤回しろ).
const target = '(?:お前|おまえ|オマエ)';
const emphasis = '(?:マジで|本当に|さすがに)?';
const lowSkill = '(?:下手|へた|ヘタ)(?:すぎる?|過ぎ)';
const insult = new RegExp(target + emphasis + lowSkill);
const demand = /引退(?:を)?しろ|配信(?:を)?(?:やめろ|辞めろ)/;
const criticism = new RegExp(lowSkill + '|センスない|才能ない');
const order = /早くしろ|さっさと行け/;
const ranking = /(?:俺|私|僕|おれ|自分)の(?:方|ほう)が(?:上手い|うまい)|(?:お前|おまえ)より(?:俺|私|僕|初心者)の(?:方|ほう)が(?:上手い|うまい)/;

export type Decision = 'personal' | 'attack' | 'preference' | null;
export function decide(text: string, words: NgWord[], platform: Platform, mode: WatchMode,
                       options: Preferences = defaults): Decision {
  if (!text) return null;
  const scope = platform === 'twitch' ? 'twitch' : mode === 'normal' ? 'youtube_normal' : 'youtube_live';
  const literal = normalizeWord(text);
  const compact = options.looseSpacing ? literal.replace(/[\s☆★・]/gu, '') : '';
  for (const entry of words) {
    if (entry.platform !== 'both' && entry.platform !== scope) continue;
    const word = normalizeWord(entry.word);
    if (word && (literal.includes(word) || compact.includes(word))) return 'personal';
  }
  const phrase = literal.normalize('NFKC');
  if ((options.insults && insult.test(phrase)) || (options.demands && demand.test(phrase))) return 'attack';
  if ((options.criticism && criticism.test(phrase)) || (options.orders && order.test(phrase))
      || (options.ranking && ranking.test(phrase))) return 'preference';
  return null;
}
