import type { Platform, WatchMode } from '../shared/types';

// Live DOM ids often identify reusable slots. Only a message-specific
// attribute is reliable there. Replays also expose IDs on the row itself.
export function messageId(row: Element, mode: WatchMode): string {
  if (mode === 'normal') return '';
  return row.getAttribute('data-message-id') || (mode === 'archive' ? row.id : '') || '';
}

// Both strikes and statistics must see intermediate ordinary messages, not
// just the last hidden text. Remember a late ID without counting it twice.
export function createRowTracker() {
  const rows = new WeakMap<Element, { snapshot: string; id: string; counted: boolean }>();
  return (row: Element, snapshot: string, id: string, count: boolean): boolean => {
    const previous = rows.get(row);
    const same = previous && (id && previous.id
      ? id === previous.id
      : snapshot === previous.snapshot);
    const already = Boolean(same && previous.counted);
    rows.set(row, { snapshot, id: id || (same ? previous.id : ''), counted: count || already });
    return count && !already;
  };
}

// Popup statistics have a different lifetime from the 15-minute violation
// counter. Keep only the current recording's IDs, across seeks and remounts.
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
      track = createRowTracker();
      recording = key;
    }

    return (row: Element, snapshot: string, count = true): boolean => {
      const id = messageId(row, mode);
      const first = track(row, snapshot, id, count);
      if (count && mode === 'archive' && id) {
        if (messages.has(id)) return false;
        messages.add(id);
      }
      return first;
    };
  };
}
