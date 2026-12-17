import type { Platform, WatchMode } from './types';

export const SELECTORS = {
  youtube: {
    iframeSelector: 'iframe#chatframe',
    chatContainer:  '#items',
    authorName:     '#author-name',
    messageText:    '#message',
    // 通常動画コメント用
    normalCommentContainer: '#comments #sections #contents',
    normalCommentThread:    'ytd-comment-thread-renderer',
    normalComment:          'ytd-comment-renderer',
    normalAuthorName:       'a#author-text',
    normalMessageText:      '#content-text',
  },
  twitch: {
    iframeSelector: null as string | null,
    chatContainer:  '.chat-scrollable-area__message-container',
    authorName:     '[data-a-user]',
    messageText:    '.chat-line__message',
  },
} as const;

export function detectPlatform(): Platform | null {
  const { hostname } = location;
  if (hostname.includes('youtube.com')) return 'youtube';
  if (hostname.includes('twitch.tv'))  return 'twitch';
  return null;
}

function standaloneChat(): 'live' | 'archive' | null {
  if (!location.hostname.includes('youtube.com')) return null;
  if (/^\/live_chat\/?$/.test(location.pathname)) return 'live';
  if (/^\/live_chat_replay\/?$/.test(location.pathname)) return 'archive';
  return null;
}

/** ライブ配信かアーカイブか通常動画かを判定 */
export function detectWatchMode(): WatchMode {
  const standalone = standaloneChat();
  if (standalone) return standalone;
  // YouTube: ytd-watch-flexy の is-live 属性で判定
  const watchFlexy = document.querySelector('ytd-watch-flexy');
  if (watchFlexy) {
    const isLive = watchFlexy.getAttribute('is-live');
    if (isLive !== null && isLive !== undefined) return 'live';
    const chatFrame = document.querySelector('iframe#chatframe');
    if (chatFrame) return 'archive';
    return 'normal';
  }
  if (location.hostname.includes('twitch.tv')) {
    return /^\/videos\/\d+(?:\/|$)/.test(location.pathname) ? 'archive' : 'live';
  }
  return 'normal';
}

/** チャット欄が属する document を取得（YouTube は iframe 内） */
export function getChatDocument(platform: Platform): Document | null {
  if (platform === 'twitch' || standaloneChat()) return document;
  // Nested live/replay documents run their own document_start content script.
  return null;
}

/** チャット欄コンテナを取得 */
export function getChatContainer(platform: Platform): Element | null {
  const doc = getChatDocument(platform);
  if (platform === 'twitch' && detectWatchMode() === 'archive') {
    const list = doc?.querySelector('.video-chat__message-list-wrapper ul');
    if (list) return list;
  }
  if (platform === 'youtube') {
    const list = doc?.querySelector('yt-live-chat-item-list-renderer #items');
    if (list) return list;
  }
  return doc?.querySelector(SELECTORS[platform].chatContainer) ?? null;
}

export function authorKeys(platform: Platform, id: string, row: Element): string[] {
  const ids = [id];
  if (platform === 'youtube') {
    if (id.startsWith('@')) ids.push('@' + encodeURIComponent(id.slice(1)));
    if (id.startsWith('channel:')) {
      const name = row.querySelector('#author-name')?.textContent?.trim();
      if (name) ids.push(name);
    }
  }
  return ids.flatMap(value => [authorBanKey(platform, value), value]);
}

export function authorBanKey(platform: Platform, authorId: string): string {
  return `${platform}\u001f${authorId}`;
}

// A thread also contains other comments. Never borrow metadata from a reply,
// including links directly inside #replies before its renderer is mounted.
export function commentPart(el: Element, selector: string): Element | null {
  if (el.tagName !== 'YTD-COMMENT-THREAD-RENDERER') return el.querySelector(selector);
  for (const part of el.querySelectorAll(selector)) {
    const owner = part.closest('ytd-comment-thread-renderer, ytd-comment-renderer, #replies, ytd-comment-replies-renderer');
    if (owner === el) return part;
  }
  return null;
}

/** コメント要素からユーザー識別子を取得 */
export function getAuthorId(el: Element, platform: Platform): string | null {
  if (platform === 'youtube') {
    const isNormal = el.tagName.toLowerCase() === 'ytd-comment-view-model' || el.tagName.toLowerCase() === 'ytd-comment-renderer' || el.tagName.toLowerCase() === 'ytd-comment-thread-renderer' || el.querySelector('a#author-text');
    if (isNormal) {
      const authorEl = commentPart(el, 'a#author-text');
      if (!authorEl) return null;
      const href = authorEl.getAttribute('href');
      if (href) {
        try {
          const path = new URL(href, 'https://www.youtube.com').pathname;
          const id = path.split('/').filter(Boolean).pop();
          if (id) {
            try { return decodeURIComponent(id); } catch { return id; }
          }
        } catch { /* Fall back to the displayed name for malformed links. */ }
      }
      return authorEl.textContent?.trim() ?? null;
    }
  }

  const sel = SELECTORS[platform].authorName;
  const authorEl = el.querySelector(sel);
  if (platform === 'twitch') {
    const direct = el.getAttribute('data-a-user');
    if (direct) return direct;
    const name = el.querySelector('.chat-line__message--username [data-a-user], [data-a-target="chat-message-username"][data-a-user]');
    if (name && !name.closest('.chat-line__message--body, .chat-line__message-body, [data-a-target="chat-line-message-body"], .mention-fragment, .text-fragment, .link-fragment')) return name.getAttribute('data-a-user');
    if (authorEl?.closest('.mention-fragment, .text-fragment, .link-fragment, [data-a-target="chat-line-message-body"], .chat-line__message-body, .chat-line__message--body')) return null;
    return authorEl?.getAttribute('data-a-user') || null;
  }
  const channel = el.getAttribute('data-author-id') || authorEl?.getAttribute('data-author-id');
  if (channel) return 'channel:' + channel;
  if (!authorEl) return null;
  return authorEl.textContent?.trim() ?? null;
}

/** コメント要素からテキストを取得 */
export function getMessageText(el: Element, platform: Platform): string {
  if (platform === 'youtube') {
    const isNormal = el.tagName.toLowerCase() === 'ytd-comment-view-model' || el.tagName.toLowerCase() === 'ytd-comment-renderer' || el.tagName.toLowerCase() === 'ytd-comment-thread-renderer' || el.querySelector('#content-text');
    if (isNormal) {
      return commentPart(el, '#content-text')?.textContent?.trim() ?? '';
    }
  }

  if (platform === 'twitch') {
    // 追加ノードが行本体の場合とラッパーの場合の両方を扱う。
    const line = el.matches('.chat-line__message') || el.matches('.vod-message')
      ? el : el.querySelector('.chat-line__message') ?? el.querySelector('.vod-message');
    if (!line) return '';

    // 行全体には投稿者名が含まれるため、本文コンテナだけを返す。
    const body = line.querySelector('[data-a-target="chat-line-message-body"], .chat-line__message-body');
    if (body) return body.textContent?.trim() ?? '';

    const alternate = line.querySelector('.chat-line__message--body');
    if (alternate) return alternate.textContent?.trim() ?? '';
    // Top-level fragments only. Preserve actual separators in the rendered text.
    if (line.ownerDocument) {
      const parts = Array.from(line.querySelectorAll('.text-fragment, .mention-fragment, .link-fragment'))
        .filter(node => !node.parentElement?.closest('.text-fragment, .mention-fragment, .link-fragment'));
      let result = '';
      for (const [index, part] of parts.entries()) {
        if (index) {
          const gap = line.ownerDocument.createRange();
          gap.setStartAfter(parts[index - 1]);
          gap.setEndBefore(part);
          if (/\s/u.test(gap.toString())) result += ' ';
        }
        result += part.textContent ?? '';
      }
      return result.trim();
    }
    return Array.from(line.querySelectorAll('.text-fragment, .mention-fragment, .link-fragment'))
        .map(fragment => fragment.textContent ?? '')
        .join('')
        .trim();
  }

  return el.querySelector(SELECTORS[platform].messageText)?.textContent?.trim() ?? '';
}

/** 通常動画コメント欄コンテナを取得 */
export function getNormalCommentContainer(): Element | null {
  return document.querySelector('#comments #sections #contents') ?? document.querySelector('ytd-comments');
}