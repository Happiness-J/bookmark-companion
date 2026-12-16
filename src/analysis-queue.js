// A local, explicitly invoked queue: no Chrome APIs, network, storage or timers.
//
// PRIVACY: the snapshot includes full URLs (including query strings), titles,
// folder IDs and paths. They may contain sensitive data. The caller must obtain
// explicit consent before saving them or running/uploading anything. Never put an
// API key, endpoint credentials, page content or other secrets in the arguments
// or bookmark fields. Arbitrary input strings cannot be checked for unknown keys.
// processBatch decides whether to fetch page content and must obtain any further
// consent/permissions. persistResults owns result validation, privacy and storage.
//
// No automatic resume exists. An extension UI/service worker can be terminated;
// after reopening, load the last durable state, obtain fresh user confirmation,
// and explicitly call runAnalysisJob again. There is no exactly-once guarantee
// across a crash: a batch left processing is uncertain and is NEVER replayed
// automatically. persistResults should use jobId + batchIndex as an idempotency
// key and commit all results atomically, or reconcile before a manual retry.
// Only one runner may own a job. This module guards a single JS context; callers
// must provide cross-context locking and never run an old/stale checkpoint. A
// definition checksum detects accidental edits, not malicious tampering; callers
// must also check live bookmark changes themselves before resuming a snapshot.

const BATCH_SIZE = 20;
const MAX_BOOKMARKS = 5000;
const MAX_STATE_BYTES = 5 * 1024 * 1024;
const STATE_HEADROOM = 64 * 1024;
const activeJobs = new Set();
const FAILURE_CODES = new Set(['process-failed', 'invalid-results', 'results-save-failed', 'cancelled', 'interrupted', 'timeout', 'unauthorized', 'forbidden', 'rate-limit', 'not-found', 'http-error', 'network']);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}
function validString(value, max, empty = false) {
  return typeof value === 'string' && value.length <= max && (empty || value.trim().length > 0);
}
function hasKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function size(value) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}
function definition(job) {
  return JSON.stringify([job.version, job.jobId, job.scopeId, job.includePageContent, job.bookmarks]);
}
async function digestOf(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
async function fingerprint(job) {
  return digestOf(definition(job));
}
async function legacyFingerprint(job) {
  return digestOf(JSON.stringify([job.version, job.jobId, job.scopeId, job.modelId, job.includePageContent, job.bookmarks]));
}
function bookmarkSnapshot(item, exact = false) {
  const keys = ['id', 'title', 'url', 'parentId', 'path'];
  if (!item || typeof item !== 'object' || Array.isArray(item) || (exact && !hasKeys(item, keys)) ||
      !validString(item.id, 256) || !validString(item.title, 2048, true) ||
      !validString(item.url, 8192) || !validString(item.parentId, 256) ||
      !validString(item.path, 4096, true)) throw fail('INVALID_JOB');
  return { id: item.id, title: item.title, url: item.url, parentId: item.parentId, path: item.path };
}
function normalizeBookmarks(items, exact = false) {
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_BOOKMARKS) throw fail('INVALID_JOB');
  const ids = new Set();
  return items.map(item => {
    const bookmark = bookmarkSnapshot(item, exact);
    if (ids.has(bookmark.id)) throw fail('INVALID_JOB');
    ids.add(bookmark.id);
    return bookmark;
  });
}
function copyJob(value) {
  const keys = ['version', 'jobId', 'scopeId', 'modelId', 'includePageContent', 'bookmarks',
    'definitionHash', 'pending', 'processing', 'complete', 'failed', 'current'];
  if (!hasKeys(value, keys) || value.version !== 1 ||
      typeof value.jobId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value.jobId) ||
      !validString(value.scopeId, 256) || !validString(value.modelId, 256) ||
      typeof value.includePageContent !== 'boolean' ||
      !(value.definitionHash === null || (typeof value.definitionHash === 'string' && /^[0-9a-f]{64}$/.test(value.definitionHash)))) throw fail('INVALID_JOB');
  const bookmarks = normalizeBookmarks(value.bookmarks, true);
  const count = Math.ceil(bookmarks.length / BATCH_SIZE);
  const seen = new Set();
  function batches(array) {
    if (!Array.isArray(array) || array.length > count) throw fail('INVALID_JOB');
    return array.map(index => {
      if (!Number.isInteger(index) || index < 0 || index >= count || seen.has(index)) throw fail('INVALID_JOB');
      seen.add(index);
      return index;
    });
  }
  const pending = batches(value.pending);
  const processing = batches(value.processing);
  const complete = batches(value.complete);
  if (!Array.isArray(value.failed) || value.failed.length > count) throw fail('INVALID_JOB');
  const failed = value.failed.map(entry => {
    if (!hasKeys(entry, ['batchIndex', 'code']) || !FAILURE_CODES.has(entry.code)) throw fail('INVALID_JOB');
    const [batchIndex] = batches([entry.batchIndex]);
    return { batchIndex, code: entry.code };
  });
  if (seen.size !== count || processing.length > 1 ||
      (processing.length ? value.current !== processing[0] : value.current !== null)) throw fail('INVALID_JOB');
  const job = { version: 1, jobId: value.jobId, scopeId: value.scopeId, modelId: value.modelId,
    includePageContent: value.includePageContent, bookmarks, definitionHash: value.definitionHash,
    pending, processing, complete, failed, current: value.current };
  if (size(job) > MAX_STATE_BYTES) throw fail('INVALID_JOB');
  return job;
}
function checkedJob(value) {
  try { return copyJob(value); } catch { throw fail('INVALID_JOB'); }
}
function snapshot(job) {
  // Internal objects have already been validated. Never expose our mutable copy.
  return structuredClone(job);
}

/**
 * Creates a snapshot only; does not save or start it. Supports 1..5000 bookmarks,
 * up to 20 per batch, with a roughly 5 MiB serialized-state ceiling. Extra input
 * fields are ignored; no API key field exists. The caller must obtain consent.
 */
export function createAnalysisJob({ bookmarks, scopeId, modelId, includePageContent = false } = {}) {
  try {
    if (!validString(scopeId, 256) || !validString(modelId, 256) || typeof includePageContent !== 'boolean') {
      throw fail('INVALID_JOB');
    }
    const safeBookmarks = normalizeBookmarks(bookmarks);
    const job = { version: 1, jobId: crypto.randomUUID(), scopeId, modelId, includePageContent,
      bookmarks: safeBookmarks, definitionHash: null,
      pending: Array.from({ length: Math.ceil(safeBookmarks.length / BATCH_SIZE) }, (_, i) => i),
      processing: [], complete: [], failed: [], current: null };
    if (size(job) > MAX_STATE_BYTES - STATE_HEADROOM) throw fail('INVALID_JOB');
    return job;
  } catch { throw fail('INVALID_JOB'); }
}

/**
 * Return a new job with failed batches requeued, optionally only { batchIndex }.
 * It neither saves nor starts work; save it or pass it to a later manual run.
 * Interrupted/partially committed batches require reconciliation first. A loaded
 * processing batch must first be classified via runAnalysisJob (which stops).
 */
export function resetFailed(job, options = {}) {
  try {
    const copy = copyJob(job);
    if (options == null || typeof options !== 'object' || Array.isArray(options) ||
        Object.keys(options).some(key => key !== 'batchIndex' && key !== 'codes')) throw fail('INVALID_JOB');
    const chosen = options.batchIndex;
    if (chosen !== undefined && (!Number.isInteger(chosen) || !copy.failed.some(entry => entry.batchIndex === chosen))) {
      throw fail('INVALID_JOB');
    }
    const codes = options.codes;
    if (codes !== undefined && (!Array.isArray(codes) || codes.some(code => typeof code !== 'string' || !FAILURE_CODES.has(code)))) {
      throw fail('INVALID_JOB');
    }
    const retry = copy.failed.filter(entry => (chosen === undefined || entry.batchIndex === chosen) && (codes === undefined || codes.includes(entry.code)));
    if (!retry.length) throw fail('INVALID_JOB');
    copy.failed = copy.failed.filter(entry => !retry.some(item => item.batchIndex === entry.batchIndex));
    copy.pending.push(...retry.map(entry => entry.batchIndex));
    copy.pending.sort((a, b) => a - b);
    return copy;
  } catch { throw fail('INVALID_JOB'); }
}

function validResults(results, bookmarks) {
  if (!Array.isArray(results) || results.length !== bookmarks.length) return false;
  const ids = new Set(bookmarks.map(item => item.id));
  for (const result of results) {
    if (!result || typeof result !== 'object' || Array.isArray(result) ||
        typeof result.id !== 'string' || !ids.delete(result.id)) return false;
  }
  return ids.size === 0;
}

/**
 * Each callback is supplied by the caller; no network/storage is accessed here.
 * processBatch({jobId,batchIndex,scopeId,modelId,includePageContent,bookmarks,signal})
 * returns exactly one result object per bookmark, identified by id. The opaque
 * results go only to persistResults({...same context,results}); that callback
 * must durably save every result before resolving. saveState receives a separate
 * job snapshot. onProgress, if supplied, receives a separate snapshot; its
 * failures are ignored. Callback errors are never copied to state or exposed.
 *
 * The processing checkpoint is durable before processBatch starts; results are
 * durable before the complete checkpoint, which is durable before the next batch.
 * Abort is cooperative: callbacks receive signal and must settle; a successful
 * in-flight result is committed even if abort arrives, then no next batch starts.
 * Processing/persistence errors stop the run and record a generic failure code.
 * Returned, progress and saved snapshots expose failed[{batchIndex,code}]; each
 * batch identifies bookmarks.slice(batchIndex * 20, (batchIndex + 1) * 20).
 * Callback error details are deliberately unavailable to prevent secret leaks.
 * The first run fixes a definition checksum; later definition edits are rejected
 * with JOB_CHANGED. Create a new job instead of editing the saved definition.
 * A saveState error rejects with SAVE_STATE_FAILED: reload/reconcile the durable
 * checkpoint, whose outcome may be uncertain, before proceeding.
 */
export async function runAnalysisJob({ job, processBatch, persistResults, saveState, onProgress, signal } = {}) {
  const state = checkedJob(job);
  if (typeof processBatch !== 'function' || typeof persistResults !== 'function' ||
      typeof saveState !== 'function' || (onProgress != null && typeof onProgress !== 'function') ||
      (signal != null && (typeof signal.aborted !== 'boolean' ||
        typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function'))) {
    throw fail('INVALID_ARGUMENT');
  }
  if (activeJobs.has(state.jobId)) throw fail('JOB_ALREADY_RUNNING');
  activeJobs.add(state.jobId);
  async function checkpoint() {
    try { await saveState(snapshot(state)); } catch { throw fail('SAVE_STATE_FAILED'); }
    if (onProgress) {
      try { await onProgress(snapshot(state)); } catch { /* observer is not part of the transaction */ }
    }
  }
  async function recordFailure(index, code) {
    state.processing = [];
    state.current = null;
    state.failed.push({ batchIndex: index, code });
    await checkpoint();
  }
  try {
    const hash = await fingerprint(state);
    if (state.definitionHash === null) {
      // An unsealed fresh job cannot legitimately contain work in flight or done.
      if (state.processing.length || state.complete.length || state.failed.length) throw fail('INVALID_JOB');
      state.definitionHash = hash;
    } else if (state.definitionHash !== hash && state.definitionHash !== await legacyFingerprint(state)) {
      throw fail('JOB_CHANGED');
    }
    // A crash can happen at any point after the processing checkpoint, including
    // after result storage but before the complete checkpoint. Never guess.
    if (state.processing.length) {
      await recordFailure(state.processing[0], 'interrupted');
      return snapshot(state);
    }
    // Persist the initial/reset state even when already aborted or empty.
    await checkpoint();
    while (state.pending.length && !signal?.aborted) {
      const index = state.pending.shift();
      state.processing = [index];
      state.current = index;
      await checkpoint();
      // If cancellation arrived during the processing checkpoint, no work was
      // launched; safely return this batch to pending before leaving.
      if (signal?.aborted) {
        state.processing = [];
        state.current = null;
        state.pending.unshift(index);
        await checkpoint();
        break;
      }
      const batch = state.bookmarks.slice(index * BATCH_SIZE, (index + 1) * BATCH_SIZE);
      const context = { jobId: state.jobId, batchIndex: index, scopeId: state.scopeId, modelId: state.modelId,
        includePageContent: state.includePageContent, bookmarks: structuredClone(batch), signal };
      let results;
      try { results = await processBatch(context); }
      catch (error) {
        const coded = FAILURE_CODES.has(error?.code) ? error.code : null;
        await recordFailure(index, signal?.aborted ? 'cancelled' : (coded || 'process-failed'));
        return snapshot(state);
      }
      let resultsValid = false;
      try { resultsValid = validResults(results, batch); } catch { /* untrusted result */ }
      if (!resultsValid) {
        await recordFailure(index, 'invalid-results');
        return snapshot(state);
      }
      try {
        // Rebuild context: processBatch must not be able to alter the data or
        // idempotency identifiers observed by persistResults.
        await persistResults({ jobId: state.jobId, batchIndex: index, scopeId: state.scopeId, modelId: state.modelId,
          includePageContent: state.includePageContent, bookmarks: structuredClone(batch), signal, results });
      } catch {
        await recordFailure(index, 'results-save-failed');
        return snapshot(state);
      }
      state.processing = [];
      state.current = null;
      state.complete.push(index);
      await checkpoint();
    }
    return snapshot(state);
  } finally {
    activeJobs.delete(state.jobId);
  }
}
