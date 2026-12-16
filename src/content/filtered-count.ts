import type { Platform, WatchMode } from '../shared/types';

// Popup statistics have a different lifetime from the 15-minute violation
// counter. Keep only the current recording's IDs, across seeks and remounts.
export function createFilteredCounter() {
  const rows = new WeakMap<Element, string>();
  const messages = new Set<string>();
  let recording: string | undefined;

  return function forContainer(platform: Platform, mode: WatchMode) {
    const video = platform === 'youtube'
      ? new URLSearchParams(location.search).get('v') || location.pathname
      : location.pathname.replace(/\/$/, '');
    const key = platform + ':' + video;
    if (recording !== key) {
      messages.clear();
      recording = key;
    }

    return (row: Element, snapshot: string): boolean => {
      if (mode === 'archive') {
        const id = row.getAttribute('data-message-id') || row.id;
        if (id) {
          if (messages.has(id)) return false;
          messages.add(id);
          return true;
        }
      }
      // Live rows and posts without stable IDs can be recycled by the site.
      if (rows.get(row) === snapshot) return false;
      rows.set(row, snapshot);
      return true;
    };
  };
}
