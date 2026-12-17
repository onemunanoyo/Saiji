import type { Platform, WatchMode } from '../shared/types';

// Live DOM ids often identify reusable slots. Only a message-specific
// attribute is reliable there. Replays also expose IDs on the row itself.
export function messageId(row: Element, mode: WatchMode): string {
  if (mode === 'normal') return row.getAttribute('data-comment-id') || '';
  const stable = row.getAttribute('data-message-id');
  if (stable) return 'message:' + stable;
  return mode === 'archive' && row.id ? 'slot:' + row.id : '';
}

// Both strikes and statistics must see intermediate ordinary messages, not
// just the last hidden text. Remember a late ID without counting it twice.
export function createRowTracker() {
  const rows = new WeakMap<Element, { snapshot: string; id: string; counted: boolean }>();
  return (row: Element, snapshot: string, id: string, count: boolean): boolean => {
    const previous = rows.get(row);
    const upgraded = previous?.id.startsWith('slot:') && id.startsWith('message:');
    const same = previous && (id && previous.id && !upgraded
      ? id === previous.id
      : snapshot === previous.snapshot);
    const already = Boolean(same && previous.counted);
    rows.set(row, { snapshot, id: id || (same ? previous.id : ''), counted: count || already });
    return count && !already;
  };
}

// Keep stable IDs for the current source. Weak row identity also survives a
// route switch while the old video remains mounted.
export function createFilteredCounter() {
  let track = createRowTracker();
  const messages = new Set<string>();
  let recording: string | undefined;

  return function forContainer(platform: Platform, mode: WatchMode) {
    const video = platform === 'youtube'
      ? new URLSearchParams(location.search).get('v') || location.pathname
      : location.pathname.replace(/\/$/, '');
    const key = platform + ':' + video;
    if (recording !== key) {
      messages.clear();
      if (platform === 'twitch') track = createRowTracker();
      recording = key;
    }

    return (row: Element, snapshot: string, count = true): boolean => {
      const id = messageId(row, mode);
      const first = track(row, snapshot, id, count);
      if (count && id) {
        const key = mode + ':' + id;
        if (messages.has(key) || messages.size >= 65536) return false;
        messages.add(key);
      }
      return first;
    };
  };
}
