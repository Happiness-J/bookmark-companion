// Run directly with Node's built-in test runner; no browser or network required.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FIELD_WEIGHTS,
  searchTokens,
  fuzzyFieldScore,
  scoreTokenForBookmark,
  fuzzySearchBookmarks,
  mergeRankedResults,
  matchReasons,
  moveSelectionIndex,
  isSelectionKey,
  shouldOpenSelection,
  createSelectionState
} from '../src/fuzzy-search.js';

const bookmarks = [
  { id: 'a', title: 'GitHub docs', url: 'https://github.com/docs', path: 'Bookmarks bar / Research' },
  { id: 'b', title: 'MDN Web Docs', url: 'https://developer.mozilla.org/zh-CN/docs/Web', path: 'Bookmarks bar / Research' },
  { id: 'c', title: '菜谱大全', url: 'https://example.com/recipes', path: 'Bookmarks bar / 生活' },
  { id: 'd', title: 'Project notes', url: 'https://example.com/github-notes', path: 'Bookmarks bar / Work' }
];
const metadata = {
  a: { summary: '代码托管与协作', tags: ['dev'] },
  c: { summary: '家常菜做法', tags: ['做饭'] }
};

test('exact substring matches and outranks subsequence matches', () => {
  const results = fuzzySearchBookmarks('github', bookmarks, metadata);
  assert.deepEqual(results.map(item => item.id), ['a', 'd']);
  assert.ok(results[0].score > results[1].score);
  assert.equal(typeof results[0].score, 'number');
});

test('omitted characters still match in order (subsequence fuzzy match)', () => {
  // 'd' also matches via its URL (…/github-notes), but the title hit ranks first.
  assert.deepEqual(fuzzySearchBookmarks('gthb', bookmarks, metadata).map(item => item.id), ['a', 'd']);
  assert.deepEqual(fuzzySearchBookmarks('gthub', bookmarks, metadata).map(item => item.id), ['a', 'd']);
  assert.deepEqual(fuzzySearchBookmarks('mdn', bookmarks, metadata).map(item => item.id), ['b']);
});

test('matching is case-insensitive', () => {
  assert.deepEqual(fuzzySearchBookmarks('GTHB', bookmarks, metadata).map(item => item.id), ['a', 'd']);
  assert.deepEqual(fuzzySearchBookmarks('GitHub', bookmarks, metadata).map(item => item.id), ['a', 'd']);
});

test('Chinese queries match title and notes', () => {
  assert.deepEqual(fuzzySearchBookmarks('菜谱', bookmarks, metadata).map(item => item.id), ['c']);
  // Subsequence across the stored summary: 菜 … 做.
  assert.deepEqual(fuzzySearchBookmarks('菜做', bookmarks, metadata).map(item => item.id), ['c']);
  // Tag match: 做饭.
  assert.deepEqual(fuzzySearchBookmarks('做饭', bookmarks, metadata).map(item => item.id), ['c']);
});

test('notes (summary and tags) are searchable fields', () => {
  // 'dev' is an exact substring of b's URL (developer…), so b outranks a's
  // exact tag hit: URL weight (2) beats notes weight (1).
  assert.deepEqual(fuzzySearchBookmarks('dev', bookmarks, metadata).map(item => item.id), ['b', 'a']);
  assert.deepEqual(fuzzySearchBookmarks('代码托管', bookmarks, metadata).map(item => item.id), ['a']);
});

test('URL matches when title and notes do not', () => {
  assert.deepEqual(fuzzySearchBookmarks('mozilla', bookmarks, metadata).map(item => item.id), ['b']);
});

test('every token must match; unmatched token yields nothing', () => {
  assert.deepEqual(fuzzySearchBookmarks('github 菜谱', bookmarks, metadata), []);
  assert.deepEqual(
    fuzzySearchBookmarks('github docs', bookmarks, metadata).map(item => item.id),
    ['a']
  );
});

test('title matches rank above URL-only matches for the same token', () => {
  // 'github' is in a's title and only in d's URL.
  const results = fuzzySearchBookmarks('github', bookmarks, metadata);
  assert.equal(results[0].id, 'a');
  assert.equal(results[1].id, 'd');
});

test('one wrong, extra, missing or swapped letter still matches below a fuzzy hit', () => {
  const swapped = fuzzySearchBookmarks('githbu', bookmarks, metadata);
  assert.deepEqual(swapped.map(item => item.id), ['a', 'd']);
  const fuzzy = fuzzySearchBookmarks('gthb', bookmarks, metadata);
  assert.ok(fuzzy[0].score > swapped[0].score);
  assert.deepEqual(fuzzySearchBookmarks('githxb', bookmarks, metadata).map(item => item.id), ['a', 'd']);
  assert.deepEqual(fuzzySearchBookmarks('githubb', bookmarks, metadata).map(item => item.id), ['a', 'd']);
  assert.deepEqual(fuzzySearchBookmarks('gihub', bookmarks, metadata).map(item => item.id), ['a', 'd']);
  // Two edits, or a three-letter fragment, stay unmatched.
  assert.deepEqual(fuzzySearchBookmarks('githxx', bookmarks, metadata), []);
  assert.deepEqual(fuzzySearchBookmarks('mdx', bookmarks, metadata), []);
});

test('empty or blank query returns nothing, and limit is respected', () => {
  assert.deepEqual(fuzzySearchBookmarks('', bookmarks, metadata), []);
  assert.deepEqual(fuzzySearchBookmarks('   ', bookmarks, metadata), []);
  assert.deepEqual(fuzzySearchBookmarks('github', bookmarks, metadata, 1).map(item => item.id), ['a']);
  assert.deepEqual(fuzzySearchBookmarks('github', bookmarks, metadata, 0), []);
});

test('field scores: exact beats fuzzy, title weight beats URL weight', () => {
  assert.ok(fuzzyFieldScore('github', 'GitHub docs') > fuzzyFieldScore('gthb', 'GitHub docs'));
  assert.equal(fuzzyFieldScore('githbu', 'GitHub docs'), null);
  assert.ok(scoreTokenForBookmark('githbu', bookmarks[0], metadata.a) < fuzzyFieldScore('gthb', 'GitHub docs'));
  assert.equal(fuzzyFieldScore('', 'GitHub docs'), null);
  assert.equal(fuzzyFieldScore('github', ''), null);
  const titleScore = scoreTokenForBookmark('github', bookmarks[0], metadata.a);
  const urlOnlyScore = scoreTokenForBookmark('github', bookmarks[3], metadata.d || {});
  assert.ok(titleScore > urlOnlyScore);
  assert.equal(FIELD_WEIGHTS.title > FIELD_WEIGHTS.url, true);
  assert.equal(scoreTokenForBookmark('zzz', bookmarks[0], metadata.a), null);
});

test('merge keeps exact results first and appends fuzzy-only results once', () => {
  const exact = [{ id: 'a', title: 'GitHub docs', score: 5 }];
  const fuzzy = [
    { id: 'a', title: 'GitHub docs', score: 9 },
    { id: 'd', title: 'Project notes', score: 3 }
  ];
  assert.deepEqual(mergeRankedResults(exact, fuzzy).map(item => item.id), ['a', 'd']);
  assert.deepEqual(mergeRankedResults([], fuzzy).map(item => item.id), ['a', 'd']);
  assert.deepEqual(mergeRankedResults(exact, []), exact);
});

test('keyboard: ArrowDown/ArrowUp move and wrap, Home/End jump', () => {
  assert.equal(moveSelectionIndex('ArrowDown', -1, 3), 0);
  assert.equal(moveSelectionIndex('ArrowDown', 2, 3), 0);
  assert.equal(moveSelectionIndex('ArrowUp', 0, 3), 2);
  assert.equal(moveSelectionIndex('ArrowUp', -1, 3), 2);
  assert.equal(moveSelectionIndex('Home', 2, 3), 0);
  assert.equal(moveSelectionIndex('End', 0, 3), 2);
  assert.equal(moveSelectionIndex('ArrowDown', 1, 3), 2);
  assert.equal(moveSelectionIndex('ArrowDown', -1, 0), -1);
  assert.equal(moveSelectionIndex('ArrowUp', -1, 0), -1);
  assert.equal(moveSelectionIndex('a', 1, 3), 1);
  assert.equal(isSelectionKey('ArrowDown'), true);
  assert.equal(isSelectionKey('Enter'), false);
  assert.equal(isSelectionKey('a'), false);
});

test('keyboard: Enter opens only when a result is selected', () => {
  assert.equal(shouldOpenSelection('Enter', 0), true);
  assert.equal(shouldOpenSelection('Enter', -1), false);
  assert.equal(shouldOpenSelection('ArrowDown', 0), false);
});

test('selection state resets on new results and tracks moves', () => {
  const state = createSelectionState();
  assert.equal(state.index, -1);
  state.reset(3);
  assert.equal(state.index, -1);
  assert.equal(state.move('ArrowDown'), 0);
  assert.equal(state.move('ArrowDown'), 1);
  assert.equal(state.move('ArrowUp'), 0);
  assert.equal(state.shouldOpen('Enter'), true);
  state.reset(2);
  assert.equal(state.index, -1);
  assert.equal(state.shouldOpen('Enter'), false);
  assert.equal(state.move('ArrowUp'), 1);
  state.reset(0);
  assert.equal(state.move('ArrowDown'), -1);
});

test('field scores reward word boundaries and consecutive runs', () => {
  assert.ok(fuzzyFieldScore('docs', 'GitHub docs') > fuzzyFieldScore('ocs', 'GitHub docs'));
  assert.ok(fuzzyFieldScore('git', 'github') > fuzzyFieldScore('gub', 'github'));
  assert.equal(fuzzyFieldScore('github', 'GitHub docs'), 10000 + 6 + 100);
  assert.equal(fuzzyFieldScore('docs', 'GitHub docs'), 10000 + 4 + 50);
});

test('fuzzy search tolerates bad inputs and skips empty entries', () => {
  assert.throws(() => fuzzySearchBookmarks('github', null), TypeError);
  assert.deepEqual(fuzzySearchBookmarks('github', 'not an array'), []);
  assert.deepEqual(fuzzySearchBookmarks('github', [null, undefined, 42, bookmarks[0]]).map(item => item.id), ['a']);
  assert.deepEqual(fuzzySearchBookmarks('github', bookmarks, metadata, -1), []);
  assert.deepEqual(fuzzySearchBookmarks('github', bookmarks).map(item => item.id), ['a', 'd']);
});

test('merge tolerates missing inputs and dedupes repeated fuzzy hits', () => {
  assert.deepEqual(mergeRankedResults(null, null), []);
  assert.deepEqual(mergeRankedResults(undefined, undefined), []);
  assert.deepEqual(
    mergeRankedResults(undefined, [{ id: 'a' }, { id: 'a' }, { id: 'b' }]).map(item => item.id),
    ['a', 'b']);
  assert.deepEqual(mergeRankedResults(null, [{ id: 'c' }]).map(item => item.id), ['c']);
});

test('keyboard selection handles single results, out-of-range input and every navigation key', () => {
  assert.equal(moveSelectionIndex('ArrowDown', 0, 1), 0);
  assert.equal(moveSelectionIndex('ArrowUp', 0, 1), 0);
  assert.equal(moveSelectionIndex('Home', -1, 3), 0);
  assert.equal(moveSelectionIndex('End', -1, 3), 2);
  assert.equal(moveSelectionIndex('ArrowDown', 5, 3), 0);
  assert.equal(moveSelectionIndex('ArrowDown', 0, NaN), -1);
  assert.equal(moveSelectionIndex('ArrowDown', 0, -2), -1);
  assert.equal(isSelectionKey('Home'), true);
  assert.equal(isSelectionKey('End'), true);
  assert.equal(isSelectionKey(' '), false);
  assert.equal(shouldOpenSelection('Enter', 1.5), false);
  assert.equal(shouldOpenSelection(' ', 0), false);
});

test('selection state survives empty resets and Home/End moves', () => {
  const state = createSelectionState();
  state.reset(-3);
  assert.equal(state.count, 0);
  assert.equal(state.move('ArrowDown'), -1);
  state.reset(3);
  assert.equal(state.move('End'), 2);
  assert.equal(state.move('Home'), 0);
  assert.equal(state.shouldOpen(' '), false);
  assert.equal(state.shouldOpen('Enter'), true);
});

test('clearing a search highlight leaves the result count', () => {
  const state = createSelectionState();
  state.reset(4);
  assert.equal(state.move('End'), 3);
  assert.equal(state.clear(), -1);
  assert.equal(state.count, 4);
  assert.equal(state.shouldOpen('Enter'), false);
  assert.equal(state.move('ArrowDown'), 0);
});

test('field weights are frozen with title above URL above path and notes', () => {
  assert.equal(Object.isFrozen(FIELD_WEIGHTS), true);
  assert.deepEqual({ ...FIELD_WEIGHTS }, { title: 3, url: 2, path: 1, notes: 1 });
});

test('match reasons name every field that contains one of the words', () => {
  const item = bookmarks[0];
  assert.deepEqual(matchReasons('github', item, metadata.a, 'en'), ['title', 'address']);
  assert.deepEqual(matchReasons('github', item, metadata.a, 'zh'), ['标题', '网址']);
  assert.deepEqual(matchReasons('Research', item, {}, 'en'), ['folder']);
  assert.deepEqual(matchReasons('代码', item, metadata.a, 'zh'), ['摘要']);
  assert.deepEqual(matchReasons('github 代码', item, metadata.a, 'en'), ['title', 'address', 'summary']);
  assert.deepEqual(matchReasons('gthb', item, metadata.a, 'en'), []);
  assert.deepEqual(matchReasons('note', { id:'k', title:'Kept page', url:'https://notes.example/kept', path:'Shelf' }, { note:'pond note' }, 'en'), ['note']);
  assert.deepEqual(matchReasons('notes.example', { id:'k', title:'Kept page', url:'https://notes.example/kept', path:'Shelf' }, { note:'pond note' }, 'en'), ['address']);
  assert.deepEqual(matchReasons('代码托管', item, metadata.a, 'zh'), ['摘要']);
  assert.deepEqual(matchReasons('dev', item, metadata.a, 'en'), ['tag']);
  assert.deepEqual(matchReasons('做饭', item, metadata.c, 'zh'), ['标签']);
  assert.deepEqual(matchReasons('手写', item, { note: '手写备忘' }, 'zh'), ['笔记']);
  assert.deepEqual(matchReasons('手写', item, { note: '手写备忘', summary: '代码托管' }, 'zh'), ['笔记']);
  assert.deepEqual(matchReasons('', item, metadata.a), []);
  assert.deepEqual(matchReasons('github', null), []);
});

test('an unspaced Chinese phrase requires each adjacent pair, not one distant subsequence', () => {
  assert.deepEqual(fuzzySearchBookmarks('代码托管', bookmarks, metadata).map(item => item.id), ['a']);
  assert.deepEqual(fuzzySearchBookmarks('菜谱大全', bookmarks, metadata).map(item => item.id), ['c']);
  assert.deepEqual(fuzzySearchBookmarks('菜全', bookmarks, metadata), []);
});

test('quotes and brackets stay literal instead of matching as a subsequence', () => {
  const marked = [
    { id: 'quoted', title: 'Quote "star"', url: 'https://sample.test/quote', path: 'Shelf' },
    { id: 'paren', title: 'Plain (star)', url: 'https://sample.test/paren', path: 'Shelf' },
    { id: 'plain', title: 'Plain page', url: 'https://sample.test/plain', path: 'Shelf' },
  ];
  const meta = { plain: { note: 'quoted "note" (tag)' } };
  assert.deepEqual(fuzzySearchBookmarks('""', marked, meta), []);
  assert.deepEqual(fuzzySearchBookmarks('()', marked, meta), []);
  assert.deepEqual(fuzzySearchBookmarks('""', [{ id: 'pair', title: 'A "" pair', url: 'https://sample.test/pair', path: 'Shelf' }], {}).map(item => item.id), ['pair']);
  assert.deepEqual(fuzzySearchBookmarks('()', [{ id: 'pair', title: 'A () pair', url: 'https://sample.test/pair', path: 'Shelf' }], {}).map(item => item.id), ['pair']);
  assert.deepEqual(fuzzySearchBookmarks('.*', marked, meta), []);
  assert.deepEqual(fuzzySearchBookmarks('"', marked, meta).map(item => item.id), ['quoted', 'plain']);
  assert.equal(fuzzySearchBookmarks('"', marked, {}).map(item => item.id).includes('plain'), false);
  assert.deepEqual(fuzzySearchBookmarks('(star)', marked, meta).map(item => item.id), ['paren']);
  assert.deepEqual(fuzzySearchBookmarks('gthb', bookmarks, metadata).map(item => item.id), ['a', 'd']);
});

test('search tokens keep typed words, including an unspaced Chinese phrase', () => {
  assert.deepEqual(searchTokens('代码托管'), ['代码托管']);
  assert.deepEqual(searchTokens('菜'), ['菜']);
  assert.deepEqual(searchTokens('GitHub docs'), ['github', 'docs']);
  assert.deepEqual(searchTokens('github 代码'), ['github', '代码']);
});
