import type { Message } from '../shared/types';
import { getStorageAll } from '../shared/storage';
import { detectPlatform, detectWatchMode, getAuthorId, authorBanKey, getChatContainer, getNormalCommentContainer } from '../shared/selectors';
import type { FilterState } from '../shared/types';
import { mountObserver, dismountObserver } from './observer';
import { mountCommentLock, dismountCommentLock } from './commentLock';
import { createModeWatcher } from './mode-watch';

import { superChatMode } from '../shared/superchat';
import { defaults, preferences } from '../shared/rules';

const _platform = detectPlatform();
if (!_platform) throw new Error('[Saiji] 対象外プラットフォーム');
const platform = _platform;

const state: FilterState = {
  preferences: defaults,
  ngWords:          [],
  bannedUsers:      new Set(),
  violationCounter: new Map(),
  seenViolationKeys: new Set(),
  filterEnabled:    true,
};

let commentLockEnabled = false;

function currentMode() {
  const mode = detectWatchMode();
  const frame = platform === 'youtube'
      ? document.querySelector<HTMLIFrameElement>('iframe#chatframe')
      : null;
  const normalContainer = platform === 'youtube' ? getNormalCommentContainer() : null;
  const container = mode === 'normal' ? normalContainer : getChatContainer(platform);
  return { mode, chatDocument: frame?.contentDocument ?? null, container, normalContainer };
}

async function init(): Promise<void> {
  const storage = await getStorageAll();
  document.documentElement.toggleAttribute('data-saiji-off', !storage.filterEnabled);
  document.documentElement.dataset.saijiPaid = superChatMode(storage.superChat);
  state.preferences = storage.preferences;
  state.ngWords       = storage.ngWords;
  state.bannedUsers   = new Set(storage.bannedIds);
  state.filterEnabled = storage.filterEnabled;
  commentLockEnabled  = storage.commentLockEnabled ?? false;

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.superChat) document.documentElement.dataset.saijiPaid = superChatMode(changes.superChat.newValue);
    if (!changes.preferences) return;
    state.preferences = preferences(changes.preferences.newValue);
    mountObserver(platform, detectWatchMode(), state, handleFiltered, handleBan);
  });

  const initial = currentMode();
  console.info(`[Saiji] 起動 (${platform} / ${initial.mode})`);
  mountObserver(platform, initial.mode, state, handleFiltered, handleBan);
  if (commentLockEnabled) mountCommentLock(platform);

  if (platform === 'youtube' && !isChatFrame) {
    mountMuteButtons();
  }

  // Revoke cloned approvals before a replacement list can paint. The periodic
  // watcher below also covers a root which acquires its selector later.
  const roots = '#items, ytd-comments, #contents, .chat-scrollable-area__message-container, .video-chat__message-list-wrapper, .video-chat__message-list-wrapper ul';
  let previous = initial;
  const replacements = new MutationObserver(records => {
    if (!state.filterEnabled) return;
    if (!records.some(record => {
      if (previous.container?.contains(record.target) || previous.normalContainer?.contains(record.target)) return false;
      return Array.from(record.addedNodes).some(node =>
        node instanceof Element && (node.matches(roots) || node.querySelector(roots)));
    })) return;
    const next = currentMode();
    if (previous.container !== next.container || previous.normalContainer !== next.normalContainer) {
      mountObserver(platform, next.mode, state, handleFiltered, handleBan);
      previous = next;
    }
  });
  replacements.observe(document, {subtree: true, childList: true});

  // YouTube creates the live-chat iframe after this script starts, and both
  // sites replace their comment/chat container without a navigation. Without
  // this watcher, the observer keeps watching a detached element and hides
  // nothing until an unrelated remount happens.
  createModeWatcher(currentMode, mode => {
    previous = currentMode();
    if (!state.filterEnabled) return;
    console.info(`[Saiji] 監視対象の変更 (${mode})`);
    mountObserver(platform, mode, state, handleFiltered, handleBan);
  }, 1000, initial);
}

function handleFiltered(): void {
  void chrome.runtime.sendMessage({ type: 'COUNT_FILTERED' } satisfies Message).catch(() => {});
}

function handleBan(authorId: string): void {
  const msg: Message = { type: 'AUTO_MUTE', authorId };
  void chrome.runtime.sendMessage(msg).catch(() => {});
}

function mountMuteButtons(): void {
  const commentSelector = 'ytd-comment-renderer, ytd-comment-view-model';
  const menuSelector = 'ytd-menu-renderer';
  const decorated = new WeakMap<Element, HTMLButtonElement>();

  const decorate = (menu: Element) => {
    const comment = menu.closest(commentSelector);
    if (!comment) return;
    const currentButton = decorated.get(menu);
    for (const copy of menu.querySelectorAll(':scope > .saiji-mute-user')) {
      if (copy !== currentButton) copy.remove();
    }
    if (currentButton?.parentElement === menu) return;

    const button = document.createElement('button');
    const label = chrome.i18n.getMessage('mute_user') || 'ユーザーをミュート';
    button.type = 'button';
    button.textContent = label;
    button.className = 'saiji-mute-user';
    button.style.cssText = 'color: inherit; background: transparent; border: 1px solid currentColor; border-radius: 4px; cursor: pointer; padding: 2px 6px;';
    button.addEventListener('click', async event => {
      event.stopPropagation();
      const current = menu.closest(commentSelector);
      const authorId = current?.isConnected ? getAuthorId(current, 'youtube') : null;
      if (!authorId || button.disabled) return;
      button.disabled = true;
      try {
        const result = await chrome.runtime.sendMessage({ type: 'ADD_TO_BLACKLIST', authorId: authorBanKey('youtube', authorId) } satisfies Message);
        if (!result?.ok) console.warn('[Saiji] failed to mute user');
      } catch (error) {
        console.warn('[Saiji] failed to mute user', error);
      } finally {
        button.disabled = false;
      }
    });

    decorated.set(menu, button);
    menu.prepend(button);
  };

  const scan = (node: Element) => {
    if (node.matches(menuSelector)) decorate(node);
    node.querySelectorAll(menuSelector).forEach(decorate);
  };
  scan(document.body);
  const observer = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      if (mutation.target instanceof Element && mutation.target.matches(menuSelector)) decorate(mutation.target);
      for (const node of mutation.addedNodes) if (node instanceof Element) scan(node);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

chrome.runtime.onMessage.addListener((msg: Message) => {
  if (!ready) return;
  switch (msg.type) {
    case 'REMOUNT_OBSERVER': {
      const mode = detectWatchMode();
      mountObserver(platform, mode, state, handleFiltered, handleBan);
      if (commentLockEnabled) mountCommentLock(platform);
      break;
    }
    case 'SYNC_BLACKLIST':
      state.bannedUsers = new Set(msg.bannedIds);
      mountObserver(platform, detectWatchMode(), state, handleFiltered, handleBan);
      break;
    case 'SYNC_NG_WORDS':
      state.ngWords = msg.ngWords;
      mountObserver(platform, detectWatchMode(), state, handleFiltered, handleBan);
      break;
    case 'TOGGLE_FILTER':
      state.filterEnabled = msg.enabled;
      document.documentElement.toggleAttribute('data-saiji-off', !msg.enabled);
      if (!msg.enabled) {
        dismountObserver();
      } else {
        const mode = detectWatchMode();
        mountObserver(platform, mode, state, handleFiltered, handleBan);
      }
      break;
    case 'TOGGLE_COMMENT_LOCK':
      commentLockEnabled = msg.enabled;
      if (msg.enabled) {
        mountCommentLock(platform);
      } else {
        dismountCommentLock();
      }
      break;
  }
});

// Every chat iframe owns its own observer, including cross-origin embeds.
const isChatFrame = platform === 'youtube' && /^\/live_chat(?:_replay)?\/?$/.test(location.pathname);
let ready = false;

async function start() {
  if (isChatFrame) document.documentElement.setAttribute('data-saiji-chat', '');
  try {
    await init();
    document.getElementById('saiji-startup-error')?.remove();
    ready = true;
  } catch {
    if (!document.getElementById('saiji-startup-error')) {
      const notice = document.createElement('div');
      notice.id = 'saiji-startup-error';
      notice.setAttribute('role', 'status');
      notice.textContent = chrome.i18n.getMessage('guard_unavailable');
      (getNormalCommentContainer() ?? getChatContainer(platform))?.before(notice);
    }
    if (chrome.runtime.id) setTimeout(start, 2000);
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else void start();
