import type { Platform, WatchMode } from '../shared/types';
import { getChatContainer, getNormalCommentContainer, detectWatchMode, getAuthorId, getMessageText } from '../shared/selectors';
import type { FilterState } from '../shared/types';
import { processElement as filterElement, restoreRuleHidden, refreshRuleDisplay, hideByRule } from './filter';
import { checkToxic, invalidateToxic } from './toxic';

const RETRY_INTERVAL_MS = 1000;
const RETRY_MAX         = 20;

// YouTube の非同期描画を待つ遅延（ms）
const PROCESS_DELAY: Record<Platform, number> = {
  youtube: 200,
  twitch:  0,
};

let observer: MutationObserver | null = null;
let mountGeneration = 0;
const counted = new WeakMap<Element, string>();
const normalComments = 'ytd-comment-thread-renderer, ytd-comment-renderer';

function scheduleProcess(callback: () => void, delay: number): void {
  const current = mountGeneration;
  setTimeout(() => { if (current === mountGeneration) callback(); }, delay);
}
let retryTimer: ReturnType<typeof setTimeout> | null = null;

export function mountObserver(
    platform: Platform,
    mode: WatchMode,
    state: FilterState,
    onFiltered: () => void,
    onBan: (authorId: string) => void,
): void {
  dismountObserver();
  attemptMount(platform, mode, state, onFiltered, onBan, 0);
}

export function dismountObserver(): void {
  mountGeneration++;
  invalidateToxic();
  restoreRuleHidden();
  if (retryTimer !== null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (observer) {
    observer.disconnect();
    observer = null;
  }
}

function attemptMount(
    platform: Platform,
    mode: WatchMode,
    state: FilterState,
    onFiltered: () => void,
    onBan: (authorId: string) => void,
    attempt: number,
): void {
  if (!state.filterEnabled) return;
  const container = mode === 'normal' ? getNormalCommentContainer() : getChatContainer(platform);

  if (!container) {
    if (attempt >= RETRY_MAX) {
      console.warn(`[Saiji] コメント欄/チャット欄が見つかりませんでした (${platform} / ${mode})`);
      return;
    }
    retryTimer = setTimeout(
        () => attemptMount(platform, detectWatchMode(), state, onFiltered, onBan, attempt + 1),
        RETRY_INTERVAL_MS,
    );
    return;
  }

  const snapshots = new WeakMap<Element, string>();
  const applyRow = (el: Element) => {
    const target = el.matches('ytd-comment-thread-renderer') ? el.querySelector('ytd-comment-renderer') ?? el : el;
    const snapshot = JSON.stringify([getAuthorId(target, platform), getMessageText(target, platform)]);
    if (snapshots.get(target) !== snapshot) {
      restoreRuleHidden(target as HTMLElement);
      snapshots.set(target, snapshot);
    }
    const result = filterElement(target, platform, state, onBan);
    const count = () => {
      if (counted.get(target) === snapshot) return;
      counted.set(target, snapshot);
      onFiltered();
    };
    if (result.removed) count();
    else checkToxic(target, platform, state, count);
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
    for (const element of Array.from(elements)) {
      if (normal && element.matches('ytd-comment-thread-renderer') && element.querySelector('ytd-comment-renderer')) continue;
      apply(element);
    }
  };
  if (mode === 'live') scanExisting();
  else scheduleProcess(scanExisting, 500);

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

  observer = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      if (mutation.attributeName === 'style') {
        refreshRuleDisplay(mutation.target as HTMLElement);
        continue;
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
  observer.observe(container, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['href', 'data-a-user', 'style'],
  });
  console.info(`[Saiji] Observer マウント完了 (${platform} / ${mode})`);
}
