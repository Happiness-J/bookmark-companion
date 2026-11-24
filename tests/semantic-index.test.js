// Run directly with Node's built-in test runner; no browser or network required.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runSemanticIndex, listSemanticIndex, getSemanticIndexState, deleteSemanticIndex,
  createIndexedDBSemanticStore, withSemanticIndexLock } from '../src/semantic-index.js';

const baseUrl = 'https://api.example.com/v1';
const model = 'embedding-v1';
const apiKey = 'sensitive-test-key';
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

// Optional real Chromium check. No external network or Chrome profile is used.
// Run: set SEMANTIC_TEST_CHROME=C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe
//      node --test tests/semantic-index.test.js
// The loopback-only temporary server hosts exactly the three source modules.
test('Chromium IndexedDB commits and reopens real data in an isolated profile',
  { skip: !process.env.SEMANTIC_TEST_CHROME && 'set SEMANTIC_TEST_CHROME to a local Chromium binary', timeout: 45000 }, async () => {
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
      const { stdout } = await promisify(execFile)(process.env.SEMANTIC_TEST_CHROME,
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
  { skip: !globalThis.indexedDB && 'IndexedDB is not available in this Node runtime' }, async () => {
    const name = `semantic-index-test-${crypto.randomUUID()}`;
    const store = await createIndexedDBSemanticStore({ name });
    try {
      const items = makeItems(35), withLock = makeLock();
      const state = await runSemanticIndex(buildOptions(store, items, { withLock }));
      assert.equal(state.status, 'completed');
      assert.equal((await collect({ store, bookmarks: items })).length, 35);
      await deleteSemanticIndex({ store, baseUrl, model, confirmed: true, withLock });
      assert.equal((await collect({ store, bookmarks: items })).length, 0);
    } finally {
      store.close();
      await new Promise((resolve, reject) => { const req = indexedDB.deleteDatabase(name); req.onsuccess = resolve; req.onerror = reject; });
    }
  });
