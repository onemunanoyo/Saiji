import type { Platform } from '../shared/types';
import { getChatDocument } from '../shared/selectors';
import { isImeComposing } from '../shared/keyboard';

// YouTube/Twitch それぞれの送信ボタン・入力欄セレクタ
const LOCK_SELECTORS = {
  youtube: {
    sendButton: '#send-button button',
    input:      '#input[contenteditable]',
  },
  twitch: {
    sendButton: '[data-a-target="chat-send-button"]',
    input:      '[data-a-target="chat-input"]',
  },
} as const;

let rerenderObserver: MutationObserver | null = null;
let lockedButton: HTMLButtonElement | null = null;
let lockedInput: HTMLElement | null = null;
let ownsDisabled = false;

// click / Enter キーをキャプチャフェーズでキャンセル
function blockClick(e: Event): void {
  e.preventDefault();
  e.stopImmediatePropagation();
}

function blockEnter(e: Event): void {
  const keyboard = e as KeyboardEvent;
  if (isImeComposing(keyboard)) return;
  if (keyboard.key !== 'Enter') return;
  e.preventDefault();
  e.stopImmediatePropagation();
}

function removeButtonLock(): void {
  if (!lockedButton) return;
  lockedButton.removeEventListener('click', blockClick, true);
  if (ownsDisabled) {
    lockedButton.removeAttribute('disabled');
    lockedButton.removeAttribute('data-saiji-locked');
  }
  lockedButton = null;
  ownsDisabled = false;
}

function applyToElements(doc: Document | null, platform: Platform): void {
  const sel = LOCK_SELECTORS[platform];
  const button = doc?.querySelector<HTMLButtonElement>(sel.sendButton) ?? null;
  const input = doc?.querySelector<HTMLElement>(sel.input) ?? null;

  if (button !== lockedButton) {
    removeButtonLock();
    lockedButton = button;
    if (button) {
      button.addEventListener('click', blockClick, true);
      // cloneNode carries the attribute, but not the previous listener.
      ownsDisabled = !button.hasAttribute('disabled') || button.hasAttribute('data-saiji-locked');
      if (ownsDisabled) {
        button.setAttribute('data-saiji-locked', '');
        button.setAttribute('disabled', '');
      }
    }
  }
  if (input !== lockedInput) {
    lockedInput?.removeEventListener('keydown', blockEnter, true);
    lockedInput = input;
    input?.addEventListener('keydown', blockEnter, true);
  }
}

let removeFrameListener: (() => void) | undefined;

export function mountCommentLock(platform: Platform): void {
  dismountCommentLock();

  let chatDocument: Document | null = null;
  let frame: HTMLIFrameElement | null = null;
  function refresh(): void {
    if (platform === 'youtube') {
      const currentFrame = document.querySelector<HTMLIFrameElement>('iframe#chatframe');
      if (currentFrame !== frame) {
        removeFrameListener?.();
        frame = currentFrame;
        frame?.addEventListener('load', refresh);
        removeFrameListener = currentFrame ? () => currentFrame.removeEventListener('load', refresh) : undefined;
      }
    }
    const next = getChatDocument(platform);
    if (next !== chatDocument) {
      chatDocument = next;
      rerenderObserver?.disconnect();
      rerenderObserver?.observe(document, { childList: true, subtree: true });
      if (next && next !== document) rerenderObserver?.observe(next, { childList: true, subtree: true });
    }
    applyToElements(next, platform);
  }

  rerenderObserver = new MutationObserver(refresh);
  rerenderObserver.observe(document, { childList: true, subtree: true });
  refresh();
}

export function dismountCommentLock(): void {
  rerenderObserver?.disconnect();
  rerenderObserver = null;
  removeFrameListener?.();
  removeFrameListener = undefined;
  removeButtonLock();
  lockedInput?.removeEventListener('keydown', blockEnter, true);
  lockedInput = null;
}
