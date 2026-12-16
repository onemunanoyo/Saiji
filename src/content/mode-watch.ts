import type { WatchMode } from '../shared/types';

export interface ModeSnapshot {
  mode: WatchMode;
  chatDocument: Document | null;
  container: Element | null;
  normalContainer: Element | null;
}

/**
 * YouTube injects the live-chat iframe after the content script starts, and
 * both sites sometimes replace the comment/chat container without a document
 * navigation. Re-evaluate the mode, the iframe document and the watched
 * container, and remount when any of them changes.
 */
export function createModeWatcher(
    read: () => ModeSnapshot,
    remount: (mode: WatchMode) => void,
    intervalMs = 1000,
    initial: ModeSnapshot = read(),
): () => void {
  let previous = initial;
  const timer = setInterval(() => {
    const next = read();
    if (next.mode === previous.mode &&
        next.chatDocument === previous.chatDocument &&
        next.container === previous.container &&
        next.normalContainer === previous.normalContainer) return;
    previous = next;
    remount(next.mode);
  }, intervalMs);
  return () => clearInterval(timer);
}
