import type { FilterResult, FilterState, Platform } from '../shared/types';
import { commentPart, getAuthorId, getMessageText, detectWatchMode, authorBanKey } from '../shared/selectors';

import { createRowTracker, messageId } from './filtered-count';
import { restoreToxic } from './toxic';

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
    restoreToxic(el);
    delete el.dataset.saijiToxic;
    for (const [previous, display] of hiddenByRule) {
      if (!previous.isConnected) restoreRuleElement(previous, display);
    }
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

const VIOLATION_THRESHOLD = 3;

/** 全角英数字を半角に変換 + 小文字化 */
function normalize(str: string): string {
  return str
      .replace(/[Ａ-Ｚａ-ｚ０-９]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xFEE0))
      .toLowerCase();
}

// Retain a fixed-size fingerprint, never a copy of the comment in the
// cross-element set. A collision can only suppress an extra strike.
function fingerprint(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return text.length + ':' + (hash >>> 0);
}

function rememberViolation(state: FilterState, key: string): boolean {
  // RESET_COUNTER clears the set every 15 minutes. Do not evict older keys
  // and then count their replays as fresh violations during that window.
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
  if (mode !== 'archive') return null;
  const id = messageId(el, mode);
  return id ? JSON.stringify([platform, mode, video, author, id]) : null;
}

export function processElement(
    el: Element,
    platform: Platform,
    state: FilterState,
    onBan: (authorId: string) => void,
    watchMode = detectWatchMode(),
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
    (state.bannedUsers.has(authorBanKey(platform, authorId)) || state.bannedUsers.has(authorId));
  const snapshot = JSON.stringify([authorId, text]);
  const id = messageId(el, watchMode);
  if (banned) {
    // Unmuting rescans existing rows. Never turn muted history into new strikes.
    trackViolation(el, snapshot, id, true);
    const key = violationKey(el, platform, authorId, text);
    if (key) rememberViolation(state, key);
    state.violationCounter.delete(authorId);
    hideByRule(el as HTMLElement);
    return { removed: true, reason: 'blacklisted', authorId };
  }

  // ② NGワード判定（platform フィルタ + 正規化）
  const normalizedText = normalize(text);
  const matched = state.ngWords.some(ng => {
    if (watchMode === 'normal') {
      if (ng.platform !== 'both' && ng.platform !== 'youtube_normal') return false;
    } else {
      if (platform === 'youtube') {
        if (ng.platform !== 'both' && ng.platform !== 'youtube_live') return false;
      } else if (platform === 'twitch') {
        if (ng.platform !== 'both' && ng.platform !== 'twitch') return false;
      }
    }
    return normalizedText.includes(normalize(ng.word));
  });

  if (!matched) {
    if (text) trackViolation(el, snapshot, id, false);
    return { removed: false, reason: null, authorId };
  }

  hideByRule(el as HTMLElement);

  // ③ 違反カウント更新
  if (authorId && !trackViolation(el, snapshot, id, true)) {
    // If the ID arrived after the first hide, remember it across seeks too.
    if (watchMode === 'archive' && id && state.seenViolationKeys.size < 4096) {
      const key = violationKey(el, platform, authorId, text);
      if (key) state.seenViolationKeys.add(key);
    }
    return { removed: true, reason: 'ng_word', authorId };
  }
  if (authorId) {
    const key = violationKey(el, platform, authorId, text);
    if (key && !rememberViolation(state, key)) return { removed: true, reason: 'ng_word', authorId };
    const count = (state.violationCounter.get(authorId) ?? 0) + 1;
    state.violationCounter.set(authorId, count);
    if (count >= VIOLATION_THRESHOLD) {
      state.bannedUsers.add(authorBanKey(platform, authorId));
      state.violationCounter.delete(authorId);
      onBan(authorBanKey(platform, authorId));
    }
  }

  return { removed: true, reason: 'ng_word', authorId };
}
