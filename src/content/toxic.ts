import { getAuthorId, getMessageText } from '../shared/selectors';
import { matchingLabels, parseScores } from '../shared/toxic';
import type { ToxicResponse } from '../shared/toxic';
import type { FilterState, Message, Platform } from '../shared/types';

let seen = new WeakMap<Element, { snapshot: string }>();
let deferred = new WeakSet<HTMLElement>();
const hidden = new Map<HTMLElement, { value: string; priority: string }>();

export function restoreToxic(el: HTMLElement): void {
  const display = hidden.get(el);
  if (!display) return;
  if (el.dataset.saijiToxic) {
    el.style.setProperty('display', display.value, display.priority);
    delete el.dataset.saijiToxic;
  }
  hidden.delete(el);
}

export function invalidateToxic(): void {
  deferred = new WeakSet();
  seen = new WeakMap();
  for (const el of hidden.keys()) restoreToxic(el);
}

export function refreshToxicDisplay(el: HTMLElement): void {
  const display = hidden.get(el);
  if (!display || !el.dataset.saijiToxic) return;
  const value = el.style.getPropertyValue('display');
  const priority = el.style.getPropertyPriority('display');
  if (value === 'none' && priority === 'important') return;
  hidden.set(el, { value, priority });
  el.style.setProperty('display', 'none', 'important');
}

export function resumeToxic(el: HTMLElement): boolean {
  return !el.hidden && el.style.getPropertyValue('display') !== 'none' && deferred.delete(el);
}

function isHidden(node: HTMLElement): boolean {
  for (let current: HTMLElement | null = node; current; current = current.parentElement) {
    if (current.hidden || current.style.getPropertyValue('display') === 'none') {
      deferred.add(current);
      return true;
    }
  }
  return false;
}

export function checkToxic(el: Element, platform: Platform, state: FilterState, onFiltered: () => void): void {
  if (!state.filterEnabled || !state.toxicSettings.enabled) return;
  // 通常コメントの親スレッドと子コメントを二重判定しない。
  const target = el.tagName.toLowerCase() === 'ytd-comment-thread-renderer'
      ? el.querySelector('ytd-comment-renderer') ?? el : el;
  const text = getMessageText(target, platform);
  const author = getAuthorId(target, platform);
  const snapshot = JSON.stringify([text, author]);
  const node = target as HTMLElement;
  const previous = hidden.get(node);
  if (previous && node.dataset.saijiToxic) {
    if (seen.get(target)?.snapshot === snapshot) {
      refreshToxicDisplay(node);
      return;
    }
    restoreToxic(node);
  }
  if (isHidden(node)) return;
  if (!text || text.length > 2000 || seen.get(target)?.snapshot === snapshot) return;
  // Identity, not just text, distinguishes old requests after A → B → A.
  const request = { snapshot };
  seen.set(target, request);
  const discard = () => {
    if (seen.get(target) === request) seen.delete(target);
  };
  void chrome.runtime.sendMessage({ type: 'JUDGE_TOXIC', text } satisfies Message)
      .then((response: ToxicResponse) => {
        if (seen.get(target) !== request) return;
        if (!state.filterEnabled || !state.toxicSettings.enabled || !target.isConnected ||
            text !== getMessageText(target, platform) || author !== getAuthorId(target, platform) ||
            !response?.ok || isHidden(node)) return discard();
        const scores = parseScores(response.scores);
        if (!scores) return discard();
        const labels = matchingLabels(scores, state.toxicSettings);
        if (!labels.length) return;
        for (const old of hidden.keys()) if (!old.isConnected) hidden.delete(old);
        hidden.set(node, { value: node.style.getPropertyValue('display'), priority: node.style.getPropertyPriority('display') });
        node.dataset.saijiToxic = labels.join(',');
        node.style.setProperty('display', 'none', 'important');
        onFiltered();
      }).catch(discard);
}
