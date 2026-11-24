// Explicit, local index orchestration. This module never reads Chrome bookmarks,
// requests host permission, sends a request by itself, or persists credentials.
// The caller must obtain consent for the exact bookmark texts, provide embedBatch
// (e.g. embedTexts), check live data/protection rules, and hold a cross-context
// exclusive lock for the entire operation. See runSemanticIndex below.
import { validateProvider } from './ai.js';
import { SEMANTIC_LIMITS } from './semantic.js';

const activeNamespaces = new Set();
const encoder = new TextEncoder();
const VERSION = 1;
const HASH = /^[0-9a-f]{64}$/;
const STATUS = new Set(['running', 'paused', 'failed', 'completed']);
const FAILURES = new Set(['PROTECTION_DENIED', 'EMBED_FAILED', 'INVALID_VECTORS']);

function error(code) { const e = new Error(code); e.code = code; return e; }
function string(value, max, empty = false) {
  return typeof value === 'string' && value.length <= max && (empty || value.trim().length > 0);
}
function hash(value) {
  return crypto.subtle.digest('SHA-256', encoder.encode(value)).then(bytes =>
    Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join(''));
}
function provider(options) {
  try { return validateProvider(options); } catch { throw error('INVALID_PROVIDER'); }
}
async function namespaceFor(config) { return hash(JSON.stringify(['semantic-index', VERSION, config.baseUrl, config.model])); }
function bookmarksOf(items, apiKey = '') {
  if (!Array.isArray(items) || items.length > SEMANTIC_LIMITS.records) throw error('INVALID_BOOKMARKS');
  const ids = new Set();
  return items.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        !string(item.id, 256) || !string(item.title, 2048, true) ||
        !string(item.url, 8192) || !string(item.summary ?? '', 8192, true) || ids.has(item.id)) {
      throw error('INVALID_BOOKMARKS');
    }
    const result = { id: item.id, title: item.title, url: item.url, summary: item.summary ?? '' };
    if (apiKey && Object.values(result).some(v => v.includes(apiKey))) throw error('INVALID_BOOKMARKS');
    ids.add(result.id);
    return result;
  });
}
function textOf(item) { return `${item.title}\n${item.url}\n${item.summary}`.slice(0, SEMANTIC_LIMITS.textLength); }
async function fingerprint(item) { return hash(JSON.stringify([item.title, item.url, item.summary])); }
// Hash bounded chunks rather than storing a persisted copy of the source data.
// Order and all three full fields are bound, including characters after truncation.
async function definitionOf(items) {
  const chunks = [];
  for (let i = 0; i < items.length; i += SEMANTIC_LIMITS.batchSize) {
    const part = items.slice(i, i + SEMANTIC_LIMITS.batchSize);
    const hashes = await Promise.all(part.map(fingerprint));
    chunks.push(await hash(JSON.stringify(part.map((b, j) => [b.id, hashes[j]]))));
  }
  return hash(JSON.stringify([VERSION, items.length, chunks]));
}
function vectorValid(vector, dimension) {
  if (!Array.isArray(vector) || !vector.length || vector.length > SEMANTIC_LIMITS.dimensions ||
      (dimension != null && vector.length !== dimension)) return false;
  let nonzero = false;
  for (const v of vector) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return false;
    if (v !== 0) nonzero = true;
  }
  return nonzero;
}
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function stateValid(state, namespace) {
  return exactKeys(state, ['version', 'namespace', 'definition', 'total', 'cursor', 'indexed', 'skipped', 'status', 'failure']) &&
    state.version === VERSION && state.namespace === namespace && HASH.test(state.definition) &&
    Number.isSafeInteger(state.total) && state.total >= 0 && state.total <= SEMANTIC_LIMITS.records &&
    Number.isSafeInteger(state.cursor) && state.cursor >= 0 && state.cursor <= state.total &&
    Number.isSafeInteger(state.indexed) && state.indexed >= 0 &&
    Number.isSafeInteger(state.skipped) && state.skipped >= 0 && state.indexed + state.skipped === state.cursor &&
    STATUS.has(state.status) && (state.status === 'failed' ? FAILURES.has(state.failure) : state.failure === null) &&
    (state.status !== 'completed' || state.cursor === state.total);
}
function metaValid(meta, namespace) {
  return exactKeys(meta, ['namespace', 'dimension']) && meta.namespace === namespace && Number.isInteger(meta.dimension) &&
    meta.dimension >= 1 && meta.dimension <= SEMANTIC_LIMITS.dimensions;
}
function validRecord(record, namespace, id, dimension) {
  return exactKeys(record, ['namespace', 'id', 'fingerprint', 'vector']) && record.namespace === namespace && record.id === id && HASH.test(record.fingerprint) &&
    vectorValid(record.vector, dimension);
}
function copy(value) { return structuredClone(value); }
function validStore(store) {
  return store && ['readState', 'readMeta', 'readRecords', 'commit', 'deleteNamespace']
    .every(name => typeof store[name] === 'function');
}
async function storage(fn) { try { return await fn(); } catch { throw error('STORAGE_ERROR'); } }
async function lock(namespace, withLock, fn) {
  if (typeof withLock !== 'function') throw error('LOCK_REQUIRED');
  let entered = false, finished = false, callbackResult;
  try {
    const result = await withLock(namespace, async () => {
      if (entered || activeNamespaces.has(namespace)) throw error('INDEX_BUSY');
      entered = true;
      activeNamespaces.add(namespace);
      try { callbackResult = await fn(); return callbackResult; }
      finally { finished = true; activeNamespaces.delete(namespace); }
    });
    if (!entered || !finished || result !== callbackResult) throw error('LOCK_REQUIRED');
    return result;
  } catch (e) {
    if (e?.code && ['INDEX_BUSY', 'LOCK_REQUIRED', 'STORAGE_ERROR', 'STORAGE_CORRUPT', 'DATA_CHANGED',
      'INVALID_ARGUMENT'].includes(e.code)) throw e;
    throw error('LOCK_FAILED');
  }
}
async function allowed(checkBatch, batch, phase) {
  try { return await checkBatch(copy(batch), phase) === true; } catch { return false; }
}
function validSignal(signal) {
  return signal == null || (typeof signal.aborted === 'boolean' &&
    typeof signal.addEventListener === 'function' && typeof signal.removeEventListener === 'function');
}
function notify(onProgress, state) {
  try { if (onProgress) Promise.resolve(onProgress(copy(state))).catch(() => {}); } catch { /* observer only */ }
}

/** Default browser cross-context lock. No timeout: use the UI abort signal for
 * the build, and supply a different lock if queued-lock cancellation is needed. */
export async function withSemanticIndexLock(namespace, callback) {
  if (!string(namespace, 64) || !HASH.test(namespace) || typeof callback !== 'function' ||
      !globalThis.navigator?.locks || typeof globalThis.navigator.locks.request !== 'function') throw error('LOCK_REQUIRED');
  return globalThis.navigator.locks.request('bookmark-companion:semantic:all', { mode: 'exclusive' }, () =>
    globalThis.navigator.locks.request(`bookmark-companion:semantic:${namespace}`, { mode: 'exclusive' }, callback));
}

/**
 * The caller MUST acquire a real exclusive cross-context lock in
 * withLock(namespace, asyncCallback), await and return the callback's result.
 * You may pass the exported withSemanticIndexLock (Web Locks API), or provide
 * another equivalent lock; a per-window boolean alone is not sufficient.
 * Every invocation, including resume/retry, requires confirmed: true and an
 * explicitly supplied apiKey (an empty string is valid for a local provider).
 * Pass the CURRENT consented bookmarks [{id,title,url,summary?}], not a saved
 * snapshot. checkBatch(bookmarks, phase) must compare live title/URL/summary
 * and current effective protection rules, returning exactly true only if all
 * are still eligible. It is called before every batch, immediately before
 * sending changed items, and again before commit. Hold any app-level mutation
 * lock as well. External edits can still race; the
 * listing API independently revalidates before exposing any vector.
 *
 * embedBatch({baseUrl,model,apiKey,texts,signal}) must resolve in input order.
 * It is the ONLY injected callback receiving credentials or bookmark text for
 * embedding. E.g. pass embedTexts from semantic.js; no default network client.
 * Cancellation before commit discards that batch. An already-started atomic
 * commit may finish, then the job pauses. The embedder must honor cancellation
 * or settle for the paused result to be returned. An error stops at the last
 * durable cursor and stores a generic failure code.
 * A changed snapshot after pause/failure/interruption requires restart: true;
 * restarting never deletes old vectors. A finished job may incrementally scan
 * a new snapshot, retaining unchanged records and re-embedding changed ones.
 * Errors from callbacks are intentionally not retained or surfaced verbatim.
 *
 * Storage adapter contract: readState(namespace), readMeta(namespace),
 * readRecords(namespace, ids) => positional array (undefined for misses),
 * commit(namespace,{state,dimension,records}) atomically updates the supplied
 * state, optional dimension and records, and deleteNamespace(namespace).
 * The adapter must not log arguments and must reject on any write failure.
 */
export async function runSemanticIndex(options = {}) {
  const { store, bookmarks, baseUrl, model, apiKey, confirmed, checkBatch, embedBatch,
    withLock, signal, onProgress, restart = false, batchSize = SEMANTIC_LIMITS.batchSize } = options;
  if (!validStore(store) || confirmed !== true || !Object.hasOwn(options, 'apiKey') || typeof apiKey !== 'string' ||
      typeof checkBatch !== 'function' || typeof embedBatch !== 'function' || !validSignal(signal) ||
      (onProgress != null && typeof onProgress !== 'function') || typeof restart !== 'boolean' ||
      !Number.isInteger(batchSize) || batchSize < 1 || batchSize > SEMANTIC_LIMITS.batchSize) throw error('INVALID_ARGUMENT');
  const config = provider({ baseUrl, model, apiKey });
  const items = bookmarksOf(bookmarks, apiKey);
  const namespace = await namespaceFor(config);
  const definition = await definitionOf(items);
  return lock(namespace, withLock, async () => {
    let state = await storage(() => store.readState(namespace));
    let meta = await storage(() => store.readMeta(namespace));
    if ((state != null && !stateValid(state, namespace)) || (meta != null && !metaValid(meta, namespace))) {
      throw error('STORAGE_CORRUPT');
    }
    if (state && state.status !== 'completed' && state.definition !== definition && !restart) throw error('DATA_CHANGED');
    if (!state || restart || state.status === 'completed') {
      state = { version: VERSION, namespace, definition, total: items.length, cursor: 0,
        indexed: 0, skipped: 0, status: 'running', failure: null };
    } else {
      if (state.total !== items.length || state.definition !== definition) throw error('DATA_CHANGED');
      state = { ...state, status: 'running', failure: null };
    }
    let dimension = meta?.dimension ?? null;
    async function save(status, failure = null, records = [], newDimension = dimension) {
      const next = { ...state, status, failure };
      await storage(() => store.commit(namespace, { state: copy(next), dimension: newDimension, records: copy(records) }));
      state = next;
      dimension = newDimension;
      notify(onProgress, state);
    }
    await save('running');
    while (state.cursor < items.length) {
      if (signal?.aborted) { await save('paused'); return copy(state); }
      // Limit the actual serialized embedding request, including non-ASCII and JSON escaping.
      const batch = [];
      for (let i = state.cursor; i < Math.min(items.length, state.cursor + batchSize); i++) {
        const candidate = [...batch, items[i]];
        const bytes = encoder.encode(JSON.stringify({ model: config.model, input: candidate.map(textOf) })).byteLength;
        if (bytes > SEMANTIC_LIMITS.requestBytes && batch.length) break;
        if (bytes > SEMANTIC_LIMITS.requestBytes) { await save('failed', 'EMBED_FAILED'); return copy(state); }
        batch.push(items[i]);
      }
      if (!await allowed(checkBatch, batch, 'before')) { await save('failed', 'PROTECTION_DENIED'); return copy(state); }
      if (signal?.aborted) { await save('paused'); return copy(state); }
      const hashes = await Promise.all(batch.map(fingerprint));
      const previous = await storage(() => store.readRecords(namespace, batch.map(b => b.id)));
      if (!Array.isArray(previous) || previous.length !== batch.length) throw error('STORAGE_CORRUPT');
      const missing = [];
      for (let i = 0; i < batch.length; i++) {
        const old = previous[i];
        if (old != null && (!dimension || !validRecord(old, namespace, batch[i].id, dimension))) throw error('STORAGE_CORRUPT');
        if (!old || old.fingerprint !== hashes[i]) missing.push(i);
      }
      let vectors = [];
      if (missing.length) {
        if (!await allowed(checkBatch, batch, 'beforeSend')) { await save('failed', 'PROTECTION_DENIED'); return copy(state); }
        if (signal?.aborted) { await save('paused'); return copy(state); }
        try { vectors = await embedBatch({ ...config, apiKey, texts: missing.map(i => textOf(batch[i])), signal }); }
        catch {
          if (signal?.aborted) { await save('paused'); return copy(state); }
          await save('failed', 'EMBED_FAILED'); return copy(state);
        }
        if (signal?.aborted) { await save('paused'); return copy(state); }
        if (!Array.isArray(vectors) || vectors.length !== missing.length) {
          await save('failed', 'INVALID_VECTORS'); return copy(state);
        }
        let expected = dimension;
        for (const vector of vectors) {
          if (!vectorValid(vector, expected)) { await save('failed', 'INVALID_VECTORS'); return copy(state); }
          expected ??= vector.length;
        }
      }
      if (!await allowed(checkBatch, batch, 'beforeCommit')) { await save('failed', 'PROTECTION_DENIED'); return copy(state); }
      if (signal?.aborted) { await save('paused'); return copy(state); }
      const records = missing.map((j, i) => ({ namespace, id: batch[j].id, fingerprint: hashes[j], vector: vectors[i].slice() }));
      const next = { ...state, cursor: state.cursor + batch.length, indexed: state.indexed + missing.length,
        skipped: state.skipped + batch.length - missing.length };
      // Assign only for the atomic commit; on error no success is returned and
      // callers must reload, since storage failure can make the outcome uncertain.
      state = next;
      await save('running', null, records, dimension ?? vectors[0]?.length ?? null);
    }
    if (signal?.aborted) { await save('paused'); return copy(state); }
    await save('completed');
    return copy(state);
  });
}

/** Read non-sensitive progress; no resume or network activity occurs. */
export async function getSemanticIndexState({ store, baseUrl, model } = {}) {
  if (!validStore(store)) throw error('INVALID_ARGUMENT');
  const namespace = await namespaceFor(provider({ baseUrl, model }));
  const state = await storage(() => store.readState(namespace));
  const meta = await storage(() => store.readMeta(namespace));
  if ((state != null && !stateValid(state, namespace)) || (meta != null && !metaValid(meta, namespace))) throw error('STORAGE_CORRUPT');
  return { state: state == null ? null : copy(state), dimension: meta?.dimension ?? null };
}

/**
 * Yield pages of [{id,vector}] from the CURRENT supplied bookmarks. Deleted,
 * edited or unindexed bookmarks are not returned. checkBatch must re-read live
 * bookmarks and rules; returning false fails closed (rather than leaking a
 * protected batch). Filter disallowed items before calling, and revalidate once
 * more immediately before displaying a result. Data can change externally at
 * any time. No query text or URL is stored or returned by this function.
 */
export async function* listSemanticIndex({ store, baseUrl, model, bookmarks, checkBatch, pageSize = 32 } = {}) {
  if (!validStore(store) || typeof checkBatch !== 'function' || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 256) {
    throw error('INVALID_ARGUMENT');
  }
  const config = provider({ baseUrl, model });
  const items = bookmarksOf(bookmarks);
  const namespace = await namespaceFor(config);
  const meta = await storage(() => store.readMeta(namespace));
  if (meta == null) return;
  if (!metaValid(meta, namespace)) throw error('STORAGE_CORRUPT');
  for (let offset = 0; offset < items.length; offset += pageSize) {
    const batch = items.slice(offset, offset + pageSize);
    if (!await allowed(checkBatch, batch, 'listing')) throw error('PROTECTION_DENIED');
    const hashes = await Promise.all(batch.map(fingerprint));
    const records = await storage(() => store.readRecords(namespace, batch.map(b => b.id)));
    if (!Array.isArray(records) || records.length !== batch.length) throw error('STORAGE_CORRUPT');
    const page = [];
    for (let i = 0; i < batch.length; i++) {
      const record = records[i];
      if (record == null) continue;
      if (!validRecord(record, namespace, batch[i].id, meta.dimension)) throw error('STORAGE_CORRUPT');
      if (record.fingerprint === hashes[i]) page.push({ id: record.id, vector: record.vector.slice() });
    }
    if (!await allowed(checkBatch, batch, 'listing')) throw error('PROTECTION_DENIED');
    if (page.length) yield page;
  }
}

/** Explicitly delete only the selected provider/model namespace. */
export async function deleteSemanticIndex({ store, baseUrl, model, confirmed, withLock } = {}) {
  if (!validStore(store) || confirmed !== true) throw error('INVALID_ARGUMENT');
  const namespace = await namespaceFor(provider({ baseUrl, model }));
  return lock(namespace, withLock, () => storage(() => store.deleteNamespace(namespace)));
}

/**
 * IndexedDB adapter: one record per bookmark, compound [namespace,id] key,
 * state and dimension in separate stores. A single readwrite transaction saves
 * every batch, progress and metadata atomically. No chrome.storage.local quota
 * is consumed; browser IndexedDB quota can still fail, which is surfaced.
 * No database is opened until this explicitly called factory is invoked.
 */
export async function createIndexedDBSemanticStore({ indexedDB = globalThis.indexedDB, name = 'bookmark-companion-semantic-index' } = {}) {
  if (!indexedDB || typeof indexedDB.open !== 'function' || !string(name, 256)) throw error('INVALID_ARGUMENT');
  const db = await new Promise((resolve, reject) => {
    let request;
    try { request = indexedDB.open(name, 1); } catch { reject(error('STORAGE_ERROR')); return; }
    let settled = false;
    request.onupgradeneeded = () => {
      const database = request.result;
      try {
        if (!database.objectStoreNames.contains('records')) {
          const records = database.createObjectStore('records', { keyPath: ['namespace', 'id'] });
          records.createIndex('namespace', 'namespace', { unique: false });
        }
        if (!database.objectStoreNames.contains('states')) database.createObjectStore('states', { keyPath: 'namespace' });
        if (!database.objectStoreNames.contains('meta')) database.createObjectStore('meta', { keyPath: 'namespace' });
      } catch { try { request.transaction.abort(); } catch { /* already aborted */ } }
    };
    request.onerror = () => { if (!settled) { settled = true; reject(error('STORAGE_ERROR')); } };
    request.onblocked = () => { if (!settled) { settled = true; reject(error('STORAGE_ERROR')); } };
    request.onsuccess = () => {
      if (settled) { request.result.close(); return; }
      settled = true;
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
  function transaction(names, mode, action) {
    return new Promise((resolve, reject) => {
      let tx, result;
      try {
        tx = db.transaction(names, mode);
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(error('STORAGE_ERROR'));
        tx.onerror = () => {}; // onabort is the final transaction outcome
        action(tx, value => { result = value; });
      } catch {
        try { tx?.abort(); } catch { /* already finished */ }
        reject(error('STORAGE_ERROR'));
      }
    });
  }
  function readOne(storeName, key) {
    return transaction([storeName], 'readonly', (tx, done) => {
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => done(req.result);
    });
  }
  return {
    readState: namespace => readOne('states', namespace),
    readMeta: namespace => readOne('meta', namespace),
    readRecords: (namespace, ids) => transaction(['records'], 'readonly', (tx, done) => {
      const results = new Array(ids.length);
      done(results);
      ids.forEach((id, i) => {
        const req = tx.objectStore('records').get([namespace, id]);
        req.onsuccess = () => { results[i] = req.result; };
      });
    }),
    commit: (namespace, { state, dimension, records }) => transaction(['records', 'states', 'meta'], 'readwrite', tx => {
      const objectStore = tx.objectStore('records');
      for (const record of records) objectStore.put(record);
      tx.objectStore('states').put(state);
      if (dimension != null) tx.objectStore('meta').put({ namespace, dimension });
    }),
    deleteNamespace: namespace => transaction(['records', 'states', 'meta'], 'readwrite', tx => {
      const cursor = tx.objectStore('records').index('namespace').openCursor(namespace);
      cursor.onsuccess = () => { const entry = cursor.result; if (entry) { entry.delete(); entry.continue(); } };
      tx.objectStore('states').delete(namespace);
      tx.objectStore('meta').delete(namespace);
    }),
    clearAll: () => transaction(['records', 'states', 'meta'], 'readwrite', tx => {
      tx.objectStore('records').clear();
      tx.objectStore('states').clear();
      tx.objectStore('meta').clear();
    }),
    close: () => db.close(),
  };
}
