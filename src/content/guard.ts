import type { Platform, WatchMode } from '../shared/types';
import { commentPart, getAuthorId } from '../shared/selectors';

export function readable(row: Element, platform: Platform, mode: WatchMode): boolean {
  if (mode === 'normal') {
    if (commentPart(row, '#content-text')) return true;
    // A removed parent must not prevent a separate reply from being read.
    return !row.querySelector(':scope > #comment-container') && !!row.querySelector('#replies');
  }
  if (platform === 'twitch') {
    return !!row.querySelector('[data-a-target="chat-line-message-body"], .chat-line__message-body, .chat-line__message--body, .text-fragment, .mention-fragment, .link-fragment, img.chat-image');
  }
  if (row.matches('yt-live-chat-text-message-renderer, yt-live-chat-paid-message-renderer')) {
    if (!getAuthorId(row, platform)) return false;
    return !!row.querySelector('#message') || (row.matches('yt-live-chat-paid-message-renderer') &&
      !!row.querySelector('#purchase-amount')?.textContent?.trim());
  }
  // Known service notices / non-text events. Unknown text stays covered.
  return !!row.querySelector('#message') || row.matches('yt-live-chat-viewer-engagement-message-renderer, yt-live-chat-paid-sticker-renderer, yt-live-chat-membership-item-renderer, yt-live-chat-mode-change-message-renderer') || !row.textContent?.trim();
}

// Each list owns its own queue and status. A partially assembled message
// delays later chat until it is ready or isolated as an unreadable row.
export function createGuard(container: Element, mode: WatchMode) {
  if (mode !== 'normal') container.setAttribute('data-saiji-list', '');
  const waiting = new Map<Element, number>();
  const delayed = new Set<Element>();
  const notice = document.createElement('div');
  notice.className = 'saiji-recovery';
  notice.setAttribute('role', 'status');
  notice.textContent = chrome.i18n.getMessage('guard_unavailable');

  function flush() {
    if (mode !== 'normal' && [...waiting.values()].some(timer => timer !== 0)) return;
    for (const row of delayed) if (container.contains(row)) row.setAttribute('data-saiji-ready', '');
    delayed.clear();
    if (!waiting.size) notice.remove();
  }
  function hold(row: Element) {
    row.removeAttribute('data-saiji-ready');
    row.setAttribute('data-saiji-pending', '');
    delayed.delete(row);
    if (waiting.has(row)) return;
    waiting.set(row, window.setTimeout(() => {
      if (!container.contains(row)) waiting.delete(row);
      else {
        waiting.set(row, 0);
        if (!notice.isConnected) container.before(notice);
      }
      flush();
    }, 1500));
  }
  function resolve(row: Element) {
    clearTimeout(waiting.get(row));
    waiting.delete(row);
    row.removeAttribute('data-saiji-pending');
    if (!waiting.size && !delayed.size) {
      if (!row.hasAttribute('data-saiji-ready')) row.setAttribute('data-saiji-ready', '');
      if (notice.isConnected) notice.remove();
      return;
    }
    row.removeAttribute('data-saiji-ready');
    delayed.add(row);
    flush();
  }
  function prune() {
    for (const [row,timer] of waiting) if (!container.contains(row)) {
      clearTimeout(timer);
      waiting.delete(row);
    }
    for (const row of delayed) if (!container.contains(row)) delayed.delete(row);
    flush();
  }
  function close() {
    container.removeAttribute('data-saiji-list');
    for (const timer of waiting.values()) clearTimeout(timer);
    notice.remove();
    container.querySelectorAll('[data-saiji-ready], [data-saiji-pending]').forEach(row => {
      row.removeAttribute('data-saiji-ready');
      row.removeAttribute('data-saiji-pending');
    });
  }
  return { hold, resolve, prune, close };
}
