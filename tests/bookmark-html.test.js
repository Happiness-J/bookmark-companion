import test from 'node:test';
import assert from 'node:assert/strict';
import { bookmarkCsvFilename, bookmarkExportCounts, bookmarkExportFilename, buildBookmarkCsv, buildBookmarkHtml, chromeTimestamp, classifyBookmarkImportText, escapeHtml } from '../src/bookmark-html.js';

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
  assert.equal(html.includes('>Bookmarks bar</H3>'), false);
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

test('duplicate addresses and quote characters stay in the file', () => {
  const html = buildBookmarkHtml({
    bookmarks: [
      { id: 'one', parentId: '1', index: 0, title: 'Quote "a"', url: 'https://example.com/same', dateAdded: 1700000003000 },
      { id: 'two', parentId: '1', index: 1, title: 'Quote "b"', url: 'https://example.com/same', dateAdded: 1700000004000 },
    ],
    folders: [{ id: '1', parentId: '0', title: 'Bookmarks bar', index: 0, dateAdded: 1700000000000 }],
    scopeId: 'all',
  });
  assert.equal(html.split('https://example.com/same').length - 1, 2);
  assert.equal(html.includes('Quote &quot;a&quot;'), true);
  assert.equal(html.includes('Quote &quot;b&quot;'), true);
  assert.equal(html.includes('Quote "a"'), false);
});

test('export filename uses the local date', () => {
  assert.equal(bookmarkExportFilename(new Date(2026, 11, 3, 9, 5)), 'bookmarks-2026-12-03-0905.html');
  assert.equal(bookmarkExportFilename(new Date(2026, 11, 3, 9, 5), '笔记'), 'bookmarks-2026-12-03-0905-笔记.html');
  assert.equal(bookmarkExportFilename(new Date(2026, 11, 3, 9, 5), 'a/b:c'), 'bookmarks-2026-12-03-0905-a b c.html');
  assert.equal(bookmarkExportFilename(new Date(2026, 11, 3, 9, 5), '   '), 'bookmarks-2026-12-03-0905.html');
});

test('folder headings keep ADD_DATE and sibling folders follow bookmark-bar index', () => {
  const ordered = [
    { id: 'bar', parentId: '0', title: 'Bookmarks bar', index: 0, dateAdded: 1700000010000 },
    { id: 'zebra', parentId: 'bar', title: 'Zebra', index: 0, dateAdded: 1700000011000 },
    { id: 'alpha', parentId: 'bar', title: 'Alpha', index: 1, dateAdded: 1700000012000 },
    { id: 'missing', parentId: 'bar', title: 'Middle' },
    { id: 'blank', parentId: 'bar', title: 'Blank' },
  ];
  const html = buildBookmarkHtml({ bookmarks: [], folders: ordered, scopeId: 'all' });
  const zebra = html.indexOf(`<DT><H3 ADD_DATE="${chromeTimestamp(1700000011000)}">Zebra</H3>`);
  const alpha = html.indexOf(`<DT><H3 ADD_DATE="${chromeTimestamp(1700000012000)}">Alpha</H3>`);
  const blank = html.indexOf('<DT><H3>Blank</H3>');
  const middle = html.indexOf('<DT><H3>Middle</H3>');
  assert.ok(zebra >= 0 && alpha > zebra, 'indexed folders stay in bar order, not title order');
  assert.ok(blank > alpha && middle > blank, 'folders without index fall back to title order after indexed siblings');
  assert.equal(html.includes('ADD_DATE=""'), false);
});

test('a folder heading keeps LAST_MODIFIED when the folder changed after it was added', () => {
  const html = buildBookmarkHtml({
    bookmarks: [],
    folders: [{
      id: 'shelf', parentId: '0', title: 'Shelf', index: 0,
      dateAdded: 1700000030000, dateGroupModified: 1700000039000,
    }],
    scopeId: 'all',
  });
  assert.equal(html.includes('ADD_DATE="1700000030"'), true);
  assert.equal(html.includes('LAST_MODIFIED="1700000039"'), true);
  assert.equal(html.includes('LAST_MODIFIED="1700000030"'), false);
});

test('a folder without dateAdded omits ADD_DATE and does not throw', () => {
  const html = buildBookmarkHtml({
    bookmarks: [],
    folders: [{ id: 'bare', parentId: '0', title: 'Bare folder' }],
    scopeId: 'all',
  });
  assert.equal(html.includes('<DT><H3>Bare folder</H3>'), true);
  assert.equal(html.includes('ADD_DATE'), false);
});

test('flattening keeps folder dateAdded and index for export order', async () => {
  const { flattenBookmarks } = await import('../src/core.js');
  const flat = flattenBookmarks([{ id: '0', children: [{
    id: 'bar', title: 'Bookmarks bar', parentId: '0', index: 0, dateAdded: 1700000020000, children: [
      { id: 'later', title: 'Later', parentId: 'bar', index: 1, dateAdded: 1700000022000, dateGroupModified: 1700000029000, children: [] },
      { id: 'sooner', title: 'Sooner', parentId: 'bar', index: 0, dateAdded: 1700000021000, children: [] },
      { id: 'undated', title: 'Undated', parentId: 'bar', children: [] },
    ],
  }] }]);
  const byId = new Map(flat.folders.map(folder => [folder.id, folder]));
  assert.equal(byId.get('later').index, 1);
  assert.equal(byId.get('later').dateAdded, 1700000022000);
  assert.equal(byId.get('sooner').dateAdded, 1700000021000);
  assert.equal(byId.get('undated').index, undefined);
  assert.equal(byId.get('undated').dateAdded, undefined);
  assert.equal(byId.get('later').dateGroupModified, 1700000029000);
  assert.equal(byId.get('sooner').dateGroupModified, undefined);
  const html = buildBookmarkHtml({ bookmarks: [], folders: flat.folders, scopeId: 'bar' });
  const sooner = html.indexOf(`ADD_DATE="${chromeTimestamp(1700000021000)}"`);
  const later = html.indexOf(`ADD_DATE="${chromeTimestamp(1700000022000)}"`);
  assert.ok(sooner >= 0 && sooner < later);
  assert.equal(html.includes('LAST_MODIFIED="1700000029"'), true);
  assert.equal(html.includes('<DT><H3>Undated</H3>'), true);
});

test('an empty title stays empty instead of being replaced by the address', () => {
  const html = buildBookmarkHtml({
    bookmarks: [
      { id: 'blank', parentId: '1', index: 0, title: '', url: 'https://example.com/untitled', dateAdded: 1700000003000 },
      { id: 'script', parentId: '1', index: 1, title: '   ', url: 'javascript:void(0)', dateAdded: 1700000004000 },
    ],
    folders: [{ id: '1', parentId: '0', title: 'Bookmarks bar', index: 0, dateAdded: 1700000000000 }],
    scopeId: 'all',
  });
  assert.equal(html.includes('    <DT><A HREF="https://example.com/untitled" ADD_DATE="1700000003" LAST_MODIFIED="1700000003"></A>'), true);
  assert.equal(html.includes('    <DT><A HREF="javascript:void(0)" ADD_DATE="1700000004" LAST_MODIFIED="1700000004"></A>'), true);
  assert.equal(html.includes('>https://example.com/untitled<'), false);
  assert.equal(html.includes('>javascript:void(0)<'), false);
});

test('a title keeps its surrounding spaces instead of trimming them away', () => {
  const html = buildBookmarkHtml({
    bookmarks: [
      { id: 'padded', parentId: '1', index: 0, title: ' padded title ', url: 'https://example.com/padded', dateAdded: 1700000003000 },
    ],
    folders: [{ id: '1', parentId: '0', title: 'Bookmarks bar', index: 0, dateAdded: 1700000000000 }],
    scopeId: 'all',
  });
  assert.equal(html.includes('> padded title </A>'), true);
  assert.equal(html.includes('>padded title</A>'), false);
});

test('an empty file and a non-bookmark file are not a finished import', () => {
  assert.equal(classifyBookmarkImportText(''), 'empty');
  assert.equal(classifyBookmarkImportText('   \n'), 'empty');
  assert.equal(classifyBookmarkImportText('hello'), 'bad-format');
  assert.equal(classifyBookmarkImportText('<!DOCTYPE html><title>Notes</title>'), 'bad-format');
  const html = buildBookmarkHtml({ bookmarks: [], folders: [], scopeId: 'all' });
  assert.equal(classifyBookmarkImportText(html), 'netscape');
  assert.equal(classifyBookmarkImportText(html.toLowerCase()), 'netscape');
});

test('the chrome root is not exported as a blank folder', () => {
  const html = buildBookmarkHtml({
    bookmarks,
    folders: [
      { id: '0', parentId: undefined, title: '', index: 0, dateAdded: 1699999999000 },
      ...folders,
    ],
    scopeId: 'all',
  });
  assert.equal(html.includes('<DT><H3 ADD_DATE="1699999999"></H3>'), false);
  assert.equal((html.match(/<H3/g) || []).length, 3);
  assert.equal(html.includes('Docs &amp; notes'), true);
  assert.equal(html.includes('https://example.com/bar'), true);
  const docs = html.indexOf('Docs &amp; notes');
  const bar = html.indexOf('https://example.com/bar');
  assert.ok(docs >= 0 && docs < bar);
});

test('csv counts bookmarks and writes one row for each, including a repeated address', () => {
  const shelf = [
    { id: '10', parentId: '1', title: 'Docs & notes', index: 0 },
    { id: '11', parentId: '10', title: 'Nested', index: 0 },
  ];
  const rows = [
    { id: 'a', parentId: '10', index: 1, title: 'A <guide>', url: 'https://example.com/a?q=1&x=2' },
    { id: 'b', parentId: '11', index: 0, title: 'Nested page', url: 'https://example.com/nested' },
    { id: 'c', parentId: '10', index: 0, title: 'Again', url: 'https://example.com/a?q=1&x=2' },
  ];
  const csv = buildBookmarkCsv({ bookmarks: rows, folders: shelf });
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'title,url,folder');
  assert.equal(lines.length, 4);
  assert.equal(lines.filter(line => line.includes('https://example.com/a?q=1&x=2')).length, 2);
  assert.equal(lines.some(line => line.includes('A <guide>') && line.includes('Docs & notes')), true);
  assert.equal(lines.some(line => line.includes('Docs & notes / Nested')), true);
  assert.equal(csv.includes('<script'), false);
  const quoted = buildBookmarkCsv({
    bookmarks: [{ id: 'q', parentId: '2', title: 'Say "hi", now', url: 'https://example.com/q', index: 0 }],
    folders,
  });
  assert.equal(quoted.includes('"Say ""hi"", now"'), true);
  const formula = buildBookmarkCsv({
    bookmarks: [
      { id: 'eq', parentId: '10', index: 0, title: '=1+1', url: 'https://plain.example/eq' },
      { id: 'plus', parentId: '10', index: 1, title: '+SUM(A1)', url: 'https://plain.example/plus' },
      { id: 'minus', parentId: '10', index: 2, title: '-2+3', url: 'https://plain.example/minus' },
      { id: 'at', parentId: '10', index: 3, title: '@cmd', url: 'https://plain.example/at' },
      { id: 'pad', parentId: '10', index: 4, title: ' =cmd', url: 'https://plain.example/pad' },
      { id: 'tab', parentId: '10', index: 5, title: '\t=cmd', url: 'https://plain.example/tab' },
      { id: 'plain', parentId: '10', index: 6, title: 'Plain title', url: 'https://plain.example/plain' },
    ],
    folders: [{ id: '10', parentId: '1', title: '=Folder', index: 0 }],
  });
  const formulaLines = formula.trim().split('\n').slice(1);
  assert.equal(formulaLines.length, 7);
  for (const line of formulaLines.slice(0, 6)) {
    assert.match(line, /^"'[ \t]*[=+\-@]/);
    assert.equal(/^[=+\-@\t]/.test(line), false);
  }
  assert.equal(formulaLines[4].includes("' =cmd"), true);
  assert.equal(formulaLines[5].includes("'\t=cmd"), true);
  assert.equal(formulaLines[6], 'Plain title,https://plain.example/plain,"\'=Folder"');
  assert.equal(formula.includes('https://plain.example/plain'), true);
  assert.deepEqual(bookmarkExportCounts(bookmarks, folders, '2'), { bookmarks: 2, folders: 2 });
  const rooted = [
    { id: '1', parentId: '0', title: 'Bookmarks bar', index: 0 },
    { id: '10', parentId: '1', title: 'Docs & notes', index: 0 },
    { id: '11', parentId: '10', title: 'Nested', index: 0 },
    { id: '12', parentId: '10', title: 'Hollow', index: 1 },
  ];
  assert.deepEqual(bookmarkExportCounts(rows, rooted, 'all'), { bookmarks: 3, folders: 3 });
  assert.deepEqual(bookmarkExportCounts(rows, rooted, '10'), { bookmarks: 3, folders: 3 });
  const written = buildBookmarkHtml({ bookmarks: rows, folders: rooted, scopeId: 'all' });
  assert.equal((written.match(/<H3/g) || []).length, 3);
  assert.equal((written.match(/<A /g) || []).length, 3);
  assert.equal(bookmarkCsvFilename(new Date('2026-12-23T10:05:00')).endsWith('.csv'), true);
});

test('a description between a folder heading and its list is not a bookmark file', () => {
  const html = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
    '    <DT><H3>Shelf</H3>',
    '    <DD>A folder note</DD>',
    '    <DL><p>',
    '        <DT><A HREF="https://pair.example/kept">Kept page</A>',
    '        <DT><H3>Inner</H3>',
    '        <DL><p>',
    '            <DT><A HREF="https://pair.example/inner">Inner page</A>',
    '        </DL><p>',
    '    </DL><p>',
    '</DL><p>',
    '',
  ].join('\n');
  assert.equal(classifyBookmarkImportText(html), 'netscape');
  assert.equal(classifyBookmarkImportText(html.replace('<DD>A folder note</DD>', '')), 'netscape');
});
