import type { Platform, WatchMode } from '../shared/types';
import { getChatContainer, getNormalCommentContainer, getAuthorId, getMessageText } from '../shared/selectors';
import type { FilterState } from '../shared/types';
import { processElement as filterElement, restoreRuleHidden } from './filter';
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
        () => attemptMount(platform, mode, state, onFiltered, onBan, attempt + 1),
        RETRY_INTERVAL_MS,
    );
    return;
  }

  const apply = (el: Element) => {
    const target = el.matches('ytd-comment-thread-renderer') ? el.querySelector('ytd-comment-renderer') ?? el : el;
    const result = filterElement(target, platform, state, onBan);
    const snapshot = JSON.stringify([getAuthorId(target, platform), getMessageText(target, platform)]);
    const count = () => {
      if (counted.get(target) === snapshot) return;
      counted.set(target, snapshot);
      onFiltered();
    };
    if (result.removed) count();
    else checkToxic(target, platform, state, count);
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
  observer = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (!(node instanceof Element)) continue;
        const process = () => {
          if (!container.contains(node)) return;
          if (!normal || node.matches(normalComments)) apply(node);
          else node.querySelectorAll(normalComments).forEach(apply);
        };
        if (delay > 0) scheduleProcess(process, delay);
        else process();
      }
    }
  });
  observer.observe(container, { childList: true, subtree: normal });
  console.info(`[Saiji] Observer マウント完了 (${platform} / ${mode})`);
}
