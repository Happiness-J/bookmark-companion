// Run directly with Node's built-in test runner; no browser or network required.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runSemanticIndex, listSemanticIndex, getSemanticIndexState, deleteSemanticIndex,
  createIndexedDBSemanticStore, withSemanticIndexLock, semanticProgressLine, semanticSearchLine,
  semanticFreshness, semanticHitReason, semanticInventoryLine } from '../src/semantic-index.js';

const baseUrl = 'https://api.example.com/v1';
const model = 'embedding-v1';
const apiKey = 'sensitive-test-key';

// Real-browser helpers (phase 1 item 2): prefer explicit env paths, then fall
// back to a local Chrome install and to the fake-indexeddb devDependency, so a
// plain `npm test` runs the browser/IndexedDB cases after `npm install`.
// Nothing here touches the network or a real Chrome profile.
const CHROME_CANDIDATES = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'];
function findChromeBinary() {
  if (process.env.SEMANTIC_TEST_CHROME) return process.env.SEMANTIC_TEST_CHROME;
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  return CHROME_CANDIDATES.find(path => existsSync(path)) || null;
}
const chromeBinary = findChromeBinary();
function loadFakeIndexedDB() {
  try { return createRequire(import.meta.url)('fake-indexeddb').indexedDB; } catch { return null; }
}
const makeItems = count => Array.from({ length: count }, (_, i) => ({
  id: String(i + 1), title: `title ${i + 1}`, url: `https://bookmark.example/${i + 1}?private=1`, summary: `summary ${i + 1}`,
}));
const clone = value => value === undefined ? undefined : structuredClone(value);
function memoryStore() {
  const states = new Map(), metas = new Map(), records = new Map();
  let failMethod = null, failAfter = 0;
  function check(name) {
    if (name === failMethod && failAfter-- <= 0) { failMethod = null; throw new Error(`injected ${apiKey} ${baseUrl}`); }
  }
  const mapKey = (ns, id) => JSON.stringify([ns, id]);
  return {
    states, metas, records,
    fail(name, after = 0) { failMethod = name; failAfter = after; },
    async readState(ns) { check('readState'); return clone(states.get(ns)); },
    async readMeta(ns) { check('readMeta'); return clone(metas.get(ns)); },
    async readRecords(ns, ids) { check('readRecords'); return ids.map(id => clone(records.get(mapKey(ns, id)))); },
    async commit(ns, { state, dimension, records: batch }) {
      check('commit'); // failure happens before any mutation (atomic backend)
      states.set(ns, clone(state));
      if (dimension != null) metas.set(ns, { namespace: ns, dimension });
      for (const record of batch) records.set(mapKey(ns, record.id), clone(record));
    },
    async deleteNamespace(ns) {
      check('deleteNamespace');
      states.delete(ns); metas.delete(ns);
      for (const [key, value] of records) if (value.namespace === ns) records.delete(key);
    },
    async countRecords(ns) {
      check('countRecords');
      let count = 0;
      for (const value of records.values()) if (value.namespace === ns) count += 1;
      return count;
    },
  };
}
// This fake lock serializes independent callers for the same namespace.
function makeLock() {
  const tails = new Map();
  return async (namespace, callback) => {
    const previous = tails.get(namespace) || Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    tails.set(namespace, current);
    await previous;
    try { return await callback(); } finally {
      release();
      if (tails.get(namespace) === current) tails.delete(namespace);
    }
  };
}
const allow = async () => true;
const buildOptions = (store, bookmarks, overrides = {}) => ({
  store, bookmarks, baseUrl, model, apiKey, confirmed: true, checkBatch: allow, withLock: makeLock(),
  embedBatch: async ({ texts }) => texts.map((_, i) => [i + 1, 1]), ...overrides,
});
async function collect(options) {
  const result = [];
  for await (const page of listSemanticIndex({ baseUrl, model, checkBatch: allow, ...options })) result.push(...page);
  return result;
}
function rejectsCode(promise, code) {
  return assert.rejects(promise, error => {
    assert.equal(error.code, code);
    assert.equal(error.message, code);
    assert.equal(error.message.includes(apiKey), false);
    return true;
  });
}


test('progress copy counts bookmarks walked, newly saved and already saved', () => {
  const running = semanticProgressLine({ status: 'running', cursor: 40, total: 70, indexed: 38, skipped: 2, batchIndexed: 8, batchSkipped: 2 }, 'zh');
  assert.match(running, /正在建立索引/);
  assert.match(running, /看过 40 \/ 70 条/);
  assert.match(running, /累计新写入 38 条/);
  assert.match(running, /累计沿用已有 2 条/);
  assert.match(running, /这一批新写入 8 条/);
  assert.match(running, /沿用已有 2 条/);
  assert.match(running, /书签没有改动/);
  const paused = semanticProgressLine({ status: 'paused', cursor: 32, total: 70, indexed: 32, skipped: 0, batchIndexed: 32, batchSkipped: 0 }, 'en');
  assert.match(paused, /Indexing stopped here/);
  assert.match(paused, /Looked at 32 of 70/);
  assert.match(paused, /Newly saved 32 in total/);
  assert.match(paused, /This batch newly saved 32/);
  assert.match(paused, /Closing the page does not continue it/);
  const oldPause = semanticProgressLine({ status: 'paused', cursor: 32, total: 70, indexed: 32, skipped: 0 }, 'en');
  assert.match(oldPause, /Newly saved 32 in total/);
  assert.doesNotMatch(oldPause, /This batch/);
  const failed = semanticProgressLine({ status: 'failed', cursor: 32, total: 70, indexed: 32, skipped: 0, failure: 'INVALID_VECTORS' }, 'zh');
  assert.match(failed, /返回的向量没法用/);
  assert.match(failed, /看过 32 \/ 70/);
  assert.ok(failed.indexOf('返回的向量没法用') < failed.indexOf('看过 32'));
  assert.match(failed, /进度仍是/);
  assert.match(failed, /这一批没有写入/);
  const embed = semanticProgressLine({ status: 'failed', cursor: 0, total: 4, indexed: 0, skipped: 0, failure: 'EMBED_FAILED' }, 'en');
  assert.match(embed, /Progress stays/);
  assert.ok(embed.toLowerCase().indexOf('index request failed') < embed.indexOf('Looked at'));

  assert.match(embed, /index request failed/);
  assert.match(embed, /this batch was not saved/i);
  assert.match(embed, /No bookmark was moved or deleted/);
  const rejected = semanticProgressLine({ status: 'failed', cursor: 0, total: 2, indexed: 0, skipped: 0, failure: 'EMBED_UNAUTHORIZED' }, 'zh');
  assert.match(rejected, /拒绝了密钥/);
  assert.match(rejected, /核对密钥/);
  const missingModel = semanticProgressLine({ status: 'failed', cursor: 0, total: 2, indexed: 0, skipped: 0, failure: 'EMBED_NOT_FOUND' }, 'en');
  assert.match(missingModel, /does not exist/);
  assert.match(missingModel, /model name/);
  const crowded = semanticProgressLine({ status: 'failed', cursor: 0, total: 2, indexed: 0, skipped: 0, failure: 'EMBED_RATE_LIMIT' }, 'zh');
  assert.match(crowded, /请求太密/);
  assert.match(crowded, /等一会儿/);
  const denied = semanticProgressLine({ status: 'failed', cursor: 1, total: 4, indexed: 1, skipped: 0, failure: 'PROTECTION_DENIED' }, 'zh');
  assert.match(denied, /不允许发送/);
  const done = semanticProgressLine({ status: 'completed', cursor: 4, total: 4, indexed: 3, skipped: 1 }, 'zh');
  assert.match(done, /索引建完/);
  assert.match(done, /这一轮要看的都看过了/);
  assert.match(done, /不会出现在按意思找的结果里/);
  const mid = semanticProgressLine({ status: 'running', cursor: 1, total: 4, indexed: 1, skipped: 0, batchIndexed: 1, batchSkipped: 0 }, 'en');
  assert.match(mid, /Looked at 1 of 4/);
  assert.match(mid, /3 still to look at/);
  assert.match(mid, /Only a bookmark that has not been looked at can be sent again/);
  const runningZh = semanticProgressLine({ status: 'paused', cursor: 2, total: 5, indexed: 1, skipped: 1 }, 'zh');
  assert.match(runningZh, /还剩 3 条要看/);
  assert.match(runningZh, /还没看的才会再发送/);
});

test('search copy says which bookmarks are stale, empty or held back from AI', () => {
  const fresh = semanticFreshness({ eligible: 4, searchable: 3, heldBack: 1 });
  assert.deepEqual(fresh, { eligible: 4, searchable: 3, stale: 1, heldBack: 1 });
  const stale = semanticSearchLine({ language: 'zh', shown: 2, eligible: 4, searchable: 3, heldBack: 1, querySent: true });
  assert.match(stale, /列出 2 条/);
  assert.match(stale, /可索引 4 条，其中 3 条向量还对得上/);
  assert.match(stale, /有 1 条是新建或改过之后还没重建索引/);
  assert.match(stale, /上面的书签搜索仍能/);
  assert.match(stale, /删掉的书签两边都不会再列出/);
  assert.doesNotMatch(stale, /删过之后/);
  const reason = semanticHitReason('zh');
  assert.match(reason, /标题、网址或摘要/);
  assert.match(reason, /笔记不在向量里/);
  assert.match(reason, /库搜索才会按笔记列出/);
  const english = semanticHitReason('en');
  assert.match(english, /title, address or summary/);
  assert.match(english, /not why this matched/);
  assert.match(english, /Library search is what lists a note/);
  const staleEnglish = semanticSearchLine({ language: 'en', shown: 1, eligible: 2, searchable: 1, heldBack: 0, querySent: true });
  assert.match(staleEnglish, /bookmark search above can still match/);
  assert.match(staleEnglish, /not listed in either place/);
  assert.match(stale, /禁止发送 AI/);
  assert.match(stale, /搜索词已经发给这个服务/);
  const empty = semanticSearchLine({ language: 'en', shown: 0, eligible: 2, searchable: 2, heldBack: 0, querySent: true });
  assert.match(empty, /Showing 0/);
  assert.match(empty, /The index matches the bookmarks it can include/);
  assert.doesNotMatch(empty, /do not send to AI/i);
  const quiet = semanticSearchLine({ language: 'zh', shown: 0, eligible: 0, searchable: 0, heldBack: 2, querySent: false });
  assert.match(quiet, /这次没有发送搜索词/);
  assert.match(quiet, /另有 2 条设了「禁止发送 AI」/);
  assert.match(stale, /你写的笔记不在索引请求里/);
  assert.match(staleEnglish, /A note you wrote is not in an index request/);
  assert.match(staleEnglish, /editing it does not make these vectors stale/);
});

test('builds all 257 entries in bounded serial batches and lists them in pages', async () => {
  const store = memoryStore(), items = makeItems(257), calls = [];
  let active = 0;
  const state = await runSemanticIndex(buildOptions(store, items, { embedBatch: async request => {
    assert.equal(active++, 0);
    calls.push(request.texts.length);
    assert.equal(request.apiKey, apiKey);
    await Promise.resolve();
    active--;
    return request.texts.map(() => [1, 2]);
  } }));
  assert.deepEqual(calls, [32, 32, 32, 32, 32, 32, 32, 32, 1]);
  assert.equal(state.status, 'completed');
  assert.equal(state.indexed, 257);
  assert.equal(state.cursor, 257);
  assert.equal(store.records.size, 257);
  const found = await collect({ store, bookmarks: items, pageSize: 19 });
  assert.equal(found.length, 257);
  assert.deepEqual(found[256], { id: '257', vector: [1, 2] });
});

test('incremental scan skips unchanged records, updates title, URL and summary independently', async () => {
  const store = memoryStore(), items = makeItems(40), calls = [];
  const embedBatch = async ({ texts }) => { calls.push(...texts); return texts.map(() => [1, 1]); };
  await runSemanticIndex(buildOptions(store, items, { embedBatch }));
  calls.length = 0;
  const edited = clone(items);
  edited[0].title += ' updated'; edited[1].url += '&new=1'; edited[2].summary += ' updated';
  assert.equal((await collect({ store, bookmarks: edited })).length, 37);
  const state = await runSemanticIndex(buildOptions(store, edited, { embedBatch }));
  assert.equal(state.status, 'completed');
  assert.equal(state.indexed, 3); assert.equal(state.skipped, 37); assert.equal(calls.length, 3);
  assert.equal((await collect({ store, bookmarks: edited })).length, 40);
  calls.length = 0;
  const again = await runSemanticIndex(buildOptions(store, edited, { embedBatch }));
  assert.equal(again.indexed, 0); assert.equal(again.skipped, 40); assert.equal(calls.length, 0);
});

test('inventory names stored rows and does not invent a count', () => {
  const known = semanticInventoryLine({ language: 'zh', stored: 4, dimension: 2 });
  assert.match(known, /实际保存 4 条/);
  assert.match(known, /每条 2 个数/);
  assert.match(known, /不含你写的笔记/);
  assert.match(known, /移动书签不会让这条向量失效/);
  assert.equal(known.includes('进度里记了'), false);
  const missing = semanticInventoryLine({ language: 'en', stored: null, dimension: null });
  assert.match(missing, /cannot count/);
  assert.equal(/\d+ saved rows/.test(missing), false);
});

test('a changed note is outside the fingerprint, a changed summary is not', async () => {
  const store = memoryStore(), items = makeItems(1);
  await runSemanticIndex(buildOptions(store, items));
  const noted = clone(items);
  noted[0].note = 'a note the person wrote';
  assert.equal((await collect({ store, bookmarks: noted })).length, 1);
  const summarized = clone(items);
  summarized[0].summary = 'rewritten summary';
  assert.equal((await collect({ store, bookmarks: summarized })).length, 0);
});

test('a moved bookmark still matches and a removed id stays stored until that namespace is deleted', async () => {
  const store = memoryStore(), items = makeItems(3);
  const state = await runSemanticIndex(buildOptions(store, items));
  assert.equal(state.indexed, 3);
  assert.equal((await getSemanticIndexState({ store, baseUrl, model })).records, 3);
  assert.equal((await collect({ store, bookmarks: clone(items) })).length, 3);
  const removed = items.slice(1);
  const again = await runSemanticIndex(buildOptions(store, removed));
  assert.equal(again.skipped, 2);
  assert.equal((await collect({ store, bookmarks: removed })).length, 2);
  assert.equal((await getSemanticIndexState({ store, baseUrl, model })).records, 3);
});

test('fingerprint includes untruncated bookmark fields', async () => {
  const store = memoryStore(), items = makeItems(1);
  items[0].url = 'https://example.com/' + 'x'.repeat(8000);
  items[0].summary = 'a'.repeat(200);
  await runSemanticIndex(buildOptions(store, items));
  const edited = clone(items); edited[0].summary += 'z';
  assert.equal((await collect({ store, bookmarks: edited })).length, 0);
  assert.equal((await runSemanticIndex(buildOptions(store, edited))).indexed, 1);
});

test('pause at a batch boundary, recreate caller, explicitly confirm and resume without replay', async () => {
  const store = memoryStore(), items = makeItems(70), controller = new AbortController();
  let calls = 0;
  const paused = await runSemanticIndex(buildOptions(store, items, {
    signal: controller.signal,
    embedBatch: async ({ texts }) => { calls++; return texts.map(() => [1, 1]); },
    onProgress: state => { if (state.cursor === 32) controller.abort(); },
  }));
  assert.equal(paused.status, 'paused'); assert.equal(paused.cursor, 32); assert.equal(calls, 1);
  assert.equal((await getSemanticIndexState({ store, baseUrl, model })).state.cursor, 32);
  await rejectsCode(runSemanticIndex(buildOptions(store, items, { confirmed: false })), 'INVALID_ARGUMENT');
  const resumed = await runSemanticIndex(buildOptions(store, items, {
    embedBatch: async ({ texts }) => { calls++; return texts.map(() => [1, 1]); },
  }));
  assert.equal(resumed.status, 'completed'); assert.equal(resumed.indexed, 70); assert.equal(calls, 3);
});

test('abort during request discards returned vectors and does not advance', async () => {
  const store = memoryStore(), items = makeItems(2), controller = new AbortController();
  const state = await runSemanticIndex(buildOptions(store, items, { signal: controller.signal,
    embedBatch: async ({ texts }) => { controller.abort(); return texts.map(() => [1, 2]); } }));
  assert.equal(state.status, 'paused'); assert.equal(state.cursor, 0); assert.equal(store.records.size, 0);
  assert.equal((await runSemanticIndex(buildOptions(store, items))).cursor, 2);
});

test('a changed incomplete definition requires explicit restart, which preserves old records', async () => {
  const store = memoryStore(), items = makeItems(35), controller = new AbortController();
  await runSemanticIndex(buildOptions(store, items, { signal: controller.signal,
    onProgress: state => { if (state.cursor === 32) controller.abort(); } }));
  const edited = clone(items); edited[34].title += ' changed';
  await rejectsCode(runSemanticIndex(buildOptions(store, edited)), 'DATA_CHANGED');
  assert.equal(store.records.size, 32);
  const state = await runSemanticIndex(buildOptions(store, edited, { restart: true }));
  assert.equal(state.skipped, 32); assert.equal(state.indexed, 3); assert.equal(state.status, 'completed');
});

test('checks protection before every batch and again after embedding; denied batches do not commit', async () => {
  const store = memoryStore(), items = makeItems(40), phases = []; let calls = 0;
  const state = await runSemanticIndex(buildOptions(store, items, {
    checkBatch: async (batch, phase) => { phases.push([batch[0].id, phase]); return batch[0].id !== '33' || phase !== 'beforeCommit'; },
    embedBatch: async ({ texts }) => { calls++; return texts.map(() => [1]); },
  }));
  assert.deepEqual(phases, [['1', 'before'], ['1', 'beforeSend'], ['1', 'beforeCommit'], ['33', 'before'], ['33', 'beforeSend'], ['33', 'beforeCommit']]);
  assert.equal(state.status, 'failed'); assert.equal(state.failure, 'PROTECTION_DENIED');
  assert.equal(state.cursor, 32); assert.equal(store.records.size, 32); assert.equal(calls, 2);
  const resumed = await runSemanticIndex(buildOptions(store, items, {
    embedBatch: async ({ texts }) => texts.map(() => [1]),
  }));
  assert.equal(resumed.status, 'completed'); assert.equal(resumed.cursor, 40);
});

test('live protection changes between storage read and network block the request', async () => {
  const store = memoryStore(), items = makeItems(2); let sent = false;
  const state = await runSemanticIndex(buildOptions(store, items, {
    checkBatch: async (_, phase) => phase !== 'beforeSend',
    embedBatch: async () => { sent = true; return [[1], [1]]; },
  }));
  assert.equal(sent, false); assert.equal(state.failure, 'PROTECTION_DENIED');
  assert.equal(state.cursor, 0); assert.equal(store.records.size, 0);
});

test('failure is sanitized and durable; a rejected or malformed batch is never marked successful', async () => {
  const store = memoryStore(), items = makeItems(33); let calls = 0;
  let state = await runSemanticIndex(buildOptions(store, items, { embedBatch: async ({ texts }) => {
    if (++calls === 2) throw new Error(`${apiKey} ${baseUrl}`);
    return texts.map(() => [1, 0]);
  } }));
  assert.equal(state.status, 'failed'); assert.equal(state.failure, 'EMBED_FAILED');
  assert.equal(state.cursor, 32); assert.equal(store.records.size, 32);
  state = await runSemanticIndex(buildOptions(store, items, { embedBatch: async () => [[0, 0]] }));
  assert.equal(state.failure, 'INVALID_VECTORS'); assert.equal(state.cursor, 32);
  state = await runSemanticIndex(buildOptions(store, items, { embedBatch: async () => [[1, 0, 0]] }));
  assert.equal(state.failure, 'INVALID_VECTORS'); assert.equal(state.cursor, 32);
  state = await runSemanticIndex(buildOptions(store, items, { embedBatch: async () => [[0, 1]] }));
  assert.equal(state.status, 'completed'); assert.equal(state.cursor, 33);
});

test('an embedding rejection keeps the matching failure code and not the key', async () => {
  const store = memoryStore();
  const denied = Object.assign(new Error('嵌入服务请求失败 (401)'), { code: 'unauthorized' });
  const state = await runSemanticIndex(buildOptions(store, makeItems(1), { embedBatch: async () => { throw denied; } }));
  assert.equal(state.failure, 'EMBED_UNAUTHORIZED');
  assert.equal(JSON.stringify(state).includes(apiKey), false);
  const missing = Object.assign(new Error('嵌入服务请求失败 (404)'), { code: 'not-found' });
  const again = await runSemanticIndex(buildOptions(store, makeItems(1), { embedBatch: async () => { throw missing; } }));
  assert.equal(again.failure, 'EMBED_NOT_FOUND');
});

test('provider/model namespaces are separate, with dimension consistency within each', async () => {
  const store = memoryStore(), items = makeItems(2);
  await runSemanticIndex(buildOptions(store, items, { embedBatch: async () => [[1, 0], [0, 1]] }));
  await runSemanticIndex(buildOptions(store, items, { model: 'embedding-v2', embedBatch: async () => [[1], [1]] }));
  assert.equal(store.records.size, 4);
  assert.equal((await getSemanticIndexState({ store, baseUrl, model })).dimension, 2);
  assert.equal((await getSemanticIndexState({ store, baseUrl, model: 'embedding-v2' })).dimension, 1);
  assert.deepEqual((await collect({ store, bookmarks: items, model: 'embedding-v2' }))[0].vector, [1]);
  assert.deepEqual(await collect({ store, bookmarks: items, model: 'nonexistent' }), []);
});

test('storage errors reject without marking success; durable state can be reloaded', async () => {
  const store = memoryStore(), items = makeItems(5);
  store.fail('commit', 1); // first state checkpoint succeeds; atomic batch commit fails
  await rejectsCode(runSemanticIndex(buildOptions(store, items)), 'STORAGE_ERROR');
  assert.equal((await getSemanticIndexState({ store, baseUrl, model })).state.cursor, 0);
  assert.equal(store.records.size, 0);
  assert.equal((await runSemanticIndex(buildOptions(store, items))).status, 'completed');
  store.fail('readRecords');
  await rejectsCode(collect({ store, bookmarks: items }), 'STORAGE_ERROR');
  store.fail('deleteNamespace');
  await rejectsCode(deleteSemanticIndex({ store, baseUrl, model, confirmed: true, withLock: makeLock() }), 'STORAGE_ERROR');
  assert.equal(store.records.size, 5);
});

test('stores no bookmark text, URLs, key, query or raw provider; injected errors are sanitized', async () => {
  const store = memoryStore(), items = makeItems(4);
  await runSemanticIndex(buildOptions(store, items));
  const persisted = JSON.stringify([Array.from(store.states.values()), Array.from(store.records.values()), Array.from(store.metas.values())]);
  for (const secret of [apiKey, baseUrl, items[0].url, items[0].title, items[0].summary, 'search-query-secret']) {
    assert.equal(persisted.includes(secret), false);
  }
  const record = Array.from(store.records.values())[0];
  assert.deepEqual(Object.keys(record).sort(), ['fingerprint', 'id', 'namespace', 'vector']);
  await rejectsCode(runSemanticIndex(buildOptions(store, [{ ...items[0], summary: apiKey }])), 'INVALID_BOOKMARKS');
  store.fail('readState');
  await rejectsCode(runSemanticIndex(buildOptions(store, items)), 'STORAGE_ERROR');
});

test('the lock serializes competing builds and is mandatory, including deletion', async () => {
  const store = memoryStore(), items = makeItems(3), withLock = makeLock();
  let started; const firstStarted = new Promise(resolve => { started = resolve; });
  let release; const gate = new Promise(resolve => { release = resolve; });
  let firstCalls = 0, secondCalls = 0;
  const first = runSemanticIndex(buildOptions(store, items, { withLock, embedBatch: async ({ texts }) => {
    firstCalls++; started(); await gate; return texts.map(() => [1]);
  } }));
  await firstStarted;
  const second = runSemanticIndex(buildOptions(store, items, { withLock, embedBatch: async ({ texts }) => {
    secondCalls++; return texts.map(() => [1]);
  } }));
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.indexed, 3); assert.equal(b.skipped, 3); assert.equal(firstCalls, 1); assert.equal(secondCalls, 0);
  await rejectsCode(runSemanticIndex(buildOptions(store, items, { withLock: null })), 'LOCK_REQUIRED');
  await rejectsCode(deleteSemanticIndex({ store, baseUrl, model, confirmed: true }), 'LOCK_REQUIRED');
  await rejectsCode(runSemanticIndex(buildOptions(store, items, { withLock: async () => undefined })), 'LOCK_REQUIRED');
});

test('browser lock wrapper requests a namespaced exclusive Web Lock', async () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let captured;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: {
    request: async (name, options, callback) => { captured = { name, options }; return callback(); },
  } } });
  try {
    const value = await withSemanticIndexLock('a'.repeat(64), async () => 42);
    assert.equal(value, 42);
    assert.deepEqual(captured, { name: `bookmark-companion:semantic:${'a'.repeat(64)}`, options: { mode: 'exclusive' } });
    await rejectsCode(withSemanticIndexLock('bad', async () => {}), 'LOCK_REQUIRED');
  } finally {
    if (prior) Object.defineProperty(globalThis, 'navigator', prior);
    else delete globalThis.navigator;
  }
});

test('a broken same-context lock cannot run simultaneous builds', async () => {
  const store = memoryStore(), items = makeItems(1), badLock = async (_, fn) => fn();
  let started; const waitForStart = new Promise(resolve => { started = resolve; });
  let release; const gate = new Promise(resolve => { release = resolve; });
  const first = runSemanticIndex(buildOptions(store, items, { withLock: badLock, embedBatch: async () => {
    started(); await gate; return [[1]];
  } }));
  await waitForStart;
  try { await rejectsCode(runSemanticIndex(buildOptions(store, items, { withLock: badLock })), 'INDEX_BUSY'); }
  finally { release(); await first; }
});

test('does not allow added properties in a persisted checkpoint or vector', async () => {
  const store = memoryStore(), items = makeItems(1);
  await runSemanticIndex(buildOptions(store, items));
  const state = Array.from(store.states.values())[0];
  state.apiKey = apiKey;
  await rejectsCode(runSemanticIndex(buildOptions(store, items)), 'STORAGE_CORRUPT');
  delete state.apiKey;
  const record = Array.from(store.records.values())[0];
  record.url = items[0].url;
  await rejectsCode(collect({ store, bookmarks: items }), 'STORAGE_CORRUPT');
});

test('listing fails closed on current protection and excludes edited or removed bookmarks', async () => {
  const store = memoryStore(), items = makeItems(4);
  await runSemanticIndex(buildOptions(store, items));
  const changed = clone(items.slice(0, 3)); changed[0].url += 'changed';
  assert.deepEqual((await collect({ store, bookmarks: changed })).map(item => item.id), ['2', '3']);
  await rejectsCode(collect({ store, bookmarks: items, checkBatch: async () => false }), 'PROTECTION_DENIED');
  let checks = 0;
  await rejectsCode(collect({ store, bookmarks: items, checkBatch: async () => ++checks === 1 }), 'PROTECTION_DENIED');
});

test('explicit deletion affects only selected model; no implicit cleanup on rebuild', async () => {
  const store = memoryStore(), items = makeItems(2), withLock = makeLock();
  await runSemanticIndex(buildOptions(store, items, { withLock }));
  await runSemanticIndex(buildOptions(store, items, { withLock, model: 'another' }));
  await runSemanticIndex(buildOptions(store, items.slice(0, 1), { withLock }));
  assert.equal(store.records.size, 4);
  await rejectsCode(deleteSemanticIndex({ store, baseUrl, model, withLock, confirmed: false }), 'INVALID_ARGUMENT');
  await deleteSemanticIndex({ store, baseUrl, model, withLock, confirmed: true });
  assert.equal(store.records.size, 2);
  assert.equal((await getSemanticIndexState({ store, baseUrl, model })).state, null);
  assert.equal((await collect({ store, bookmarks: items, model: 'another' })).length, 2);
});

test('validates input and splits oversized UTF-8 batches to match embedding request limits', async () => {
  const store = memoryStore(), items = makeItems(32), calls = [];
  for (const item of items) item.url = 'https://example.com/' + '中'.repeat(8000);
  const state = await runSemanticIndex(buildOptions(store, items, { embedBatch: async ({ texts }) => {
    calls.push(texts.length); return texts.map(() => [1]);
  } }));
  assert.equal(state.status, 'completed'); assert.ok(calls.length > 1);
  const duplicate = [items[0], items[0]];
  await rejectsCode(runSemanticIndex(buildOptions(store, duplicate)), 'INVALID_BOOKMARKS');
  await rejectsCode(runSemanticIndex(buildOptions(store, items, { batchSize: 33 })), 'INVALID_ARGUMENT');
  await rejectsCode(runSemanticIndex(buildOptions(store, items, { baseUrl: 'https://user:pass@example.com' })), 'INVALID_PROVIDER');
});

test('empty input completes without making a provider call', async () => {
  const store = memoryStore();
  const state = await runSemanticIndex(buildOptions(store, [], { embedBatch: async () => assert.fail('unexpected') }));
  assert.equal(state.status, 'completed'); assert.equal(state.total, 0);
  assert.deepEqual(await collect({ store, bookmarks: [] }), []);
});

// Real Chromium check. No external network or Chrome profile is used.
// The binary comes from SEMANTIC_TEST_CHROME / CHROME_PATH, or from a local
// Chrome install detected above; without one the test records a skip reason.
// The loopback-only temporary server hosts exactly the three source modules.
test('Chromium IndexedDB commits and reopens real data in an isolated profile',
  { skip: !chromeBinary && 'no local Chromium binary found (set SEMANTIC_TEST_CHROME or install Google Chrome)', timeout: 45000 }, async () => {
    const html = `<!doctype html><html><body><pre id="result">PENDING</pre><img src="/hold"><script type="module">
      import {createIndexedDBSemanticStore,runSemanticIndex,listSemanticIndex,deleteSemanticIndex,withSemanticIndexLock}
        from '/src/semantic-index.js';
      const result = document.querySelector('#result');
      try {
        const name = 'real-idb-' + crypto.randomUUID();
        const opts = {baseUrl:'https://api.example.com/v1',model:'test',apiKey:'secret',confirmed:true,
          withLock: withSemanticIndexLock, checkBatch: async () => true,
          bookmarks: Array.from({length:65},(_,i)=>({id:String(i),title:'book '+i,url:'https://example.com/'+i,summary:''})),
          embedBatch: async ({texts})=>texts.map(()=>[1,2])};
        let store = await createIndexedDBSemanticStore({name});
        let state = await runSemanticIndex({...opts,store});
        if(state.status !== 'completed' || state.cursor !== 65) throw Error('build');
        try {
          await store.commit(state.namespace, {state,dimension:2,records:[
            {namespace:state.namespace,id:'rollback',fingerprint:'0'.repeat(64),vector:[1,2]},
            {namespace:state.namespace},
          ]});
          throw Error('transaction-should-fail');
        } catch (error) { if(error.message !== 'STORAGE_ERROR') throw error; }
        if((await store.readRecords(state.namespace,['rollback']))[0] !== undefined) throw Error('rollback');
        store.close(); store = await createIndexedDBSemanticStore({name});
        let count = 0;
        for await(const page of listSemanticIndex({...opts,store})) count += page.length;
        if(count !== 65) throw Error('reopen');
        state = await runSemanticIndex({...opts,store});
        if(state.skipped !== 65 || state.indexed !== 0) throw Error('incremental');
        await deleteSemanticIndex({...opts,store});
        count = 0;
        for await(const page of listSemanticIndex({...opts,store})) count += page.length;
        if(count !== 0) throw Error('delete');
        store.close();
        result.textContent = 'PASS';
        await fetch('/done?status=PASS');
      } catch(error) {
        result.textContent = 'FAIL:' + error.message;
        await fetch('/done?status=' + encodeURIComponent('FAIL:' + error.message));
      }
    </script></body></html>`;
    const modules = new Map(await Promise.all(['semantic-index.js', 'semantic.js', 'ai.js'].map(async file =>
      [`/src/${file}`, await readFile(new URL(`../src/${file}`, import.meta.url))])));
    let hold, status;
    const server = createServer((req, res) => {
      if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); return; }
      if (req.url === '/hold') { hold = res; return; }
      if (req.url.startsWith('/done?')) {
        status = new URL(req.url, 'http://127.0.0.1').searchParams.get('status');
        res.writeHead(204); res.end();
        if (hold) { hold.writeHead(204); hold.end(); }
        return;
      }
      const source = modules.get(req.url);
      if (source) { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }); res.end(source); return; }
      res.writeHead(404); res.end();
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const profile = await mkdtemp(join(tmpdir(), 'semantic-index-chrome-'));
    try {
      const { stdout } = await promisify(execFile)(chromeBinary,
        ['--headless=new', '--disable-gpu', '--disable-background-networking', '--no-first-run',
          '--no-default-browser-check', '--disable-sync', '--disable-component-update',
          '--disable-features=OptimizationHints,MediaRouter',
          '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
          `--user-data-dir=${profile}`, '--virtual-time-budget=15000',
          '--dump-dom', `http://127.0.0.1:${server.address().port}/`], { timeout: 35000, maxBuffer: 1024 * 1024 });
      assert.equal(status, 'PASS');
      assert.match(stdout, /<pre id="result">PASS<\/pre>/);
    } finally {
      await new Promise(resolve => server.close(resolve));
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });

test('native IndexedDB adapter, when available, persists and deletes namespaces atomically',
  { skip: !globalThis.indexedDB && !loadFakeIndexedDB() && 'IndexedDB is not available: run on Node with indexedDB or install the fake-indexeddb devDependency' }, async () => {
    const fakeIndexedDB = globalThis.indexedDB ? null : loadFakeIndexedDB();
    const factory = fakeIndexedDB || globalThis.indexedDB;
    const name = `semantic-index-test-${crypto.randomUUID()}`;
    const store = await createIndexedDBSemanticStore(fakeIndexedDB ? { indexedDB: fakeIndexedDB, name } : { name });
    try {
      const items = makeItems(35), withLock = makeLock();
      const state = await runSemanticIndex(buildOptions(store, items, { withLock }));
      assert.equal(state.status, 'completed');
      assert.equal((await collect({ store, bookmarks: items })).length, 35);
      await deleteSemanticIndex({ store, baseUrl, model, confirmed: true, withLock });
      assert.equal((await collect({ store, bookmarks: items })).length, 0);
    } finally {
      store.close();
      await new Promise((resolve, reject) => { const req = factory.deleteDatabase(name); req.onsuccess = resolve; req.onerror = reject; });
    }
  });

test('namespaces are isolated: two models share one store without leaking records', async () => {
  const store = memoryStore();
  const itemsA = makeItems(5), itemsB = makeItems(3);
  const stateA = await runSemanticIndex(buildOptions(store, itemsA, { model: 'embedding-v1' }));
  const stateB = await runSemanticIndex(buildOptions(store, itemsB, { model: 'embedding-v2' }));
  assert.notEqual(stateA.namespace, stateB.namespace);
  assert.equal((await collect({ store, bookmarks: itemsA, model: 'embedding-v1' })).length, 5);
  assert.equal((await collect({ store, bookmarks: itemsB, model: 'embedding-v2' })).length, 3);
  await deleteSemanticIndex({ store, baseUrl, model: 'embedding-v1', confirmed: true, withLock: makeLock() });
  assert.equal((await collect({ store, bookmarks: itemsA, model: 'embedding-v1' })).length, 0);
  assert.equal((await collect({ store, bookmarks: itemsB, model: 'embedding-v2' })).length, 3);
  assert.equal((await getSemanticIndexState({ store, baseUrl, model: 'embedding-v2' })).state.cursor, 3);
  assert.equal((await getSemanticIndexState({ store, baseUrl, model: 'embedding-v1' })).state, null);
});

test('IndexedDB commit rejects a batch with an invalid record and keeps prior data',
  { skip: !globalThis.indexedDB && !loadFakeIndexedDB() && 'IndexedDB is not available: run on Node with indexedDB or install the fake-indexeddb devDependency' }, async () => {
    const fakeIndexedDB = globalThis.indexedDB ? null : loadFakeIndexedDB();
    const factory = fakeIndexedDB || globalThis.indexedDB;
    const name = `semantic-index-atomic-${crypto.randomUUID()}`;
    const store = await createIndexedDBSemanticStore(fakeIndexedDB ? { indexedDB: fakeIndexedDB, name } : { name });
    try {
      const items = makeItems(5), withLock = makeLock();
      const state = await runSemanticIndex(buildOptions(store, items, { withLock }));
      assert.equal(state.status, 'completed');
      await rejectsCode(store.commit(state.namespace, { state, dimension: 2, records: [
        { namespace: state.namespace, id: 'rollback', fingerprint: '0'.repeat(64), vector: [1, 2] },
        { namespace: state.namespace },
      ] }), 'STORAGE_ERROR');
      assert.equal((await store.readRecords(state.namespace, ['rollback']))[0], undefined);
      assert.equal((await collect({ store, bookmarks: items })).length, 5);
      assert.equal((await getSemanticIndexState({ store, baseUrl, model })).state.cursor, 5);
    } finally {
      store.close();
      await new Promise((resolve, reject) => { const req = factory.deleteDatabase(name); req.onsuccess = resolve; req.onerror = reject; });
    }
  });

// Real Chromium namespace isolation: two models share one database, delete
// removes only its own namespace, and the other namespace survives a reopen.
test('Chromium IndexedDB namespaces are isolated and delete independently',
  { skip: !chromeBinary && 'no local Chromium binary found (set SEMANTIC_TEST_CHROME or install Google Chrome)', timeout: 45000 }, async () => {
    const html = `<!doctype html><html><body><pre id="result">PENDING</pre><img src="/hold"><script type="module">
      import {createIndexedDBSemanticStore,runSemanticIndex,listSemanticIndex,deleteSemanticIndex,withSemanticIndexLock}
        from '/src/semantic-index.js';
      const result = document.querySelector('#result');
      async function count(store, opts) {
        let n = 0;
        for await (const page of listSemanticIndex({...opts,store})) n += page.length;
        return n;
      }
      try {
        const name = 'real-idb-ns-' + crypto.randomUUID();
        const base = {baseUrl:'https://api.example.com/v1',apiKey:'secret',confirmed:true,
          withLock: withSemanticIndexLock, checkBatch: async () => true,
          embedBatch: async ({texts})=>texts.map(()=>[1,2])};
        const optsA = {...base, model:'model-a',
          bookmarks: Array.from({length:5},(_,i)=>({id:'a'+i,title:'a '+i,url:'https://example.com/a'+i,summary:''}))};
        const optsB = {...base, model:'model-b',
          bookmarks: Array.from({length:3},(_,i)=>({id:'b'+i,title:'b '+i,url:'https://example.com/b'+i,summary:''}))};
        let store = await createIndexedDBSemanticStore({name});
        const stateA = await runSemanticIndex({...optsA,store});
        const stateB = await runSemanticIndex({...optsB,store});
        if(stateA.namespace === stateB.namespace) throw Error('namespace-collision');
        if(await count(store, optsA) !== 5) throw Error('list-a');
        if(await count(store, optsB) !== 3) throw Error('list-b');
        await deleteSemanticIndex({...optsA,store});
        if(await count(store, optsA) !== 0) throw Error('delete-a');
        if(await count(store, optsB) !== 3) throw Error('delete-leak');
        store.close(); store = await createIndexedDBSemanticStore({name});
        if(await count(store, optsB) !== 3) throw Error('reopen-b');
        store.close();
        result.textContent = 'PASS';
        await fetch('/done?status=PASS');
      } catch(error) {
        result.textContent = 'FAIL:' + error.message;
        await fetch('/done?status=' + encodeURIComponent('FAIL:' + error.message));
      }
    </script></body></html>`;
    const modules = new Map(await Promise.all(['semantic-index.js', 'semantic.js', 'ai.js'].map(async file =>
      [`/src/${file}`, await readFile(new URL(`../src/${file}`, import.meta.url))])));
    let hold, status;
    const server = createServer((req, res) => {
      if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); return; }
      if (req.url === '/hold') { hold = res; return; }
      if (req.url.startsWith('/done?')) {
        status = new URL(req.url, 'http://127.0.0.1').searchParams.get('status');
        res.writeHead(204); res.end();
        if (hold) { hold.writeHead(204); hold.end(); }
        return;
      }
      const source = modules.get(req.url);
      if (source) { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }); res.end(source); return; }
      res.writeHead(404); res.end();
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const profile = await mkdtemp(join(tmpdir(), 'semantic-index-ns-chrome-'));
    try {
      const { stdout } = await promisify(execFile)(chromeBinary,
        ['--headless=new', '--disable-gpu', '--disable-background-networking', '--no-first-run',
          '--no-default-browser-check', '--disable-sync', '--disable-component-update',
          '--disable-features=OptimizationHints,MediaRouter',
          '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
          `--user-data-dir=${profile}`, '--virtual-time-budget=15000',
          '--dump-dom', `http://127.0.0.1:${server.address().port}/`], { timeout: 35000, maxBuffer: 1024 * 1024 });
      assert.equal(status, 'PASS');
      assert.match(stdout, /<pre id="result">PASS<\/pre>/);
    } finally {
      await new Promise(resolve => server.close(resolve));
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });
