import { decide } from '../shared/rules';
import type { FilterResult, FilterState, Platform } from '../shared/types';
import { commentPart, getAuthorId, getMessageText, detectWatchMode, authorBanKey, authorKeys } from '../shared/selectors';

import { createRowTracker, messageId } from './filtered-count';

const hiddenByRule = new Map<HTMLElement, { value: string; priority: string }>();
const trackViolation = createRowTracker();

function restoreRuleElement(el: HTMLElement, display: { value: string; priority: string }): void {
  if (el.style.getPropertyValue('display') === 'none' && el.style.getPropertyPriority('display') === 'important') {
    el.style.setProperty('display', display.value, display.priority);
  }
  delete el.dataset.saijiDisplay;
  delete el.dataset.saijiPriority;
  hiddenByRule.delete(el);
}

export function hideByRule(el: HTMLElement): void {
  if (!hiddenByRule.has(el)) {
    // cloneNode copies inline styles but not the entry in hiddenByRule.
    el.dataset.saijiDisplay = el.style.getPropertyValue('display');
    el.dataset.saijiPriority = el.style.getPropertyPriority('display');
    hiddenByRule.set(el, {
      value: el.style.getPropertyValue('display'),
      priority: el.style.getPropertyPriority('display'),
    });
  }
  el.style.setProperty('display', 'none', 'important');
}

// Reapply a rule if a site redraw replaces the inline style. Ignore our own
// mutations, and remember the site's latest display for the eventual unlock.
export function refreshRuleDisplay(el: HTMLElement): void {
  if (!hiddenByRule.has(el)) return;
  if (el.style.getPropertyValue('display') === 'none' && el.style.getPropertyPriority('display') === 'important') return;
  hiddenByRule.delete(el);
  hideByRule(el);
}

export function pruneDetachedRows(): void {
  for (const [row, display] of hiddenByRule) if (!row.isConnected) restoreRuleElement(row, display);
}

export function restoreRuleHidden(element?: HTMLElement): void {
  if (element) {
    const display = hiddenByRule.get(element);
    if (display) restoreRuleElement(element, display);
    else if (element.dataset.saijiDisplay !== undefined) {
      restoreRuleElement(element, {
        value: element.dataset.saijiDisplay,
        priority: element.dataset.saijiPriority ?? '',
      });
    }
    return;
  }
  for (const [el, display] of hiddenByRule) restoreRuleElement(el, display);
}

const WINDOW = 15 * 60_000;

export function strike(times: Map<string, number[]>, author: string, now: number): boolean {
  // A backward seek starts a fresh time window. Recording IDs still dedupe repeats.
  const recent = (times.get(author) ?? []).filter(t => t <= now && now - t < WINDOW);
  if (recent.length >= 2) {
    times.delete(author);
    return true;
  }
  if (times.size >= 4096 && !times.has(author)) {
    for (const [key, list] of times) if (now - list[list.length - 1] >= WINDOW) times.delete(key);
    if (times.size >= 4096) return false;
  }
  times.set(author, [...recent, now]);
  return false;
}

function eventTime(row: Element, mode: string): number | null {
  const timestamp = row.getAttribute('data-timestamp-ms');
  if (timestamp && /^\d{1,15}$/.test(timestamp)) return Number(timestamp);
  if (mode === 'live') return Date.now();
  const iso = row.querySelector('time[datetime]')?.getAttribute('datetime');
  if (iso && Number.isFinite(Date.parse(iso))) return Date.parse(iso);
  if (mode === 'archive') {
    const stamp = row.querySelector('#timestamp, .vod-message__timestamp')?.textContent?.trim();
    if (stamp && /^\d{1,4}(:[0-5]\d){1,2}$/.test(stamp)) {
      return stamp.split(':').reduce((s, n) => s * 60 + Number(n), 0) * 1000;
    }
  }
  return null;
}

// Retain a fixed-size fingerprint, never a copy of the comment in the
// cross-element set. A collision can only suppress an extra strike.
function fingerprint(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return text.length + ':' + (hash >>> 0);
}

function rememberViolation(state: FilterState, key: string): boolean {
  // Never evict known IDs just to count old messages again during a seek.
  if (state.seenViolationKeys.has(key) || state.seenViolationKeys.size >= 4096) return false;
  state.seenViolationKeys.add(key);
  return true;
}

// YouTube can rebuild the same thread on expansion or navigation. Prefer
// the comment permalink; without an ID, err on the side of avoiding a ban.
function violationKey(el: Element, platform: Platform, author: string, text: string): string | null {
  const mode = platform === 'youtube' && el.querySelector('#content-text') ? 'normal' : detectWatchMode();
  const video = platform === 'youtube' ? new URLSearchParams(location.search).get('v') : location.pathname;
  if (platform === 'youtube' && mode === 'normal' && el.querySelector('#content-text')) {
    const link = commentPart(el, 'a[href*="lc="]')?.getAttribute('href');
    const id = el.getAttribute('data-comment-id') ||
      commentPart(el, '[data-comment-id]')?.getAttribute('data-comment-id') ||
      (link && new URLSearchParams(link.split('?')[1]).get('lc'));
    return JSON.stringify([platform, mode, video, author, id || null, id ? null : fingerprint(text)]);
  }

  const id = messageId(el, mode);
  return id ? JSON.stringify([platform, mode, video, author, id]) : null;
}

export function processElement(
    el: Element,
    platform: Platform,
    state: FilterState,
    onBan: (authorId: string) => void,
    watchMode = detectWatchMode(),
    fresh = true,
    deferLive = false,
): FilterResult {
  if (!state.filterEnabled) {
    return { removed: false, reason: null, authorId: null };
  }

  const authorId = getAuthorId(el, platform);
  const text     = getMessageText(el, platform);

  // ① BL 済みユーザーは即非表示
  // v1.1 stored bare author IDs. Treat them as active on every service instead
  // of silently dropping existing mutes; new entries use the scoped key.
  const banned = authorId !== null &&
    authorKeys(platform, authorId, el).some(key => state.bannedUsers.has(key));
  const snapshot = JSON.stringify([authorId, text]);
  const id = messageId(el, watchMode);
  const source = platform === 'youtube' ? new URLSearchParams(location.search).get('v') : location.pathname;
  const stream = JSON.stringify([platform, source]);
  if (state.violationSource !== stream) {
    state.violationSource = stream;
    state.seenViolationKeys.clear();
    state.violationCounter.clear();
  }
  const scope = JSON.stringify([watchMode, source, authorId]);
  if (banned) {
    // Unmuting rescans existing rows. Never turn muted history into new strikes.
    trackViolation(el, snapshot, id, true);
    const key = violationKey(el, platform, authorId, text);
    if (key) rememberViolation(state, key);
    state.violationCounter.delete(scope);
    hideByRule(el as HTMLElement);
    return { removed: true, reason: 'blacklisted', authorId };
  }

  const matched = decide(text, state.ngWords, platform, watchMode, state.preferences);
  if (!matched) {
    if (text) trackViolation(el, snapshot, id, false);
    return { removed: false, reason: null, authorId };
  }

  hideByRule(el as HTMLElement);

  if (matched === 'preference') return { removed: true, reason: matched, authorId };
  const reason = matched === 'attack' ? 'attack' : 'ng_word';
  // ③ 違反カウント更新
  if (!fresh && authorId) {
    trackViolation(el, snapshot, id, true);
    const key = violationKey(el, platform, authorId, text);
    if (key) rememberViolation(state, key);
    return { removed: true, reason, authorId };
  }
  // Missing replay time is pending, not an already counted violation.
  const time = eventTime(el, watchMode);
  if (!authorId || time === null) return { removed: true, reason, authorId };
  const commitStrike = () => {
    if (state.violationSource !== stream || !trackViolation(el, snapshot, id, true)) return;
    const key = authorBanKey(platform, authorId);
    if (!state.bannedUsers.has(key) && strike(state.violationCounter, scope, time)) {
      state.bannedUsers.add(key);
      onBan(key);
    }
  };
  if (deferLive && !id && watchMode === 'live') return { removed: true, reason, authorId, commitStrike };
  const key = violationKey(el, platform, authorId, text);
  if (!key || rememberViolation(state, key)) commitStrike();
  return { removed: true, reason, authorId };
}
