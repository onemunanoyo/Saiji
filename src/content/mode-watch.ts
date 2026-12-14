import type { WatchMode } from '../shared/types';

export interface ModeSnapshot {
  mode: WatchMode;
  chatDocument: Document | null;
}

/**
 * YouTube injects the live-chat iframe after the content script starts, so the
 * initial mode can be "normal" even on a live watch page. Re-evaluate the mode
 * and the iframe document until they stop changing, and remount when they do.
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
    if (next.mode === previous.mode && next.chatDocument === previous.chatDocument) return;
    previous = next;
    remount(next.mode);
  }, intervalMs);
  return () => clearInterval(timer);
}
