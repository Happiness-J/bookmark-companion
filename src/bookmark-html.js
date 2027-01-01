// Read-only Netscape bookmark HTML export (Settings > "Your data & permissions").
//
// Same file shape as Chrome Bookmark manager → Export bookmarks. Callers pass
// an already-loaded tree; this module never calls chrome.bookmarks and never
// moves, removes, updates or creates bookmarks. The file contains titles, URLs,
// folder names and dates only — no extension settings, keys or profiles.

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"]/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
  })[character]);
}

export function chromeTimestamp(value) {
  const time = Number(value);
  if (!Number.isFinite(time) || time < 0) return '';
  return String(Math.floor(time / 1000));
}

function folderById(folders) {
  return new Map((folders || []).filter(folder => folder && folder.id != null).map(folder => [String(folder.id), folder]));
}

// Folders that sit inside the chosen scope, plus the selected folder itself
// when the scope is a single folder. Roots (no matching parent in scope) are
// returned in tree order so nesting matches the library.
export function scopeFolders(folders, scopeId = 'all') {
  const list = folders || [];
  const byId = folderById(list);
  if (!scopeId || scopeId === 'all') {
    return list.filter(folder => folder && !byId.has(String(folder.parentId)));
  }
  const selected = byId.get(String(scopeId));
  return selected ? [selected] : [];
}

function childrenOf(parentId, folders, bookmarks) {
  const id = String(parentId);
  const folderChildren = (folders || []).filter(folder => String(folder.parentId) === id);
  const bookmarkChildren = (bookmarks || []).filter(bookmark => String(bookmark.parentId) === id && bookmark.url);
  const ordered = [...folderChildren.map(item => ({ kind: 'folder', item })), ...bookmarkChildren.map(item => ({ kind: 'bookmark', item }))];
  ordered.sort((a, b) => {
    const left = Number(a.item.index);
    const right = Number(b.item.index);
    const leftKnown = Number.isFinite(left);
    const rightKnown = Number.isFinite(right);
    if (leftKnown && rightKnown && left !== right) return left - right;
    if (leftKnown !== rightKnown) return leftKnown ? -1 : 1;
    return String(a.item.title || '').localeCompare(String(b.item.title || ''));
  });
  return ordered;
}

function writeFolder(lines, folder, folders, bookmarks, depth) {
  const indent = '    '.repeat(depth);
  const added = chromeTimestamp(folder.dateAdded);
  const modified = chromeTimestamp(folder.dateGroupModified);
  const dates = [
    added ? ` ADD_DATE="${added}"` : '',
    modified ? ` LAST_MODIFIED="${modified}"` : '',
  ].join('');
  lines.push(`${indent}<DT><H3${dates}>${escapeHtml(folder.title || '')}</H3>`);
  lines.push(`${indent}<DL><p>`);
  for (const child of childrenOf(folder.id, folders, bookmarks)) {
    if (child.kind === 'folder') writeFolder(lines, child.item, folders, bookmarks, depth + 1);
    else writeBookmark(lines, child.item, depth + 1);
  }
  lines.push(`${indent}</DL><p>`);
}

function writeBookmark(lines, bookmark, depth) {
  const indent = '    '.repeat(depth);
  const added = chromeTimestamp(bookmark.dateAdded);
  const modified = chromeTimestamp(bookmark.dateGroupModified ?? bookmark.dateAdded);
  const dates = [
    added ? ` ADD_DATE="${added}"` : '',
    modified ? ` LAST_MODIFIED="${modified}"` : '',
  ].join('');
  const title = String(bookmark.title || '');
  const shown = title.trim() ? title : '';
  lines.push(`${indent}<DT><A HREF="${escapeHtml(bookmark.url)}"${dates}>${escapeHtml(shown)}</A>`);
}

export function buildBookmarkHtml({ bookmarks = [], folders = [], scopeId = 'all' } = {}) {
  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
  ];
  const roots = scopeFolders(folders, scopeId);
  const folderIds = new Set((folders || []).map(folder => String(folder.id)));
  const chromeRoots = new Set(['0', '1', '2', '3']);
  for (const folder of roots) {
    if ((!scopeId || scopeId === 'all') && chromeRoots.has(String(folder.id))) {
      for (const child of childrenOf(folder.id, folders, bookmarks)) {
        if (child.kind === 'folder') writeFolder(lines, child.item, folders, bookmarks, 1);
        else writeBookmark(lines, child.item, 1);
      }
      continue;
    }
    writeFolder(lines, folder, folders, bookmarks, 1);
  }
  // Bookmarks with no folder in this scope (for example items directly under a
  // Chrome root that is not itself exported) stay at the top of the file.
  const loose = (bookmarks || []).filter(bookmark => bookmark?.url && !folderIds.has(String(bookmark.parentId)));
  for (const child of childrenOfLoose(loose)) writeBookmark(lines, child, 1);
  lines.push('</DL><p>');
  return `${lines.join('\n')}\n`;
}

const NETSCAPE_MARK = 'NETSCAPE-BOOKMARK-FILE-1';

export function classifyBookmarkImportText(text) {
  const source = String(text ?? '');
  if (!source.trim()) return 'empty';
  const head = source.slice(0, 4096).toUpperCase();
  if (!head.includes(NETSCAPE_MARK)) return 'bad-format';
  return 'netscape';
}

function childrenOfLoose(bookmarks) {
  return [...bookmarks].sort((a, b) => {
    const left = Number(a.index);
    const right = Number(b.index);
    if (Number.isFinite(left) && Number.isFinite(right) && left !== right) return left - right;
    return String(a.title || '').localeCompare(String(b.title || ''));
  });
}

export function bookmarkExportFilename(date = new Date(), scopeName = '') {
  const value = new Date(date);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  const hour = String(value.getHours()).padStart(2, '0');
  const minute = String(value.getMinutes()).padStart(2, '0');
  const base = `bookmarks-${year}-${month}-${day}-${hour}${minute}`;
  const scope = String(scopeName || '').trim();
  if (!scope) return `${base}.html`;
  const slug = scope.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  return slug ? `${base}-${slug}.html` : `${base}.html`;
}

function csvCell(value) {
  let text = String(value ?? '');
  // A cell that starts with = + - or @ (after spaces or tabs) is a formula
  // in a spreadsheet. Quote it and prefix an apostrophe so the characters
  // stay text. Quoting matters: a bare leading apostrophe is still a formula.
  const inert = /^[ \t]*[=+\-@]/.test(text);
  if (inert) text = `'${text}`;
  if (inert || /[",\n\r]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

export function bookmarkExportCounts(bookmarks = [], folders = [], scopeId = 'all') {
  const html = buildBookmarkHtml({ bookmarks, folders, scopeId });
  return {
    bookmarks: (html.match(/<A /g) || []).length,
    folders: (html.match(/<H3/g) || []).length,
  };
}

function bookmarkFolderPath(bookmark, folders) {
  const byId = folderById(folders);
  const names = [];
  const idOf = value => String(value?.id ?? value ?? '');
  let parent = byId.get(idOf(bookmark?.parentId));
  const seen = new Set();
  while (parent && !seen.has(idOf(parent))) {
    seen.add(idOf(parent));
    const skip = ['0', '1', '2', '3'].includes(idOf(parent));
    if (!skip && parent.title) names.unshift(String(parent.title));
    parent = byId.get(idOf(parent.parentId));
  }
  return names.join(' / ');
}

export function buildBookmarkCsv({ bookmarks = [], folders = [] } = {}) {
  const rows = ['title,url,folder'];
  const ordered = [...(bookmarks || [])].filter(bookmark => bookmark?.url).sort((left, right) => {
    const leftIndex = Number(left.index);
    const rightIndex = Number(right.index);
    if (Number.isFinite(leftIndex) && Number.isFinite(rightIndex) && leftIndex !== rightIndex) return leftIndex - rightIndex;
    return String(left.title || '').localeCompare(String(right.title || ''));
  });
  for (const bookmark of ordered) {
    rows.push([
      csvCell(String(bookmark.title || '')),
      csvCell(bookmark.url),
      csvCell(bookmarkFolderPath(bookmark, folders)),
    ].join(','));
  }
  return `${rows.join('\n')}\n`;
}

export function bookmarkCsvFilename(date = new Date(), scopeName = '') {
  return bookmarkExportFilename(date, scopeName).replace(/\.html$/, '.csv');
}
