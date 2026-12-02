import test from 'node:test';
import assert from 'node:assert/strict';
import { bookmarkExportFilename, buildBookmarkHtml, chromeTimestamp, escapeHtml } from '../src/bookmark-html.js';

const folders = [
  { id: '1', parentId: '0', title: 'Bookmarks bar', index: 0, dateAdded: 1700000000000 },
  { id: '2', parentId: '1', title: 'Docs & notes', index: 0, dateAdded: 1700000001000 },
  { id: '3', parentId: '2', title: 'Nested', index: 0, dateAdded: 1700000002000 },
];
const bookmarks = [
  { id: 'a', parentId: '2', index: 1, title: 'A <guide>', url: 'https://example.com/a?q=1&x=2', dateAdded: 1700000003000 },
  { id: 'b', parentId: '3', index: 0, title: 'Nested page', url: 'https://example.com/nested', dateAdded: 1700000004000, dateGroupModified: 1700000005000 },
  { id: 'c', parentId: '1', index: 1, title: 'Bar item', url: 'https://example.com/bar', dateAdded: 1700000006000 },
];

test('html escapes titles and urls', () => {
  assert.equal(escapeHtml('A <b> & "c"'), 'A &lt;b&gt; &amp; &quot;c&quot;');
  const html = buildBookmarkHtml({ bookmarks, folders, scopeId: 'all' });
  assert.equal(html.includes('A &lt;guide&gt;'), true);
  assert.equal(html.includes('Docs &amp; notes'), true);
  assert.equal(html.includes('https://example.com/a?q=1&amp;x=2'), true);
  assert.equal(html.includes('<script'), false);
});

test('netscape header and nested folders stay intact', () => {
  const html = buildBookmarkHtml({ bookmarks, folders, scopeId: 'all' });
  assert.equal(html.startsWith('<!DOCTYPE NETSCAPE-Bookmark-file-1>\n'), true);
  assert.equal(html.includes('<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">'), true);
  assert.equal(html.includes('<TITLE>Bookmarks</TITLE>'), true);
  assert.equal(html.includes('<H1>Bookmarks</H1>'), true);
  const docs = html.indexOf('Docs &amp; notes');
  const nestedFolder = html.indexOf('>Nested</H3>');
  const nestedBookmark = html.indexOf('https://example.com/nested');
  const bar = html.indexOf('https://example.com/bar');
  assert.ok(docs < nestedFolder && nestedFolder < nestedBookmark);
  assert.ok(nestedBookmark < bar);
  assert.equal(html.includes(`ADD_DATE="${chromeTimestamp(1700000003000)}"`), true);
  assert.equal(html.includes(`LAST_MODIFIED="${chromeTimestamp(1700000005000)}"`), true);
});

test('folder scope exports that folder and its descendants only', () => {
  const html = buildBookmarkHtml({ bookmarks, folders, scopeId: '2' });
  assert.equal(html.includes('Docs &amp; notes'), true);
  assert.equal(html.includes('https://example.com/nested'), true);
  assert.equal(html.includes('https://example.com/a?q=1&amp;x=2'), true);
  assert.equal(html.includes('Bookmarks bar'), false);
  assert.equal(html.includes('https://example.com/bar'), false);
});

test('empty scope exports a valid empty file', () => {
  const html = buildBookmarkHtml({ bookmarks: [], folders: [], scopeId: 'all' });
  assert.equal(html.startsWith('<!DOCTYPE NETSCAPE-Bookmark-file-1>\n'), true);
  assert.equal(html.includes('<DT>'), false);
  assert.equal(html.endsWith('</DL><p>\n'), true);
});

test('export filename uses the local date', () => {
  assert.equal(bookmarkExportFilename(new Date(2026, 11, 3)), 'bookmarks-2026-12-03.html');
});
