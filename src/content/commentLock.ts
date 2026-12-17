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
const lockedButtons = new Set<HTMLButtonElement>();
const lockedInputs = new Set<HTMLElement>();
const observeOptions: MutationObserverInit = {
  childList: true, subtree: true, attributes: true,
  attributeFilter: ['contenteditable', 'data-a-target', 'id'],
};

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

function removeButtonLock(button: HTMLButtonElement): void {
  button.removeEventListener('click', blockClick, true);
  if (button.hasAttribute('data-saiji-locked')) {
    button.removeAttribute('disabled');
    button.removeAttribute('data-saiji-locked');
  }
  lockedButtons.delete(button);
}

function removeInputLock(input: HTMLElement): void {
  input.removeEventListener('keydown', blockEnter, true);
  lockedInputs.delete(input);
}

function applyToElements(doc: Document | null, platform: Platform): void {
  const sel = LOCK_SELECTORS[platform];
  // A hidden composer can coexist with the active one during a redraw.
  const buttons = new Set(doc?.querySelectorAll<HTMLButtonElement>(sel.sendButton));
  const inputs = new Set(doc?.querySelectorAll<HTMLElement>(sel.input));
  for (const button of lockedButtons) if (!buttons.has(button)) removeButtonLock(button);
  for (const input of lockedInputs) if (!inputs.has(input)) removeInputLock(input);
  for (const button of buttons) {
    if (lockedButtons.has(button)) continue;
    lockedButtons.add(button);
    button.addEventListener('click', blockClick, true);
    // Cloned buttons inherit the ownership marker, site-disabled ones do not.
    if (!button.hasAttribute('disabled')) {
      button.setAttribute('data-saiji-locked', '');
      button.setAttribute('disabled', '');
    }
  }
  for (const input of inputs) {
    if (lockedInputs.has(input)) continue;
    lockedInputs.add(input);
    input.addEventListener('keydown', blockEnter, true);
  }
}

let releaseCapture: (() => void) | undefined;

export function mountCommentLock(platform: Platform): void {
  dismountCommentLock();

  const chatDocument = getChatDocument(platform);
  if (!chatDocument) return;
  const capture = (event: KeyboardEvent) => {
    if (event.target instanceof Element && event.target.closest(LOCK_SELECTORS[platform].input)) blockEnter(event);
  };
  chatDocument.addEventListener?.('keydown', capture, true);
  releaseCapture = () => chatDocument.removeEventListener?.('keydown', capture, true);
  const refresh = () => applyToElements(chatDocument, platform);
  rerenderObserver = new MutationObserver(refresh);
  rerenderObserver.observe(document, observeOptions);
  refresh();
}

export function dismountCommentLock(): void {
  releaseCapture?.();
  releaseCapture = undefined;
  rerenderObserver?.disconnect();
  rerenderObserver = null;
  for (const button of lockedButtons) removeButtonLock(button);
  for (const input of lockedInputs) removeInputLock(input);
}
