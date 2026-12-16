import type { FilterResult, FilterState, Platform } from '../shared/types';
import { getAuthorId, getMessageText, detectWatchMode, authorBanKey } from '../shared/selectors';

import { restoreToxic } from './toxic';

const hiddenByRule = new Map<HTMLElement, { value: string; priority: string }>();
const countedViolations = new WeakMap<Element, string>();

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

export function processElement(
    el: Element,
    platform: Platform,
    state: FilterState,
    onBan: (authorId: string) => void,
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
  if (banned) {
    hideByRule(el as HTMLElement);
    return { removed: true, reason: 'blacklisted', authorId };
  }

  // ② NGワード判定（platform フィルタ + 正規化）
  const watchMode = detectWatchMode();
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
    return { removed: false, reason: null, authorId };
  }

  hideByRule(el as HTMLElement);

  // ③ 違反カウント更新
  const snapshot = JSON.stringify([authorId, text]);
  if (authorId && countedViolations.get(el) !== snapshot) {
    countedViolations.set(el, snapshot);
    // シークで同じ投稿が別の DOM 要素として再作成されても違反は一度だけ。
    // 投稿 ID がなければ、同文の別投稿を区別できるよう従来の要素単位で数える。
    if (watchMode === 'archive') {
      const id = el.getAttribute('data-message-id') || el.id;
      if (id) {
        const video = platform === 'youtube' ? new URLSearchParams(location.search).get('v') : location.pathname;
        const key = JSON.stringify([platform, video, id, authorId]);
        if (state.archiveViolationIds.has(key)) return { removed: true, reason: 'ng_word', authorId };
        state.archiveViolationIds.add(key);
      }
    }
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
