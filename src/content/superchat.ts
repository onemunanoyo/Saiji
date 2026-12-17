import { readable } from './guard';
import { decide } from '../shared/rules';
import { getAuthorId, getMessageText, authorKeys } from '../shared/selectors';
import type { FilterState, WatchMode } from '../shared/types';

const paid = 'yt-live-chat-paid-message-renderer, yt-live-chat-ticker-paid-message-item-renderer';
const ticker = 'yt-live-chat-ticker-paid-message-item-renderer';

// Only retain decisions, never the text of a paid message. Survive observer
// remounts while the same chat is open, including replacement of the list.
const blocked = new Set<string>();
let source = '';

// Fixed copies never count a second time. Prefer the list's message if a
// ticker carries only an amount and a reference to the original.
export function observePaidCopies(list: Element, state: FilterState, mode: WatchMode) {
  const document = list.ownerDocument;
  const nextSource = location.pathname + '?' + new URLSearchParams(location.search).get('v');
  if (source !== nextSource) {
    blocked.clear();
    source = nextSource;
  }
  function passes(row: Element) {
    const author = getAuthorId(row, 'youtube');
    if (author && authorKeys('youtube', author, row).some(key => state.bannedUsers.has(key))) return false;
    return !decide(getMessageText(row, 'youtube'), state.ngWords, 'youtube', mode, state.preferences);
  }

  function checkCopies() {
    const originals = new Map<string, boolean>();
    for (const row of list.querySelectorAll('yt-live-chat-paid-message-renderer[data-message-id]')) {
      const id = row.getAttribute('data-message-id');
      if (!id) continue;
      const allowed = passes(row);
      originals.set(id, allowed && readable(row, 'youtube', mode));
      if (!allowed) {
        if (!blocked.has(id) && blocked.size >= 4096) blocked.delete(blocked.values().next().value!);
        blocked.add(id);
      } else if (row.querySelector('#message')) {
        blocked.delete(id);
      }
    }
    for (const copy of document.querySelectorAll(paid)) {
      if (list.contains(copy)) continue;
      const id = copy.getAttribute('data-message-id') || '';
      const ready = originals.get(id) ?? (copy.matches(ticker)
        ? !!getAuthorId(copy, 'youtube') : readable(copy, 'youtube', mode));
      copy.toggleAttribute('data-saiji-copy', true);
      copy.toggleAttribute('data-saiji-ready', ready && !blocked.has(id) && passes(copy));
    }
  }
  checkCopies();
  const observer = new MutationObserver(records => {
    if (records.some(r => r.target.parentElement?.closest(paid) ||
      r.target instanceof Element && r.target.closest(paid) ||
      [...r.addedNodes, ...r.removedNodes].some(n => n instanceof Element && (n.matches(paid) || n.querySelector(paid))))) {
      checkCopies();
    }
  });
  observer.observe(document, { childList:true, subtree:true, characterData:true, attributes:true,
    attributeFilter:['data-message-id', 'data-author-id', 'id'] });
  return () => {
    observer.disconnect();
    document.querySelectorAll('[data-saiji-copy]').forEach(el => {
      el.removeAttribute('data-saiji-ready');
      el.removeAttribute('data-saiji-copy');
    });
  };
}
