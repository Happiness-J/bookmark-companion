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
const FAILURES = new Set(['PROTECTION_DENIED', 'EMBED_FAILED', 'INVALID_VECTORS', 'EMBED_TIMEOUT', 'EMBED_UNAUTHORIZED', 'EMBED_FORBIDDEN', 'EMBED_RATE_LIMIT', 'EMBED_NOT_FOUND', 'EMBED_HTTP', 'EMBED_NETWORK']);

function error(code) { const e = new Error(code); e.code = code; return e; }

const EMBED_FAILURE_COPY = {
  EMBED_FAILED: ['索引请求失败，这一批没有写入。书签没有移动，也没有删除。可以再点「建立或继续索引」。', 'The index request failed, so this batch was not saved. No bookmark was moved or deleted. Choose “Build or resume index” to try again.'],
  EMBED_TIMEOUT: ['等太久，没有回应。这一批没有写入。可以再点「建立或继续索引」。', 'It took too long to answer, so this batch was not saved. Choose “Build or resume index” to try again.'],
  EMBED_UNAUTHORIZED: ['服务拒绝了密钥。这一批没有写入。核对密钥后，再点「建立或继续索引」。', 'The service rejected the key, so this batch was not saved. Check the key, then choose “Build or resume index”.'],
  EMBED_FORBIDDEN: ['服务拒绝了这次访问。这一批没有写入。核对这个密钥有没有这项权限，再点「建立或继续索引」。', 'The service refused this request, so this batch was not saved. Check that this key is allowed to do this, then choose “Build or resume index”.'],
  EMBED_RATE_LIMIT: ['请求太密，服务暂时不收。这一批没有写入。等一会儿再点「建立或继续索引」。', 'Too many requests, so this batch was not saved. Wait, then choose “Build or resume index”.'],
  EMBED_NOT_FOUND: ['服务说这个模型不存在。这一批没有写入。核对模型名后，再点「建立或继续索引」。', 'The service says that model does not exist, so this batch was not saved. Check the model name, then choose “Build or resume index”.'],
  EMBED_HTTP: ['服务返回了错误。这一批没有写入。核对地址、模型和密钥后，再点「建立或继续索引」。', 'The service returned an error, so this batch was not saved. Check the address, model and key, then choose “Build or resume index”.'],
  EMBED_NETWORK: ['连不上这个服务。这一批没有写入。核对地址后，再点「建立或继续索引」。', 'The service could not be reached, so this batch was not saved. Check the address, then choose “Build or resume index”.'],
  INVALID_VECTORS: ['返回的向量没法用，这一批没有写入。可以再点「建立或继续索引」。', 'The vectors in the reply could not be used, so this batch was not saved. Choose “Build or resume index” to try again.'],
  PROTECTION_DENIED: ['这一批里有不允许发送的书签，所以没有写入。', 'This batch was not saved because a bookmark is not allowed to be sent.'],
};

function embedFailureCopy(code, zh) {
  const line = EMBED_FAILURE_COPY[code];
  if (!line) return '';
  return zh ? line[0] : line[1];
}

export function embedFailureCode(error) {
  const code = error?.code;
  if (code === 'timeout') return 'EMBED_TIMEOUT';
  if (code === 'unauthorized') return 'EMBED_UNAUTHORIZED';
  if (code === 'forbidden') return 'EMBED_FORBIDDEN';
  if (code === 'rate-limit') return 'EMBED_RATE_LIMIT';
  if (code === 'not-found') return 'EMBED_NOT_FOUND';
  if (code === 'http-error') return 'EMBED_HTTP';
  if (code === 'network') return 'EMBED_NETWORK';
  if (code === 'invalid-results') return 'INVALID_VECTORS';
  return 'EMBED_FAILED';
}


function count(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

function batchCount(state, key) {
  const number = Number(state?.[key]);
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

/**
 * Say how far an index build got. cursor is bookmarks walked, not bookmarks
 * newly written: skipped entries already had a matching vector. indexed and
 * skipped are totals for this pass. batchIndexed and batchSkipped, when the
 * caller has them, are only the batch that just finished. A stopped build
 * keeps those vectors and does not continue by itself.
 */
export function semanticProgressLine(state = {}, language = 'en') {
  const zh = language === 'zh';
  const walked = count(state.cursor);
  const total = count(state.total);
  const written = count(state.indexed);
  const reused = count(state.skipped);
  const batchWritten = batchCount(state, 'batchIndexed');
  const batchReused = batchCount(state, 'batchSkipped');
  const batch = batchWritten == null
    ? ''
    : (zh
      ? `这一批新写入 ${batchWritten} 条，沿用已有 ${batchReused ?? 0} 条。`
      : `This batch newly saved ${batchWritten} and kept ${batchReused ?? 0} already saved.`);
  const left = Math.max(0, total - walked);
  const remaining = zh
    ? (left ? `还剩 ${left} 条要看，还没看的才会再发送。` : '这一轮要看的都看过了。')
    : (left
      ? `${left} still to look at. Only a bookmark that has not been looked at can be sent again. `
      : 'Everything in this pass has been looked at. ');
  const counts = zh
    ? `看过 ${walked} / ${total} 条。累计新写入 ${written} 条，累计沿用已有 ${reused} 条。${batch}${remaining}`
    : `Looked at ${walked} of ${total}. Newly saved ${written} in total. Kept ${reused} already saved in total.${batch ? ` ${batch}` : ''} ${remaining}`;
  const failure = embedFailureCopy(state.failure, zh);
  if (state.status === 'completed') {
    return zh
      ? `索引建完。${counts}没建进去的不会出现在按意思找的结果里。书签没有改动。`
      : `Index finished. ${counts} Anything not saved here will not appear in search by meaning. Bookmarks were not changed.`;
  }
  if (state.status === 'paused') {
    return zh
      ? `索引停在这里。${counts}已经写入的还能搜。关掉页面不会自己接着建，再点「建立或继续索引」才继续。书签没有改动。`
      : `Indexing stopped here. ${counts} What is already saved can still be searched. Closing the page does not continue it. Choose “Build or resume index” to go on. Bookmarks were not changed.`;
  }
  if (state.status === 'failed') {
    const reason = failure || (zh ? '可以再点「建立或继续索引」。' : 'Choose “Build or resume index” to continue.');
    return zh
      ? `索引没有建完。${reason}进度仍是：${counts}已经写入的还能搜。书签没有改动。`
      : `The index did not finish. ${reason} Progress stays: ${counts} What is already saved can still be searched. Bookmarks were not changed.`;
  }
  return zh
    ? `正在建立索引。${counts}${failure}书签没有改动。`
    : `Building the index. ${counts} ${failure}Bookmarks were not changed.`.replace('  ', ' ');
}

/**
 * Compare the bookmarks offered for search with the vectors still valid for
 * them. A count of zero means the index is caught up, not that nothing exists.
 */
export function semanticFreshness({ eligible = 0, searchable = 0, heldBack = 0 } = {}) {
  return {
    eligible: count(eligible),
    searchable: count(searchable),
    stale: Math.max(0, count(eligible) - count(searchable)),
    heldBack: count(heldBack),
  };
}

/** Explain a finished search, including bookmarks the index no longer matches. */
export function semanticSearchLine({ language = 'en', shown = 0, eligible = 0, searchable = 0, heldBack = 0, querySent = false } = {}) {
  const zh = language === 'zh';
  const fresh = semanticFreshness({ eligible, searchable, heldBack });
  const sent = querySent
    ? (zh ? '搜索词已经发给这个服务。' : 'The search text was sent to this service.')
    : (zh ? '这次没有发送搜索词。' : 'This search text was not sent.');
  const listed = zh ? `列出 ${count(shown)} 条。` : `Showing ${count(shown)}.`;
  const scope = zh
    ? `可索引 ${fresh.eligible} 条，其中 ${fresh.searchable} 条向量还对得上。`
    : `${fresh.searchable} of ${fresh.eligible} indexable bookmarks still match their saved vectors.`;
  const stale = fresh.stale
    ? (zh
      ? `有 ${fresh.stale} 条是新建或改过之后还没重建索引，所以不会出现在这次按意思找的结果里。上面的书签搜索仍能按标题、网址、目录、笔记、摘要或标签找到它们。删掉的书签两边都不会再列出。点「建立或继续索引」才会补上还在的那几条。`
      : `${fresh.stale} ${fresh.stale === 1 ? 'was' : 'were'} added or edited since the index was built, so ${fresh.stale === 1 ? 'it does' : 'they do'} not appear in this search by meaning. The bookmark search above can still match ${fresh.stale === 1 ? 'it' : 'them'} by title, address, folder, note, summary or tag. A removed bookmark is not listed in either place. Choose “Build or resume index” to include ${fresh.stale === 1 ? 'the one that is still saved' : 'the ones that are still saved'}.`)
    : (zh ? '当前这些书签的索引是新的。' : 'The index matches the bookmarks it can include.');
  const held = fresh.heldBack
    ? (zh
      ? `另有 ${fresh.heldBack} 条设了「禁止发送 AI」，不会进入索引，也不会出现在这里。`
      : `${fresh.heldBack} more ${fresh.heldBack === 1 ? 'is' : 'are'} marked “do not send to AI”, so ${fresh.heldBack === 1 ? 'it is' : 'they are'} not indexed and not listed here.`)
    : '';
  const unchanged = zh ? '书签没有改动。' : 'Bookmarks were not changed.';
  const note = zh
    ? '你写的笔记不在索引请求里，改笔记也不会让这些向量过期。'
    : 'A note you wrote is not in an index request, and editing it does not make these vectors stale.';
  return zh ? `${listed}${scope}${stale}${held}${sent}${note}${unchanged}` : `${listed} ${scope} ${stale} ${held}${held ? ' ' : ''}${sent} ${note} ${unchanged}`;
}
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
function batchField(value) {
  return value == null || (Number.isSafeInteger(value) && value >= 0 && value <= SEMANTIC_LIMITS.batchSize);
}
function stateValid(state, namespace) {
  const core = ['version', 'namespace', 'definition', 'total', 'cursor', 'indexed', 'skipped', 'status', 'failure'];
  const withBatch = [...core, 'batchIndexed', 'batchSkipped'];
  const shape = exactKeys(state, core) || exactKeys(state, withBatch);
  if (!shape) return false;
  if ('batchIndexed' in state && (!batchField(state.batchIndexed) || !batchField(state.batchSkipped))) return false;
  return (
    state.version === VERSION && state.namespace === namespace && HASH.test(state.definition) &&
    Number.isSafeInteger(state.total) && state.total >= 0 && state.total <= SEMANTIC_LIMITS.records &&
    Number.isSafeInteger(state.cursor) && state.cursor >= 0 && state.cursor <= state.total &&
    Number.isSafeInteger(state.indexed) && state.indexed >= 0 &&
    Number.isSafeInteger(state.skipped) && state.skipped >= 0 && state.indexed + state.skipped === state.cursor &&
    STATUS.has(state.status) && (state.status === 'failed' ? FAILURES.has(state.failure) : state.failure === null) &&
    (state.status !== 'completed' || state.cursor === state.total)
  );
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
async function notify(onProgress, state) {
  try { if (onProgress) await Promise.resolve(onProgress(copy(state))); } catch { /* observer only */ }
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
/**
 * Say what this model currently has saved, counted from storage.
 * written is how many vectors this build says it saved. stored is how many
 * rows are actually in this model namespace, including rows from an earlier
 * build. Null stored means the store cannot count, so do not invent a number.
 * A note is not part of a vector. Moving a bookmark does not change its vector.
 */
/**
 * Why a semantic hit is listed. The score compares vectors, not the words.
 * A vector is only the title, address and summary, so a note can never be the reason.
 */
export function semanticHitReason(language = 'en') {
  return language === 'zh'
    ? '因为标题、网址或摘要的向量接近。笔记不在向量里，不会成为这次命中的原因。库搜索才会按笔记列出。'
    : 'Because the title, address or summary vector is close. A note is not in the vector, so it is not why this matched. Library search is what lists a note.';
}

export function semanticInventoryLine({ language = 'en', stored = null, dimension = null } = {}) {
  const zh = language === 'zh';
  const width = Number.isInteger(dimension) && dimension > 0
    ? (zh ? `每条 ${dimension} 个数。` : `Each vector has ${dimension} numbers. `)
    : '';
  const rows = stored == null
    ? (zh ? '这一页读不出这个模型实际保存了多少条。' : 'This page cannot count how many rows this model has saved.')
    : (zh ? `这个模型实际保存 ${count(stored)} 条。` : `This model has ${count(stored)} saved rows.`);
  const note = zh
    ? '上面的新写入和沿用已有是这一轮的进度，不是库存。向量只含标题、网址和摘要，不含你写的笔记。移动书签不会让这条向量失效。'
    : 'Newly saved and kept above are this pass, not the number of rows. A vector uses the title, address and summary, not a note you wrote. Moving a bookmark does not make its vector stale.';
  return `${rows}${width}${note}`;
}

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
      const { batchIndexed: _batchIndexed, batchSkipped: _batchSkipped, ...rest } = state;
      state = { ...rest, status: 'running', failure: null };
    }
    let dimension = meta?.dimension ?? null;
    async function save(status, failure = null, records = [], newDimension = dimension, batch = null) {
      const next = { ...state, status, failure };
      if (batch) {
        next.batchIndexed = batch.indexed;
        next.batchSkipped = batch.skipped;
      } else if (status === 'running' || status === 'completed') {
        delete next.batchIndexed;
        delete next.batchSkipped;
      }
      await storage(() => store.commit(namespace, { state: copy(next), dimension: newDimension, records: copy(records) }));
      state = next;
      dimension = newDimension;
      await notify(onProgress, state);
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
        catch (error) {
          if (signal?.aborted) { await save('paused'); return copy(state); }
          await save('failed', embedFailureCode(error)); return copy(state);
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
      await save('running', null, records, dimension ?? vectors[0]?.length ?? null, { indexed: missing.length, skipped: batch.length - missing.length });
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
  // Optional. Missing means the caller cannot claim a stored count.
  let records = null;
  if (typeof store.countRecords === 'function') {
    const counted = await storage(() => store.countRecords(namespace));
    if (!Number.isSafeInteger(counted) || counted < 0) throw error('STORAGE_CORRUPT');
    records = counted;
  }
  return { state: state == null ? null : copy(state), dimension: meta?.dimension ?? null, records };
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
    countRecords: namespace => transaction(['records'], 'readonly', (tx, done) => {
      const req = tx.objectStore('records').index('namespace').count(namespace);
      req.onsuccess = () => done(req.result);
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
    countAll: () => transaction(['records'], 'readonly', (tx, done) => {
      const req = tx.objectStore('records').count();
      req.onsuccess = () => done(req.result);
    }),
    close: () => db.close(),
  };
}
