import { normalizeUrl } from './core.js';

// Preserve the raw spelling and order of all non-tracking query parameters.
export function withoutTrackingParameters(normalized) {
  const queryStart = normalized.indexOf('?');
  if (queryStart === -1) return normalized;

  const parts = normalized.slice(queryStart + 1).split('&');
  const kept = parts.filter(part => {
    const rawName = part.split('=', 1)[0];
    let name;
    try {
      name = decodeURIComponent(rawName.replace(/\+/g, ' '));
    } catch {
      return true;
    }
    return !(name.startsWith('utm_') || name === 'gclid' || name === 'fbclid' || name === 'msclkid');
  });
  if (kept.length === parts.length) return normalized;
  return normalized.slice(0, queryStart) + (kept.length ? `?${kept.join('&')}` : '');
}

// Groups contain the original bookmark records; no browser APIs or network are used.
export function findDuplicateGroups(bookmarks) {
  const exact = new Map();
  const possible = new Map();
  for (const bookmark of bookmarks) {
    const normalized = normalizeUrl(bookmark.url);
    if (!normalized) continue;

    if (!exact.has(normalized)) exact.set(normalized, []);
    exact.get(normalized).push(bookmark);

    const key = withoutTrackingParameters(normalized);
    if (!possible.has(key)) possible.set(key, { bookmarks: [], exactUrls: new Set() });
    const group = possible.get(key);
    group.bookmarks.push(bookmark);
    group.exactUrls.add(normalized);
  }

  return {
    exact: [...exact.values()].filter(group => group.length > 1),
    // An exact-only group must not also appear as a possible group.
    possible: [...possible.values()].filter(group => group.exactUrls.size > 1).map(group => group.bookmarks),
  };
}
