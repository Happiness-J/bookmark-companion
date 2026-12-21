import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The page groups the library once, then asks whether each moved row is in a
// group. Grouping again for every row is the stall this guards against.
function loadDuplicatePeer() {
  const source = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('function duplicatePeer(');
  const end = source.indexOf('function duplicateGroupCountFor(');
  const indexStart = source.indexOf('function duplicatePeerIndex(');
  const indexEnd = source.indexOf('function duplicatePeers(');
  assert.ok(start > 0 && end > start && indexStart > 0 && indexEnd > indexStart);
  const body = `${source.slice(indexStart, indexEnd)}\n${source.slice(start, end)}`;
  let groupings = 0;
  const findDuplicateGroups = bookmarks => {
    groupings += 1;
    const groups = new Map();
    for (const bookmark of bookmarks) {
      const list = groups.get(bookmark.url) || [];
      list.push(bookmark);
      groups.set(bookmark.url, list);
    }
    return { exact: [...groups.values()].filter(group => group.length > 1), possible: [] };
  };
  const loaded = new Function('findDuplicateGroups', `${body}\nreturn { duplicatePeer, duplicatePeerIndex };`)(findDuplicateGroups);
  return { ...loaded, groupings: () => groupings };
}

const loaded = loadDuplicatePeer();
const { duplicatePeer, duplicatePeerIndex } = loaded;

test('一批移动只分组一次，仍能认出同组的那一条', () => {
  const books = Array.from({ length: 2000 }, (_, index) => ({
    id: `b${index}`,
    url: index < 160 ? `https://pair.example/twin-${index >> 1}` : `https://pair.example/page-${index}`,
  }));
  const index = duplicatePeerIndex(books);
  const moved = Array.from({ length: 500 }, (_, index) => `b${index}`);
  const hits = moved.filter(id => duplicatePeer(id, index));
  assert.equal(hits.length, 160);
  assert.equal(duplicatePeer('b160', index), false);
  assert.equal(duplicatePeer('missing', index), false);
  const started = performance.now();
  for (const id of moved) duplicatePeer(id, index);
  assert.ok(performance.now() - started < 50);
  assert.equal(loaded.groupings(), 1);
});
