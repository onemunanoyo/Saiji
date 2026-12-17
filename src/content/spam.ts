import type { Platform } from '../shared/types';

// A link alone is never sufficient. Temporary additions must supply an expiry.
type Template = { phrase: RegExp; expires?: number };
const templates: Template[] = [
  { phrase: /(?:フォロワー|視聴者|同時接続数)を?(?:格安で)?(?:販売中|購入しよう)/u },
  { phrase: /\bbuy (?:cheap )?(?:followers|live viewers) (?:now|here)\b/i },
];

export function matchesTemplate(text: string, now: number, rules = templates) {
  return /https?:\/\//i.test(text) &&
    rules.some(rule => (rule.expires === undefined || rule.expires > now) && rule.phrase.test(text));
}

export function isChannelNotice(row: Element, platform: Platform) {
  // Trust site-provided role metadata, never a display name or message text.
  if (platform === 'youtube') {
    return row.matches('[author-type="owner"], [author-type="moderator"]') ||
      !!row.querySelector('#author-name[type="owner"], #author-name[type="moderator"], yt-live-chat-author-badge-renderer[type="owner"], yt-live-chat-author-badge-renderer[type="moderator"]');
  }
  return !!row.querySelector('[data-a-target="chat-badge"] img[alt="Broadcaster" i], [data-a-target="chat-badge"] img[alt="Moderator" i], [data-badge="broadcaster"], [data-badge="moderator"]');
}

type Vector = Map<string, number>;
function grams(chars: string[]): Vector {
  const result: Vector = new Map();
  for (let i = 2; i < chars.length; i++) {
    const key = chars[i - 2] + chars[i - 1] + chars[i];
    result.set(key, (result.get(key) ?? 0) + 1);
  }
  return result;
}

function dot(a: Vector, b: Vector): number {
  let n = 0;
  for (const [key, count] of a) n += count * (b.get(key) ?? 0);
  return n;
}

const interval = 15_000;
export function createRepeats() {
  // Keep the first message as anchor to prevent gradual drift and to allow
  // the next message after the window to be read again.
  const recent = new Map<string, { at: number; grams: Vector }>();
  function prune(now: number) {
    for (const [key, item] of recent) if (now - item.at >= interval || now < item.at) recent.delete(key);
  }
  function repeated(author: string, text: string, now: number) {
    if (!author || text.length > 1024 || /https?:\/\//i.test(text)) return false;
    const chars = Array.from(text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ''));
    if (chars.length < 32 || new Set(chars).size < 10) return false;
    const vector = grams(chars);
    const prior = recent.get(author);
    if (prior && now >= prior.at && now - prior.at < interval) {
      const score = dot(prior.grams, vector) / Math.sqrt(dot(prior.grams, prior.grams) * dot(vector, vector));
      if (score >= 0.92) return true;
    }
    if (recent.size >= 128 && !prior) recent.delete(recent.keys().next().value!);
    recent.set(author, {at: now, grams: vector});
    return false;
  }
  return { repeated, prune };
}
