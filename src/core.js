export function flattenBookmarks(tree) {
  const bookmarks = [];
  const folders = [];
  function visit(node, path, managed) {
    const isManaged = managed || node.unmodifiable === 'managed';
    if (node.url) {
      bookmarks.push({
        id: node.id, title: String(node.title || '').trim() ? node.title : '', url: node.url,
        parentId: node.parentId, index: node.index, path: path.join(' / '),
        managed: isManaged, dateAdded: node.dateAdded, dateGroupModified: node.dateGroupModified
      });
      return;
    }
    const nextPath = node.id === '0' ? path : [...path, node.title || ''];
    if (node.id !== '0') {
      folders.push({
        id: node.id, parentId: node.parentId, path: nextPath.join(' / '), title: node.title,
        managed: isManaged, index: node.index, dateAdded: node.dateAdded, dateGroupModified: node.dateGroupModified
      });
    }
    for (const child of node.children || []) visit(child, nextPath, isManaged);
  }
  for (const root of tree) visit(root, [], false);
  return { bookmarks, folders };
}

export function bookmarkUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

export function normalizeUrl(value) {
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return '';
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
}

export function getCheckUrl(value) {
  const normalized = normalizeUrl(value);
  if (!normalized) return '';
  const url = new URL(normalized);
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const internalSuffixes = ['.localhost', '.local', '.internal', '.lan', '.home', '.corp', '.test', '.invalid'];
  if (!host.includes('.') || host === 'localhost' || host === 'home.arpa' || host.endsWith('.home.arpa') || host === 'localdomain' || host.endsWith('.localdomain') || internalSuffixes.some(suffix => host.endsWith(suffix)) || /^\d+(\.\d+)*$/.test(host) || host.includes(':')) return '';
  url.search = '';
  return url.href;
}


export function describeBookmarkImport(before, after) {
  const previous = before || { bookmarks: [], folders: [] };
  const next = after || { bookmarks: [], folders: [] };
  const beforeIds = new Set(previous.bookmarks.map(item => item.id));
  const afterIds = new Set(next.bookmarks.map(item => item.id));
  const added = next.bookmarks.filter(item => !beforeIds.has(item.id));
  const removed = previous.bookmarks.filter(item => !afterIds.has(item.id));
  const beforeUrls = new Set(previous.bookmarks.map(item => normalizeUrl(item.url)).filter(Boolean));
  const seen = new Set();
  let sameAddress = 0;
  for (const item of added) {
    const url = normalizeUrl(item.url);
    if (!url || !beforeUrls.has(url) || seen.has(url)) continue;
    seen.add(url);
    sameAddress += 1;
  }
  const beforeFolderIds = new Set(previous.folders.map(item => item.id));
  const addedFolders = next.folders.filter(item => !beforeFolderIds.has(item.id));
  const folderPlace = folders => {
    const byId = new Map(folders.map(item => [item.id, item]));
    return item => {
      if (typeof item.path === 'string' && item.path) {
        const parentPath = item.path.endsWith(` / ${item.title || ''}`)
          ? item.path.slice(0, -(item.title || '').length - 3)
          : item.path;
        return `${parentPath}\0${item.title || ''}`;
      }
      const names = [];
      const seen = new Set();
      let parent = byId.get(item.parentId);
      while (parent && !seen.has(parent.id)) {
        seen.add(parent.id);
        if (!['0', '1', '2', '3'].includes(String(parent.id)) && parent.title) names.unshift(parent.title);
        parent = byId.get(parent.parentId);
      }
      return `${names.join(' / ')}\0${item.title || ''}`;
    };
  };
  const placed = list => list.length > 0 && list.every(item => typeof item.path === 'string' && item.path);
  const beforePlace = placed(previous.folders) && placed(next.folders) ? folderPlace(previous.folders) : folderPlace(previous.folders.map(({ path, ...item }) => item));
  const afterPlace = placed(previous.folders) && placed(next.folders) ? folderPlace(next.folders) : folderPlace(next.folders.map(({ path, ...item }) => item));
  const beforeFolderKeys = new Set(previous.folders.map(beforePlace));
  let sameFolderName = 0;
  const seenFolders = new Set();
  for (const folder of addedFolders) {
    const key = afterPlace(folder);
    if (!beforeFolderKeys.has(key) || seenFolders.has(key)) continue;
    seenFolders.add(key);
    sameFolderName += 1;
  }
  return {
    added: added.length,
    removed: removed.length,
    sameAddress,
    addedFolders: addedFolders.length,
    sameFolderName,
    total: next.bookmarks.length,
  };
}

export function findDuplicates(bookmarks) {
  const groups = new Map();
  for (const bookmark of bookmarks) {
    const url = normalizeUrl(bookmark.url);
    if (!url) continue;
    const group = groups.get(url) || [];
    group.push(bookmark);
    groups.set(url, group);
  }
  return [...groups.values()].filter(group => group.length > 1);
}

export function buildFolderIndex(bookmarks, folders) {
  const domains = new Map();
  const folderMap = new Map(folders.filter(folder => !folder.managed).map(folder => [folder.id, folder]));
  for (const bookmark of bookmarks) {
    if (!bookmark.parentId || !folderMap.has(bookmark.parentId)) continue;
    try {
      const host = new URL(bookmark.url).hostname.toLowerCase();
      if (!host) continue;
      const counts = domains.get(host) || new Map();
      counts.set(bookmark.parentId, (counts.get(bookmark.parentId) || 0) + 1);
      domains.set(host, counts);
    } catch { /* Invalid saved URL is ignored. */ }
  }
  return { domains, folderMap };
}

export function recommendFolder(bookmark, bookmarks, folders, index = buildFolderIndex(bookmarks, folders)) {
  let host;
  try { host = new URL(bookmark.url).hostname.toLowerCase(); } catch { return null; }
  const counts = index.domains.get(host);
  if (!counts) return null;
  const ranked = [...counts.entries()].map(([id, count]) => [id, count - (id === bookmark.parentId ? 1 : 0)])
    .filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1]);
  if (!ranked.length || ranked[0][0] === bookmark.parentId || (ranked[1] && ranked[0][1] === ranked[1][1])) return null;
  const target = index.folderMap.get(ranked[0][0]);
  return target ? { folder: target, count: ranked[0][1], reason: 'same-domain' } : null;
}

function searchTokens(query) {
  return String(query || '').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
}

export function searchFolders(query, folders, limit = folders.length) {
  const value = String(query || '').trim().toLocaleLowerCase();
  if (!value) return [];
  const tokens = searchTokens(value);
  return folders.filter(folder => tokens.every(token => folder.path.toLocaleLowerCase().includes(token)))
    .sort((a,b)=>Number(!a.title?.toLocaleLowerCase().includes(value))-Number(!b.title?.toLocaleLowerCase().includes(value)) || a.path.length-b.path.length)
    .slice(0,limit);
}

export function searchBookmarks(query, bookmarks, metadata = {}, limit = 5, webOnly = false) {
  const value = String(query || '').trim().toLocaleLowerCase();
  if (!value) return [];
  const tokens = searchTokens(value);
  return bookmarks.filter(bookmark => !webOnly || normalizeUrl(bookmark.url)).map(bookmark => {
    const extra = metadata[bookmark.id] || {};
    const title = bookmark.title.toLocaleLowerCase();
    const haystack = [title, bookmark.url, bookmark.path, extra.note, extra.summary, ...(Array.isArray(extra.tags) ? extra.tags : [])].join(' ').toLocaleLowerCase();
    if (!tokens.every(token => haystack.includes(token))) return null;
    let score = title.includes(value) ? 5 : 0;
    if (bookmark.url.toLocaleLowerCase().includes(value)) score += 3;
    if (haystack.includes(value)) score += 2;
    return { ...bookmark, score };
  }).filter(Boolean).sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit);
}

const CHROME_ROOT_IDS = new Set(['0', '1', '2', '3']);

/**
 * Empty-folder suggestions. A folder is empty when it contains no bookmarks
 * and no non-empty descendant folder. A folder that only contains empty
 * folders is itself empty. Chrome roots and managed folders are never
 * suggested. This function never mutates the tree.
 */
export function findEmptyFolders(tree) {
  const suggestions = [];
  function visit(node, path, managed) {
    const isManaged = managed || node.unmodifiable === 'managed';
    const nextPath = node.id === '0' ? path : [...path, node.title || ''];
    if (node.url || node.id === '0') {
      for (const child of node.children || []) visit(child, nextPath, isManaged);
      return { empty: false };
    }
    let hasBookmark = false;
    let hasNonEmptyChild = false;
    for (const child of node.children || []) {
      if (child.url) hasBookmark = true;
      else if (!visit(child, nextPath, isManaged).empty) hasNonEmptyChild = true;
    }
    const empty = !hasBookmark && !hasNonEmptyChild;
    if (empty && !isManaged && !CHROME_ROOT_IDS.has(String(node.id))) {
      suggestions.push({ id: node.id, parentId: node.parentId, title: node.title || '', path: nextPath.join(' / ') });
    }
    return { empty };
  }
  for (const root of tree || []) visit(root, [], false);
  return suggestions;
}
