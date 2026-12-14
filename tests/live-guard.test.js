// Run with Node 22+: node --test tests/live-guard.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { flattenBookmarks } from '../src/core.js';
import { readLiveEligibility } from '../src/live-guard.js';
import { createAnalysisJob, runAnalysisJob } from '../src/analysis-queue.js';

const secret = 'API-KEY-SECRET-DO-NOT-REPORT';
const privateUrl = `https://example.com/private?key=${secret}`;
const baselineTree = () => [{ id: '0', title: '', children: [
  { id: '1', parentId: '0', title: 'Bookmarks bar', children: [
    { id: '2', parentId: '1', title: 'Work', children: [
      { id: 'b1', parentId: '2', title: 'First', url: privateUrl },
      { id: 'b2', parentId: '2', title: 'Second', url: 'https://example.com/two' },
    ] },
    { id: '3', parentId: '1', title: 'Private', children: [] },
  ] },
] }];
const copy = value => structuredClone(value);
const expected = tree => flattenBookmarks(tree).bookmarks.map(({ id, title, url, parentId, path }) => ({ id, title, url, parentId, path }));
const checks = { noCheck: true, noCloud: true };
const options = (tree, rules = {}, ids = expected(tree)) => ({
  ids, checks, getTree: async () => copy(tree), getRules: async () => copy(rules),
});
const code = name => error => {
  assert.equal(error.code, name);
  assert.equal(error.message, name);
  assert.equal(JSON.stringify(error).includes(secret), false);
  assert.equal(error.stack.includes(secret), false);
  assert.equal('cause' in error, false);
  return true;
};

test('returns fresh ordered snapshots and reads both sources twice per call', async () => {
  const tree = baselineTree();
  const ids = expected(tree).reverse();
  let trees = 0, rules = 0;
  const result = await readLiveEligibility({ ids, checks, getTree: () => { trees++; return copy(tree); }, getRules: () => { rules++; return {}; } });
  assert.deepEqual(result, ids);
  assert.notEqual(result[0], ids[0]);
  result[0].title = 'changed';
  assert.notEqual(ids[0].title, result[0].title);
  assert.equal(trees, 2);
  assert.equal(rules, 2);
});

test('same queue batch stops contacting websites after another window enables noCheck', async () => {
  const tree = baselineTree();
  let rules = {};
  const events = [];
  const job = createAnalysisJob({ bookmarks: expected(tree), scopeId: 'all', modelId: 'model', includePageContent: true });
  const result = await runAnalysisJob({ job, saveState: async () => {}, persistResults: async () => events.push('upload'),
    processBatch: async ({ bookmarks }) => {
      for (const bookmark of bookmarks) {
        await readLiveEligibility({ ids: [bookmark], getTree: async () => copy(tree), getRules: async () => copy(rules), checks: { noCheck: true, noCloud: false } });
        events.push(`fetch:${bookmark.id}`); // simulated only, never a real request
        rules = { '2': { noCheck: true } }; // another window saves a rule
      }
      return bookmarks.map(({ id }) => ({ id }));
    },
  });
  assert.deepEqual(events, ['fetch:b1']);
  assert.deepEqual(result.failed, [{ batchIndex: 0, code: 'process-failed' }]);
});

test('moving a bookmark under noCloud after page fetch prevents the whole upload', async () => {
  const tree = baselineTree();
  const ids = expected(tree);
  const rules = { '3': { noCloud: true } };
  await readLiveEligibility({ ...options(tree, rules, [ids[0]]), checks: { noCheck: true, noCloud: false } });
  const parent = tree[0].children[0];
  const moved = parent.children[0].children.shift();
  moved.parentId = '3';
  parent.children[1].children.push(moved);
  let uploaded = false;
  await assert.rejects(async () => {
    await readLiveEligibility({ ...options(tree, rules, ids), checks: { noCheck: false, noCloud: true } });
    uploaded = true; // simulated only
  }, code('LIVE_BOOKMARK_CHANGED'));
  assert.equal(uploaded, false);
  const movedSnapshot = expected(tree).find(item => item.id === 'b1');
  await assert.rejects(readLiveEligibility({ ...options(tree, rules, [movedSnapshot]), checks: { noCheck: false, noCloud: true } }), code('LIVE_NO_CLOUD'));
});

test('respects explicit check switches and inherited rules including root and bookmark', async () => {
  const tree = baselineTree();
  const ids = expected(tree);
  await assert.rejects(readLiveEligibility({ ...options(tree, { '0': { noCheck: true } }, [ids[0]]) }), code('LIVE_NO_CHECK'));
  await assert.rejects(readLiveEligibility({ ...options(tree, { b1: { noCloud: true } }, [ids[0]]) }), code('LIVE_NO_CLOUD'));
  await assert.rejects(readLiveEligibility({ ...options(tree, { '1': { noCloud: true } }, [ids[0]]) }), code('LIVE_NO_CLOUD'));
  assert.equal((await readLiveEligibility({ ...options(tree, { '2': { noCheck: true } }, [ids[0]]), checks: { noCheck: false, noCloud: true } })).length, 1);
  assert.equal((await readLiveEligibility({ ...options(tree, { '2': { noCloud: true } }, [ids[0]]), checks: { noCheck: true, noCloud: false } })).length, 1);
});

test('rejects rename, move, url change, deletion or missing/contradictory ancestors', async () => {
  const original = baselineTree();
  const ids = [expected(original)[0]];
  for (const mutate of [
    tree => { tree[0].children[0].children[0].children[0].title = 'renamed'; },
    tree => { tree[0].children[0].children[0].children[0].url = 'https://example.com/changed'; },
    tree => { tree[0].children[0].children[0].title = 'renamed ancestor'; },
    tree => { tree[0].children[0].children[0].children.shift(); },
  ]) {
    const tree = copy(original); mutate(tree);
    await assert.rejects(readLiveEligibility(options(tree, {}, ids)), code('LIVE_BOOKMARK_CHANGED'));
  }
  for (const mutate of [
    tree => { tree[0].children[0].children[0].parentId = 'missing'; },
    tree => { tree[0].children[0].children[0].children[0].parentId = 'missing'; },
    tree => { tree[0].children[0].children[0].children[0].id = '2'; },
    tree => { tree[0].children[0].children[0].children = {}; },
    tree => { tree[0].id = 'not-root'; },
  ]) {
    const tree = copy(original); mutate(tree);
    await assert.rejects(readLiveEligibility(options(tree, {}, ids)), code('LIVE_DATA_INVALID'));
  }
});

test('detects observed concurrent source changes during paired reads', async () => {
  const initial = baselineTree();
  const ids = [expected(initial)[0]];
  const changed = copy(initial);
  changed[0].children[0].children[0].children[0].title = 'changed during read';
  let treeReads = 0;
  await assert.rejects(readLiveEligibility({ ids, checks, getTree: async () => copy(++treeReads === 1 ? initial : changed), getRules: async () => ({}) }), code('LIVE_BOOKMARK_CHANGED'));
  let ruleReads = 0;
  await assert.rejects(readLiveEligibility({ ids, checks, getTree: async () => copy(initial), getRules: async () => (++ruleReads === 1 ? {} : { '2': { noCheck: true } }) }), code('LIVE_NO_CHECK'));
  // An equal path and unchanged bookmark parent can hide an ancestor replacement.
  const replacement = copy(initial);
  replacement[0].children[0].id = 'new-1';
  replacement[0].children[0].children.forEach(child => { child.parentId = 'new-1'; });
  treeReads = 0;
  await assert.rejects(readLiveEligibility({ ids, checks, getTree: async () => copy(++treeReads === 1 ? initial : replacement), getRules: async () => ({}) }), code('LIVE_STATE_CHANGED'));
});

test('matches flattenBookmarks for empty folder titles and a blank bookmark title', async () => {
  const tree = baselineTree();
  tree[0].children[0].title = '';
  tree[0].children[0].children[0].children[0].title = '';
  const ids = expected(tree);
  assert.equal(ids[0].path, ' / Work');
  assert.equal(ids[0].title, '');
  assert.equal(ids[0].url, privateUrl);
  assert.deepEqual(await readLiveEligibility(options(tree)), ids);
});

test('invalid input, malformed live data, reader errors and denied access are fail-closed and sanitized', async () => {
  const tree = baselineTree();
  const ids = expected(tree);
  await assert.rejects(readLiveEligibility(null), code('LIVE_INVALID_ARGUMENT'));
  const hostile = {};
  Object.defineProperty(hostile, 'ids', { get() { throw new Error(secret); } });
  await assert.rejects(readLiveEligibility(hostile), code('LIVE_INVALID_ARGUMENT'));
  for (const invalid of [
    { ids: ['b1'] }, { ids: [] }, { ids: [ids[0], ids[0]] }, { ids: [{ ...ids[0], path: undefined }] },
    { getTree: null }, { getRules: null }, { checks: {} }, { checks: { noCheck: true } },
    { checks: { noCheck: true, noCloud: 'false' } }, { checks: { ...checks, unknown: true } },
  ]) await assert.rejects(readLiveEligibility({ ...options(tree), ...invalid }), code('LIVE_INVALID_ARGUMENT'));
  for (const rules of [null, [], { '2': null }, { '2': { noCheck: 'false' } }, { '2': { [secret]: true } }]) {
    await assert.rejects(readLiveEligibility(options(tree, rules)), code('LIVE_DATA_INVALID'));
  }
  for (const key of ['getTree', 'getRules']) {
    await assert.rejects(readLiveEligibility({ ...options(tree), [key]: async () => { throw new Error(`${privateUrl} ${secret}`); } }), code('LIVE_READ_FAILED'));
  }
  await assert.rejects(readLiveEligibility({ ...options(tree, { b1: { noCloud: true } }), checks: { noCheck: false, noCloud: true } }), code('LIVE_NO_CLOUD'));
});
