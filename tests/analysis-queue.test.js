// Run with Node 22+: node --test tests/analysis-queue.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAnalysisJob, runAnalysisJob, resetFailed } from '../src/analysis-queue.js';

const secret = 'test-secret-not-for-storage';
const bookmarks = (count) => Array.from({ length: count }, (_, i) => ({
  id: `id-${i}`, title: `title ${i}`, url: `https://example.test/${i}`,
  parentId: 'folder-1', path: 'Reading / Articles', apiKey: secret, ignored: { secret },
}));
const create = (count = 1, extra = {}) => createAnalysisJob({ bookmarks: bookmarks(count), scopeId: 'all', modelId: 'model-1', ...extra });
const resultsFor = ({ bookmarks: items }) => items.map(({ id }) => ({ id, summary: `summary ${id}` }));
const stored = () => {
  let state;
  const history = [];
  return {
    saveState: async (job) => { state = structuredClone(job); history.push(state); },
    load: () => structuredClone(state), history,
  };
};
const run = (job, storage, overrides = {}) => runAnalysisJob({
  job, saveState: storage.saveState, processBatch: async context => resultsFor(context),
  persistResults: async () => {}, ...overrides,
});

test('creates a bounded whitelist snapshot without starting work or saving unknown fields', () => {
  const source = bookmarks(21);
  const job = createAnalysisJob({ bookmarks: source, scopeId: 'folder-1', modelId: 'model-1', includePageContent: true, apiKey: secret });
  assert.deepEqual(Object.keys(job), ['version', 'jobId', 'scopeId', 'modelId', 'includePageContent', 'bookmarks', 'definitionHash', 'pending', 'processing', 'complete', 'failed', 'current']);
  assert.deepEqual(job.pending, [0, 1]);
  assert.deepEqual(job.bookmarks[0], { id: 'id-0', title: 'title 0', url: 'https://example.test/0', parentId: 'folder-1', path: 'Reading / Articles' });
  assert.equal(job.includePageContent, true);
  assert.equal(JSON.stringify(job).includes(secret), false);
  source[0].title = 'mutated';
  assert.equal(job.bookmarks[0].title, 'title 0');
  for (const options of [
    { bookmarks: [] }, { bookmarks: bookmarks(5001) }, { scopeId: '' }, { modelId: ' '.repeat(2) },
    { includePageContent: 'yes' }, { bookmarks: [bookmarks(1)[0], bookmarks(1)[0]] },
    { bookmarks: [{ ...bookmarks(1)[0], parentId: undefined }] },
    { bookmarks: [{ ...bookmarks(1)[0], url: 'x'.repeat(8193) }] },
    { bookmarks: Array.from({ length: 700 }, (_, i) => ({ ...bookmarks(1)[0], id: String(i), url: 'x'.repeat(8192) })) },
  ]) assert.throws(() => create(1, options), { code: 'INVALID_JOB' });
});

test('runs serial batches of 20 with result persistence before complete checkpoint', async () => {
  const storage = stored();
  const events = [];
  const progress = [];
  let inFlight = 0;
  const job = create(45, { includePageContent: true });
  const final = await run(job, storage, {
    saveState: async state => { events.push(['save', state.current, [...state.complete]]); await storage.saveState(state); },
    processBatch: async context => {
      assert.equal(++inFlight, 1);
      events.push(['process', context.batchIndex, context.bookmarks.length]);
      assert.equal(context.includePageContent, true);
      context.bookmarks[0].title = 'tampered by processor';
      await Promise.resolve();
      inFlight--;
      return resultsFor(context);
    },
    persistResults: async context => {
      events.push(['persist', context.batchIndex, context.results.length]);
      assert.notEqual(context.bookmarks[0].title, 'tampered by processor');
      assert.equal(context.jobId, job.jobId);
    },
    onProgress: state => { progress.push(structuredClone(state)); state.bookmarks[0].title = 'tampered by observer'; },
  });
  assert.deepEqual(final.complete, [0, 1, 2]);
  assert.deepEqual(final.pending, []);
  assert.deepEqual(final.processing, []);
  assert.deepEqual(final.failed, []);
  assert.equal(final.current, null);
  assert.equal(final.bookmarks[0].title, 'title 0');
  assert.deepEqual(events, [
    ['save', null, []], ['save', 0, []], ['process', 0, 20], ['persist', 0, 20], ['save', null, [0]],
    ['save', 1, [0]], ['process', 1, 20], ['persist', 1, 20], ['save', null, [0, 1]],
    ['save', 2, [0, 1]], ['process', 2, 5], ['persist', 2, 5], ['save', null, [0, 1, 2]],
  ]);
  assert.equal(progress.length, 7);
  assert.deepEqual(storage.load(), final);
  assert.deepEqual(job.pending, [0, 1, 2]); // immutable input
});

test('aborting between batches preserves pending and a manually invoked reload resumes', async () => {
  const storage = stored();
  const controller = new AbortController();
  let calls = 0;
  const partial = await run(create(41), storage, {
    signal: controller.signal,
    persistResults: async () => { if (++calls === 1) controller.abort(); },
  });
  assert.deepEqual(partial.complete, [0]);
  assert.deepEqual(partial.pending, [1, 2]);
  const loaded = JSON.parse(JSON.stringify(storage.load()));
  const resumed = await run(loaded, storage, { processBatch: async ctx => {
    assert.deepEqual(ctx.bookmarks.map(item => item.id), bookmarks(41).slice(ctx.batchIndex * 20, ctx.batchIndex * 20 + 20).map(item => item.id));
    return resultsFor(ctx);
  } });
  assert.deepEqual(resumed.complete, [0, 1, 2]);
  assert.deepEqual(resumed.pending, []);
});

test('an already aborted run or abort during processing checkpoint launches no work', async () => {
  for (const abortOnProcessing of [false, true]) {
    const storage = stored();
    const controller = new AbortController();
    if (!abortOnProcessing) controller.abort();
    const state = await run(create(21), storage, {
      signal: controller.signal,
      saveState: async value => { await storage.saveState(value); if (abortOnProcessing && value.processing.length) controller.abort(); },
      processBatch: () => { assert.fail('must not launch'); },
    });
    assert.deepEqual(state.pending, [0, 1]);
    assert.deepEqual(state.processing, []);
    assert.deepEqual(storage.load(), state);
  }
});

test('a rejected in-flight cancellation records a generic failure without auto retry', async () => {
  const storage = stored();
  const controller = new AbortController();
  let count = 0;
  const stopped = await run(create(21), storage, {
    signal: controller.signal,
    processBatch: async () => { count++; controller.abort(); throw new Error(secret); },
  });
  assert.deepEqual(stopped.failed, [{ batchIndex: 0, code: 'cancelled' }]);
  assert.deepEqual(stopped.pending, [1]);
  assert.equal(JSON.stringify(storage.history).includes(secret), false);
  const next = await run(JSON.parse(JSON.stringify(stopped)), storage, { processBatch: async ctx => { count++; return resultsFor(ctx); } });
  assert.equal(count, 2);
  assert.deepEqual(next.complete, [1]);
  assert.deepEqual(next.failed, [{ batchIndex: 0, code: 'cancelled' }]);
  const reset = resetFailed(next, { batchIndex: 0 });
  assert.deepEqual(reset.pending, [0]);
  assert.deepEqual(reset.failed, []);
  assert.deepEqual((await run(reset, storage)).complete, [1, 0]);
  const mixed = JSON.parse(JSON.stringify(next));
  mixed.failed = [{ batchIndex: 0, code: 'cancelled' }, { batchIndex: 1, code: 'http-error' }];
  mixed.complete = [];
  mixed.pending = [];
  const resumed = resetFailed(mixed, { codes: ['cancelled'] });
  assert.deepEqual(resumed.pending, [0]);
  assert.deepEqual(resumed.failed, [{ batchIndex: 1, code: 'http-error' }]);
});

test('provider failure codes stay specific so the next run can explain them', async () => {
  for (const code of ['timeout', 'unauthorized', 'forbidden', 'rate-limit', 'not-found', 'http-error', 'network', 'invalid-results']) {
    const storage = stored();
    const state = await run(create(1), storage, {
      processBatch: async () => {
        const error = new Error('analysis-failed');
        error.code = code;
        throw error;
      },
    });
    assert.deepEqual(state.failed, [{ batchIndex: 0, code }]);
    assert.deepEqual(state.complete, []);
    const reset = resetFailed(state);
    assert.deepEqual(reset.pending, [0]);
    assert.deepEqual(reset.failed, []);
  }
});

test('callback and result validation errors never leak secrets and require explicit retry', async () => {
  for (const kind of ['process-failed', 'invalid-results', 'results-save-failed']) {
    const storage = stored();
    let calls = 0;
    let persisted = 0;
    const state = await run(create(21), storage, {
      processBatch: async context => {
        calls++;
        if (kind === 'process-failed') throw new Error(secret);
        if (kind === 'invalid-results') return [{ id: secret }];
        return resultsFor(context);
      },
      persistResults: async () => { persisted++; throw new Error(secret); },
    });
    assert.deepEqual(state.failed, [{ batchIndex: 0, code: kind }]);
    assert.deepEqual(state.pending, [1]);
    assert.equal(calls, 1);
    assert.equal(persisted, kind === 'results-save-failed' ? 1 : 0);
    assert.equal(JSON.stringify(storage.history).includes(secret), false);
    const reset = resetFailed(state);
    assert.deepEqual(reset.pending, [0, 1]);
    assert.deepEqual(reset.failed, []);
    assert.equal(state.failed.length, 1);
  }
});

test('state-save failures are generic and block process/next batch until reconciliation', async () => {
  for (const phase of ['initial', 'processing', 'complete']) {
    const storage = stored();
    let processCount = 0;
    let persistCount = 0;
    await assert.rejects(run(create(21), storage, {
      saveState: async state => {
        if ((phase === 'initial' && !state.processing.length && !state.complete.length) ||
            (phase === 'processing' && state.processing.length) ||
            (phase === 'complete' && state.complete.length)) throw new Error(secret);
        await storage.saveState(state);
      },
      processBatch: async ctx => { processCount++; return resultsFor(ctx); },
      persistResults: async () => { persistCount++; },
    }), error => error.code === 'SAVE_STATE_FAILED' && !error.message.includes(secret));
    assert.equal(processCount, phase === 'complete' ? 1 : 0);
    assert.equal(persistCount, phase === 'complete' ? 1 : 0);
    if (phase === 'complete') {
      assert.deepEqual(storage.load().processing, [0]);
      const recovered = await run(storage.load(), storage, { processBatch: () => assert.fail('uncertain batch must not replay') });
      assert.deepEqual(recovered.failed, [{ batchIndex: 0, code: 'interrupted' }]);
      assert.deepEqual(recovered.pending, [1]);
    }
  }
});

test('failure-checkpoint save errors remain generic and leave the prior batch uncertain', async () => {
  const storage = stored();
  for (const badResults of [false, true]) {
    await assert.rejects(run(create(21), storage, {
      saveState: async state => { if (state.failed.length) throw new Error(secret); await storage.saveState(state); },
      processBatch: async () => { if (badResults) return []; throw new Error(secret); },
    }), error => error.code === 'SAVE_STATE_FAILED' && !error.message.includes(secret));
    assert.deepEqual(storage.load().processing, [0]);
    const recovered = await run(storage.load(), storage, { processBatch: () => assert.fail('must not replay') });
    assert.deepEqual(recovered.failed, [{ batchIndex: 0, code: 'interrupted' }]);
  }
});

test('reload exposes sanitized failure details in the returned and progress job state', async () => {
  const storage = stored();
  let durableProcessing;
  const controller = new AbortController();
  await run(create(21), storage, {
    signal: controller.signal,
    saveState: async state => { if (state.current === 0) durableProcessing = structuredClone(state); await storage.saveState(state); },
    persistResults: async () => controller.abort(),
  });
  const progress = [];
  const recovered = await run(JSON.parse(JSON.stringify(durableProcessing)), storage, {
    processBatch: () => assert.fail('interrupted work must not replay'),
    onProgress: state => progress.push(state),
  });
  assert.deepEqual(recovered.failed, [{ batchIndex: 0, code: 'interrupted' }]);
  assert.deepEqual(progress.at(-1).failed, recovered.failed);
  assert.deepEqual(storage.load().failed, recovered.failed);
  assert.deepEqual(recovered.bookmarks.slice(0, 20).map(item => item.id), bookmarks(21).slice(0, 20).map(item => item.id));
  assert.equal(JSON.stringify(recovered.failed).includes(secret), false);
});

test('interrupted processing checkpoint is quarantined even if results were already committed', async () => {
  const storage = stored();
  let durableProcessing;
  let resultsWritten = false;
  const completed = await run(create(21), storage, {
    saveState: async state => { if (state.current === 0) durableProcessing = structuredClone(state); await storage.saveState(state); },
    persistResults: async ({ batchIndex }) => { if (batchIndex === 0) resultsWritten = true; },
    signal: AbortSignal.abort(),
  });
  assert.equal(resultsWritten, false);
  assert.deepEqual(completed.pending, [0, 1]);
  // Simulate an actual crash after persistResults committed but before its
  // completion checkpoint, by reusing the preceding durable processing state.
  const controller = new AbortController();
  await run(create(21), storage, {
    signal: controller.signal,
    saveState: async state => { if (state.current === 0) durableProcessing = structuredClone(state); await storage.saveState(state); },
    persistResults: async () => { resultsWritten = true; controller.abort(); },
  });
  assert.equal(resultsWritten, true);
  let called = false;
  const recovered = await run(JSON.parse(JSON.stringify(durableProcessing)), storage, {
    processBatch: async () => { called = true; },
    persistResults: async () => { called = true; },
  });
  assert.equal(called, false);
  assert.deepEqual(recovered.failed, [{ batchIndex: 0, code: 'interrupted' }]);
  assert.deepEqual(recovered.pending, [1]);
});

test('rejects malformed, modified or secret-bearing checkpoints without leaking their contents', async () => {
  const good = create(21);
  const mutations = [
    state => { state.apiKey = secret; },
    state => { state.bookmarks[0].apiKey = secret; },
    state => { state.pending.push(0); },
    state => { state.pending.pop(); },
    state => { state.processing = [0]; state.pending.shift(); state.current = 1; },
    state => { state.failed = [{ batchIndex: 0, code: secret }]; state.pending.shift(); },
    state => { state.jobId = secret; },
    state => { state.bookmarks[0].title = 'x'.repeat(2049); },
  ];
  for (const mutate of mutations) {
    const state = structuredClone(good);
    mutate(state);
    await assert.rejects(run(state, stored()), error => error.code === 'INVALID_JOB' && !error.message.includes(secret));
    assert.throws(() => resetFailed(state), error => error.code === 'INVALID_JOB' && !error.message.includes(secret));
  }
  assert.throws(() => resetFailed(good, { batchIndex: 2 }), { code: 'INVALID_JOB' });
});

test('a new job snapshots changed scope/model/bookmarks rather than replacing an old job', async () => {
  const original = create(21);
  const input = bookmarks(1);
  input[0].title = 'new title';
  input[0].url = 'https://changed.test/';
  const changed = createAnalysisJob({ bookmarks: input, scopeId: 'another-folder', modelId: 'model-2', includePageContent: true });
  assert.notEqual(original.jobId, changed.jobId);
  assert.equal(original.bookmarks[0].title, 'title 0');
  assert.equal(original.scopeId, 'all');
  const storage = stored();
  const final = await run(changed, storage, { processBatch: async ctx => {
    assert.equal(ctx.scopeId, 'another-folder');
    assert.equal(ctx.modelId, 'model-2');
    assert.equal(ctx.bookmarks[0].url, 'https://changed.test/');
    return resultsFor(ctx);
  } });
  assert.deepEqual(final.complete, [0]);
});

test('rejects changes to a persisted job definition before any callback', async () => {
  const storage = stored();
  const partial = await run(create(21), storage, { signal: AbortSignal.abort() });
  assert.match(partial.definitionHash, /^[0-9a-f]{64}$/);
  for (const mutate of [
    state => { state.scopeId = 'other-scope'; },
    state => { state.includePageContent = true; },
    state => { state.bookmarks[0].url = 'https://other.test/'; },
    state => { state.bookmarks[0].title = 'changed'; },
  ]) {
    const changed = structuredClone(partial);
    mutate(changed);
    await assert.rejects(run(changed, storage, {
      saveState: () => assert.fail('must not save modified job'),
      processBatch: () => assert.fail('must not run modified job'),
    }), { code: 'JOB_CHANGED' });
  }
  const renamed = structuredClone(partial);
  renamed.modelId = 'other-model';
  const renamedStorage = stored();
  const renamedRun = await run(renamed, renamedStorage, { processBatch: async ctx => {
    assert.equal(ctx.modelId, 'other-model');
    return resultsFor(ctx);
  } });
  assert.deepEqual(renamedRun.complete, [0, 1]);
  assert.deepEqual(renamedRun.pending, []);
  const unsealed = structuredClone(partial);
  unsealed.definitionHash = null;
  unsealed.pending.shift();
  unsealed.complete.push(0);
  await assert.rejects(run(unsealed, storage), { code: 'INVALID_JOB' });
});

test('rejects overlapping runners for the same job id and releases lock afterward', async () => {
  const job = create();
  const storage = stored();
  let release;
  let entered;
  const enteredPromise = new Promise(resolve => { entered = resolve; });
  const waiting = new Promise(resolve => { release = resolve; });
  const first = run(job, storage, { processBatch: async ctx => { entered(); await waiting; return resultsFor(ctx); } });
  await enteredPromise;
  await assert.rejects(run(structuredClone(job), storage), { code: 'JOB_ALREADY_RUNNING' });
  release();
  const complete = await first;
  assert.deepEqual((await run(complete, storage)).complete, [0]);
});

test('observer exceptions are isolated; callback data mutation does not corrupt checkpoints', async () => {
  const storage = stored();
  const final = await run(create(), storage, {
    saveState: async state => { await storage.saveState(state); state.bookmarks[0].title = secret; },
    processBatch: async context => { context.jobId = secret; context.bookmarks[0].path = secret; return resultsFor(context); },
    persistResults: async context => { assert.notEqual(context.jobId, secret); assert.notEqual(context.bookmarks[0].path, secret); },
    onProgress: () => { throw new Error(secret); },
  });
  assert.equal(final.bookmarks[0].title, 'title 0');
  assert.equal(JSON.stringify(storage.history).includes(secret), false);
});

test('a saved job still matches after the endpoint slash is normalized', async () => {
  const { validateProvider } = await import('../src/ai.js');
  const typed = 'http://127.0.0.1:9383/v1/';
  const provider = validateProvider({ baseUrl: typed, model: 'local-mock', apiKey: 'fake-key-p20' });
  const stored = JSON.stringify([provider.baseUrl, 'local-mock']);
  const typedAgain = typed.replace(/\/+$/, '');
  const current = JSON.stringify([validateProvider({ baseUrl: typedAgain, model: 'local-mock', apiKey: 'fake-key-p20' }).baseUrl, 'local-mock']);
  assert.equal(stored, current);
  assert.equal(stored.endsWith('/v1","local-mock"]'), true);
});
