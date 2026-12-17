import { createRepeats, isChannelNotice, matchesTemplate } from './spam';
import { observePaidCopies } from './superchat';
import { createGuard, readable } from './guard';
import type { Platform, WatchMode } from '../shared/types';
import { getChatContainer, getNormalCommentContainer, getAuthorId, getMessageText } from '../shared/selectors';
import type { FilterState } from '../shared/types';
import { pruneDetachedRows, processElement as filterElement, restoreRuleHidden, refreshRuleDisplay, hideByRule } from './filter';
import { createFilteredCounter, messageId } from './filtered-count';

const observers: MutationObserver[] = [];
const cleanups: Array<() => void> = [];
const firstHideFor = createFilteredCounter();
const normalComments = 'ytd-comment-thread-renderer, ytd-comment-renderer, ytd-comment-view-model:not(ytd-comment-thread-renderer *,ytd-comment-renderer *)';

// A settings refresh reuses the same live list. Preserve its decisions,
// but discard the comparison history on disable or a change of stream.
function liveHistory(container: Element, source: string) {
  return {
    container, source, repeats: createRepeats(),
    rows: new WeakMap<Element, { snapshot: string; id: string; collapsed: boolean }>(),
  };
}
let history: ReturnType<typeof liveHistory> | undefined;

export function mountObserver(
    platform: Platform,
    mode: WatchMode,
    state: FilterState,
    onFiltered: () => void,
    onBan: (authorId: string) => void,
): void {
  dismountObserver(true);
  const source = platform === 'youtube' ? (new URLSearchParams(location.search).get('v') ?? location.pathname) : location.pathname;
  const chat = mode === 'normal' ? null : getChatContainer(platform);
  if (!state.filterEnabled || !state.preferences.repeats || mode !== 'live' ||
      history?.container !== chat || history?.source !== source) history = undefined;
  if (!state.filterEnabled) return;
  // The mode watcher retries as soon as either missing container appears.
  if (platform === 'youtube') {
    const comments = getNormalCommentContainer();
    if (comments) observeContainer(comments, platform, 'normal', state, onFiltered, onBan);
  }
  if (chat) {
    if (mode === 'live' && state.preferences.repeats) history ??= liveHistory(chat, source);
    observeContainer(chat, platform, mode, state, onFiltered, onBan);
    if (platform === 'youtube') cleanups.push(observePaidCopies(chat, state, mode));
  }
}

export function dismountObserver(preserveHistory = false): void {
  if (!preserveHistory) history = undefined;
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const observer of observers.splice(0)) observer.disconnect();
  restoreRuleHidden();
}

function observeContainer(
    container: Element,
    platform: Platform,
    mode: WatchMode,
    state: FilterState,
    onFiltered: () => void,
    onBan: (authorId: string) => void,
): void {
  const guard = createGuard(container, mode);
  cleanups.push(guard.close);
  const firstHide = firstHideFor(platform, mode);
  const snapshots = new WeakMap<Element, string>();
  const bodyUpdates = new Set<Element>();
  const previous = new WeakMap<Element, {author: string | null; text: string}>();
  const live = mode === 'live' ? history : undefined;
  if (live) {
    const timer = window.setInterval(() => live.repeats.prune(Date.now()), 5000);
    cleanups.push(() => clearInterval(timer));
  }
  // Only the accounting waits. A provisional hide is just as invisible as
  // a final one. Reusing the row for a different body settles the old post.
  const provisional = new Map<Element, { snapshot: string; timer: number; commit: () => void }>();
  cleanups.push(() => {
    for (const entry of provisional.values()) clearTimeout(entry.timer);
    provisional.clear();
  });
  let scanning = true;
  const applyRow = (target: Element) => {
    target.removeAttribute('data-saiji-copy');
    if (!readable(target, platform, mode)) {
      guard.hold(target);
      return false;
    }
    const author = getAuthorId(target, platform);
    const text = getMessageText(target, platform);
    const prior = previous.get(target);
    // During recycling, metadata can change before the new body. Do not
    // attribute the old text to the next author while the row is incomplete.
    const enriched = platform === 'youtube' && author?.startsWith('channel:') &&
      prior?.author === target.querySelector('#author-name')?.textContent?.trim();
    if (!enriched && prior?.author && author && author !== prior.author && text === prior.text && !bodyUpdates.has(target)) {
      guard.hold(target);
      return false;
    }
    previous.set(target, {author, text});
    const snapshot = JSON.stringify([author, text]);
    const id = messageId(target, mode);
    const identity = JSON.stringify([snapshot, id]);
    const waiting = provisional.get(target);
    if (waiting && (id || waiting.snapshot !== snapshot)) {
      clearTimeout(waiting.timer);
      provisional.delete(target);
      if (waiting.snapshot !== snapshot) waiting.commit();
    }
    const changed = snapshots.get(target) !== identity;
    if (changed) {
      restoreRuleHidden(target as HTMLElement);
      snapshots.set(target, identity);
    }
    const defer = platform === 'twitch' && mode === 'live' && !id && !scanning;
    const result = filterElement(target, platform, state, onBan, mode, !scanning, defer);
    let removed = result.removed;
    if (!removed && mode !== 'normal') {
      const exempt = isChannelNotice(target, platform) || target.matches('yt-live-chat-paid-message-renderer');
      const now = Date.now();
      let collapsed = false;
      if (live && !exempt && author && text) {
        const last = live.rows.get(target);
        // A late ID enriches an existing message. Only two distinct known
        // IDs can establish a new post with otherwise identical content.
        const same = last && last.snapshot === snapshot && (!id || !last.id || last.id === id);
        collapsed = same ? last.collapsed : !scanning && live.repeats.repeated(author, text, now);
        live.rows.set(target, { snapshot, id: id || (same ? last.id : ''), collapsed });
      } else live?.rows.delete(target);
      if (!exempt && (collapsed || state.preferences.spam && matchesTemplate(text, now))) {
        hideByRule(target as HTMLElement);
        removed = true;
      } else if (!changed) restoreRuleHidden(target as HTMLElement);
    }
    if (result.removed) live?.rows.delete(target);
    const count = () => {
      if (firstHide(target, snapshot, true, id)) onFiltered();
      result.commitStrike?.();
    };
    if (removed && defer) {
      if (!provisional.has(target)) {
        const timer = window.setTimeout(() => {
          provisional.delete(target);
          count();
        }, 500);
        provisional.set(target, { snapshot, timer, commit: count });
      }
    } else if (removed) count();
    else {
      if (waiting) {
        clearTimeout(waiting.timer);
        provisional.delete(target);
      }
      if (getMessageText(target, platform)) firstHide(target, snapshot, false);
    }
    guard.resolve(target);
    return removed;
  };

  const apply = (element: Element) => {
    const lineSelector = '.chat-line__message, .vod-message';
    if (platform !== 'twitch' || element.matches(lineSelector)) {
      applyRow(element);
      return;
    }
    // Keep the line as the counting identity even when a wrapper gains a
    // second message. Collapse a reply wrapper only while it has one row.
    const lines = element.querySelectorAll(lineSelector);
    if (!lines.length) {
      if (element.textContent?.trim()) guard.hold(element);
      else guard.resolve(element);
      return;
    }
    restoreRuleHidden(element as HTMLElement);
    for (const line of lines) {
      if (applyRow(line) && lines.length === 1) hideByRule(element as HTMLElement);
    }
    guard.resolve(element);
  };

  const normal = mode === 'normal';
  const scanExisting = () => {
    const elements = normal ? container.querySelectorAll(normalComments) : container.children;
    for (const element of Array.from(elements)) apply(element);
  };
  scanExisting();
  scanning = false;
  const pending = new Set<Element>();
  const queue = (element: Element) => pending.add(element);

  const containingComment = (node: Node): Element | null => {
    let element = node.nodeType === 1 ? node as Element : node.parentElement;
    if (normal) {
      const comment = element?.closest(normalComments);
      return comment && container.contains(comment) ? comment : null;
    }
    while (element && element !== container) {
      if (element.parentElement === container) return element;
      element = element.parentElement;
    }
    return null;
  };

  const observer = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      if (mutation.attributeName === 'style') {
        refreshRuleDisplay(mutation.target as HTMLElement);
        continue;
      }
      if (mutation.attributeName === 'class') {
        // Only a transition into/out of a row or body selector affects text.
        const classes = (mutation.oldValue || '') + ' ' + (mutation.target as Element).className;
        if (!/(?:^|\s)(?:chat-line__message(?:--?body)?|vod-message|text-fragment|mention-fragment|link-fragment|vod-message__timestamp)(?:\s|$)/.test(classes)) continue;
      }
      const existing = containingComment(mutation.target);
      if (existing) {
        queue(existing);
        const parent = mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
        if (mutation.type !== 'attributes' && parent?.closest('#message, #content-text, .text-fragment, .mention-fragment, .link-fragment, .chat-line__message-body, .chat-line__message--body, [data-a-target="chat-line-message-body"]')) {
          bodyUpdates.add(parent.closest('.chat-line__message, .vod-message') ?? existing);
        }
      }
      for (const node of mutation.addedNodes) {
        // Live chat elements belong to the iframe's DOM realm.
        if (node.nodeType !== 1) continue;
        const element = node as Element;
        if (normal) {
          if (element.matches(normalComments)) queue(element);
          element.querySelectorAll(normalComments).forEach(queue);
        } else if (element.parentElement === container) queue(element);
      }
    }
    // Mutations run before paint. Evaluate each dirty row once in this delivery,
    // including clones which can carry another row's permission attribute.
    if (mutations.some(m => m.removedNodes.length)) pruneDetachedRows();
    guard.prune();
    for (const element of pending) if (container.contains(element)) apply(element);
    pending.clear();
    bodyUpdates.clear();
  });
  observers.push(observer);
  observer.observe(container, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeOldValue: platform === 'twitch',
    attributeFilter: ['href', 'data-a-user', 'style', 'id', 'data-message-id', 'data-timestamp-ms', 'datetime', 'data-comment-id', 'data-a-target', 'data-author-id', 'author-type', 'type', 'data-badge', 'alt',
      ...(platform === 'twitch' ? ['class'] : [])],
  });
  console.info(`[Saiji] Observer マウント完了 (${platform} / ${mode})`);
}
