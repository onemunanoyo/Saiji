import type { Platform, WatchMode } from '../shared/types';
import { getChatContainer, getNormalCommentContainer, getAuthorId, getMessageText } from '../shared/selectors';
import type { FilterState } from '../shared/types';
import { processElement as filterElement, restoreRuleHidden, refreshRuleDisplay, hideByRule } from './filter';
import { createFilteredCounter } from './filtered-count';
import { checkToxic, invalidateToxic, refreshToxicDisplay, resumeToxic } from './toxic';

// YouTube の非同期描画を待つ遅延（ms）
const PROCESS_DELAY: Record<Platform, number> = {
  youtube: 200,
  twitch:  0,
};

const observers: MutationObserver[] = [];
let mountGeneration = 0;
const firstHideFor = createFilteredCounter();
const normalComments = 'ytd-comment-thread-renderer, ytd-comment-renderer';

function scheduleProcess(callback: () => void, delay: number): void {
  const current = mountGeneration;
  setTimeout(() => { if (current === mountGeneration) callback(); }, delay);
}


export function mountObserver(
    platform: Platform,
    mode: WatchMode,
    state: FilterState,
    onFiltered: () => void,
    onBan: (authorId: string) => void,
): void {
  dismountObserver();
  if (!state.filterEnabled) return;
  // The mode watcher retries as soon as either missing container appears.
  if (platform === 'youtube') {
    const comments = getNormalCommentContainer();
    if (comments) observeContainer(comments, platform, 'normal', state, onFiltered, onBan);
  }
  if (mode !== 'normal') {
    const chat = getChatContainer(platform);
    if (chat) observeContainer(chat, platform, mode, state, onFiltered, onBan);
  }
}

export function dismountObserver(): void {
  mountGeneration++;
  for (const observer of observers.splice(0)) observer.disconnect();
  invalidateToxic();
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
  const firstHide = firstHideFor(platform, mode);
  const snapshots = new WeakMap<Element, string>();
  const applyRow = (target: Element) => {
    const snapshot = JSON.stringify([getAuthorId(target, platform), getMessageText(target, platform)]);
    if (snapshots.get(target) !== snapshot) {
      restoreRuleHidden(target as HTMLElement);
      snapshots.set(target, snapshot);
    }
    const result = filterElement(target, platform, state, onBan, mode);
    const count = () => {
      if (firstHide(target, snapshot)) onFiltered();
    };
    if (result.removed) count();
    else {
      if (getMessageText(target, platform)) firstHide(target, snapshot, false);
      checkToxic(target, platform, state, count);
    }
    return result.removed;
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
    restoreRuleHidden(element as HTMLElement);
    for (const line of lines) {
      if (applyRow(line) && lines.length === 1) hideByRule(element as HTMLElement);
    }
  };

  const normal = mode === 'normal';
  const scanExisting = () => {
    const elements = normal ? container.querySelectorAll(normalComments) : container.children;
    for (const element of Array.from(elements)) apply(element);
  };
  // Re-evaluate restored rows before the next paint. New DOM still uses the
  // delayed mutation queue while YouTube fills in the author and message.
  scanExisting();

  const delay = normal || mode === 'archive' ? 100 : PROCESS_DELAY[platform];
  const pending = new Set<Element>();
  const queue = (element: Element): void => {
    if (pending.has(element)) return;
    pending.add(element);
    const run = () => {
      pending.delete(element);
      if (container.contains(element)) apply(element);
    };
    if (delay > 0) scheduleProcess(run, delay);
    else run();
  };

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

  // Only watch AI visibility while inference is enabled. Resume just the
  // subtrees that actually deferred a decision behind a hidden ancestor.
  if (state.toxicSettings.enabled) {
    const visibility = new MutationObserver(records => {
      for (const record of records) {
        const changed = record.target as HTMLElement;
        refreshToxicDisplay(changed);
        if (!resumeToxic(changed)) continue;
        const row = containingComment(changed);
        if (row) queue(row);
        if (normal) changed.querySelectorAll(normalComments).forEach(queue);
        else if (changed === container) Array.from(container.children).forEach(queue);
      }
    });
    visibility.observe(container, { subtree: true, attributeFilter: ['style', 'hidden'] });
    observers.push(visibility);
  }

  const observer = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      if (mutation.attributeName === 'style') {
        refreshRuleDisplay(mutation.target as HTMLElement);
        continue;
      }
      if (mutation.attributeName === 'class') {
        // Only a transition into/out of a row or body selector affects text.
        const classes = (mutation.oldValue || '') + ' ' + (mutation.target as Element).className;
        if (!/(?:^|\s)(?:chat-line__message(?:-body)?|vod-message|text-fragment|mention-fragment)(?:\s|$)/.test(classes)) continue;
      }
      const existing = containingComment(mutation.target);
      if (existing) queue(existing);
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
  });
  observers.push(observer);
  observer.observe(container, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeOldValue: platform === 'twitch',
    attributeFilter: ['href', 'data-a-user', 'style', 'id', 'data-message-id',
      ...(platform === 'twitch' ? ['class'] : [])],
  });
  console.info(`[Saiji] Observer マウント完了 (${platform} / ${mode})`);
}
