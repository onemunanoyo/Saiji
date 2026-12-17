import { decide } from '../shared/rules';
import { getAuthorId, getMessageText, authorBanKey } from '../shared/selectors';
import type { FilterState, WatchMode } from '../shared/types';

const paid = 'yt-live-chat-paid-message-renderer, yt-live-chat-ticker-paid-message-item-renderer';
const ticker = 'yt-live-chat-ticker-paid-message-item-renderer';

// Fixed copies never count a second time. Prefer the list's message if a
// ticker carries only an amount and a reference to the original.
export function observePaidCopies(list: Element, state: FilterState, mode: WatchMode) {
  const document = list.ownerDocument;
  function checkCopies() {
    for (const copy of document.querySelectorAll(paid)) {
      if (list.contains(copy)) continue;
      const id = copy.getAttribute('data-message-id');
      const original = id ? list.querySelector('yt-live-chat-paid-message-renderer[data-message-id="' + CSS.escape(id) + '"]') : null;
      const allowed = [copy, original].every(row => {
        if (!row) return true;
        const author = getAuthorId(row, 'youtube');
        if (author && (state.bannedUsers.has(author) || state.bannedUsers.has(authorBanKey('youtube',author)))) return false;
        return !decide(getMessageText(row, 'youtube'), state.ngWords, 'youtube', mode, state.preferences);
      });
      copy.toggleAttribute('data-saiji-copy', true);
      copy.toggleAttribute('data-saiji-ready', allowed && Boolean(original || copy.querySelector('#message')
        || copy.matches(ticker) && getAuthorId(copy, 'youtube')));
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
    attributeFilter:['data-message-id','id'] });
  return () => {
    observer.disconnect();
    document.querySelectorAll('[data-saiji-copy]').forEach(el => {
      el.removeAttribute('data-saiji-ready');
      el.removeAttribute('data-saiji-copy');
    });
  };
}
