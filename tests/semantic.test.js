// Run with: node --test tests/semantic.test.js (no third-party packages).
import test from 'node:test';
import assert from 'node:assert/strict';
import { embedTexts, rankSemantic, SEMANTIC_LIMITS } from '../src/semantic.js';

const baseUrl = 'https://api.example.com/v1';
const key = 'test-secret-authorization-token';
const config = (changes = {}) => ({ baseUrl, model: ' embedding-model ', apiKey: key, texts: ['first', 'second'], ...changes });
const embeddingData = () => [
  { object: 'embedding', index: 1, embedding: [0, 1] },
  { object: 'embedding', index: 0, embedding: [1, 0] },
];
const reply = (data, init) => new Response(JSON.stringify({ data }), init);
async function mockedFetch(implementation, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = implementation;
  try { return await fn(); } finally { globalThis.fetch = original; }
}
const safeError = (error) => {
  assert.equal(error.message.includes(key), false);
  assert.equal(error.message.includes(baseUrl), false);
  return true;
};

test('uses configured endpoint and returns vectors in input order, stripping other fields', async () => {
  await mockedFetch(async (url, options) => {
    assert.equal(url, `${baseUrl}/embeddings`);
    assert.equal(options.method, 'POST');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, `Bearer ${key}`);
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.ok(options.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(options.body), { model: 'embedding-model', input: ['first', 'second'] });
    assert.equal(options.body.includes(key), false);
    return reply(embeddingData().map((item) => ({ ...item, secret: key, url: baseUrl, action: 'delete' })));
  }, async () => assert.deepEqual(await embedTexts(config()), [[1, 0], [0, 1]]));
});

test('optional key is not retained and provider validation applies before network', async () => {
  await mockedFetch(async (_, options) => {
    assert.equal('Authorization' in options.headers, false);
    return reply(embeddingData());
  }, async () => assert.deepEqual(await embedTexts(config({ apiKey: '' })), [[1, 0], [0, 1]]));
  await mockedFetch(async () => assert.fail('unexpected network'), async () => {
    for (const changes of [
      { baseUrl: 'http://public.example/v1' },
      { baseUrl: 'https://user:password@example.com/v1' },
      { baseUrl: `${baseUrl}?query=1` },
      { baseUrl: `${baseUrl}#fragment` },
      { baseUrl: `${baseUrl}/${key}` },
      { model: key }, { model: '' }, { apiKey: 'bad\r\nheader' },
      { texts: [`contains ${key}`] },
    ]) await assert.rejects(embedTexts(config(changes)), safeError);
  });
  await mockedFetch(async (url) => {
    assert.equal(url, 'http://127.0.0.1:11434/v1/embeddings');
    return reply([{ index: 0, embedding: [1] }]);
  }, async () => assert.deepEqual(await embedTexts(config({ baseUrl: 'http://127.0.0.1:11434/v1/', texts: ['x'] })), [[1]]));
});

test('validates count, text length, encoded request size and cancellation signal before fetch', async () => {
  await mockedFetch(async () => assert.fail('unexpected network'), async () => {
    const invalid = [
      { texts: null }, { texts: [] }, { texts: Array(SEMANTIC_LIMITS.batchSize + 1).fill('a') },
      { texts: [1] }, { texts: [''] }, { texts: [' \n '] },
      { texts: ['a'.repeat(SEMANTIC_LIMITS.textLength + 1)] },
      { texts: Array(SEMANTIC_LIMITS.batchSize).fill('中'.repeat(SEMANTIC_LIMITS.textLength)) },
      { signal: {} },
    ];
    for (const change of invalid) await assert.rejects(embedTexts(config(change)), safeError);
  });
  const maxTexts = Array(SEMANTIC_LIMITS.batchSize).fill('a');
  await mockedFetch(async () => reply(maxTexts.map((_, index) => ({ index, embedding: [1] }))), async () => {
    assert.equal((await embedTexts(config({ texts: maxTexts }))).length, SEMANTIC_LIMITS.batchSize);
  });
  await mockedFetch(async () => reply([{ index: 0, embedding: [1] }]), async () => {
    assert.equal((await embedTexts(config({ texts: ['x'.repeat(SEMANTIC_LIMITS.textLength)] }))).length, 1);
  });
});

test('rejects malformed envelopes, indices, missing or extra data and invalid vectors', async () => {
  const malformed = [
    'not JSON', '{}', '{"data":null}', '{"data":[]}',
    JSON.stringify({ data: [embeddingData()[0]] }),
    JSON.stringify({ data: [...embeddingData(), embeddingData()[0]] }),
    JSON.stringify({ data: [{ index: 0, embedding: [1] }, { index: 0, embedding: [1] }] }),
    JSON.stringify({ data: [{ index: -1, embedding: [1] }, { index: 1, embedding: [1] }] }),
    JSON.stringify({ data: [{ index: 2, embedding: [1] }, { index: 1, embedding: [1] }] }),
    JSON.stringify({ data: [{ index: 0.5, embedding: [1] }, { index: 1, embedding: [1] }] }),
    JSON.stringify({ data: [{ index: '0', embedding: [1] }, { index: 1, embedding: [1] }] }),
    JSON.stringify({ data: [null, { index: 1, embedding: [1] }] }),
    JSON.stringify({ data: [{ index: 0, embedding: 'base64' }, { index: 1, embedding: [1] }] }),
    JSON.stringify({ data: [{ index: 0, embedding: [] }, { index: 1, embedding: [1] }] }),
    JSON.stringify({ data: [{ index: 0, embedding: [0, 0] }, { index: 1, embedding: [1, 0] }] }),
    JSON.stringify({ data: [{ index: 0, embedding: [1, '2'] }, { index: 1, embedding: [1, 0] }] }),
    JSON.stringify({ data: [{ index: 0, embedding: [1, null] }, { index: 1, embedding: [1, 0] }] }),
    '{"data":[{"index":0,"embedding":[1e400]},{"index":1,"embedding":[1]}]}',
    JSON.stringify({ data: [{ index: 0, embedding: [1] }, { index: 1, embedding: [1, 0] }] }),
    JSON.stringify({ data: [{ index: 0, embedding: Array(SEMANTIC_LIMITS.dimensions + 1).fill(1) }, { index: 1, embedding: [1] }] }),
  ];
  for (const text of malformed) {
    await mockedFetch(async () => new Response(text), async () => assert.rejects(embedTexts(config()), safeError));
  }
  const vector = Array(SEMANTIC_LIMITS.dimensions).fill(1);
  await mockedFetch(async () => reply([{ index: 0, embedding: vector }]), async () => {
    assert.equal((await embedTexts(config({ texts: ['x'] })))[0].length, SEMANTIC_LIMITS.dimensions);
  });
});

test('HTTP, network, decoding, malformed and size errors never expose key or URL', async () => {
  const cases = [
    () => { throw new Error(`${key} ${baseUrl}`); },
    () => new Response(`${key} ${baseUrl}`, { status: 401 }),
    () => new Response(`${key} ${baseUrl}`, { status: 403 }),
    () => new Response(`${key} ${baseUrl}`, { status: 404 }),
    () => new Response(`${key} ${baseUrl}`, { status: 429 }),
    () => new Response(`${key} ${baseUrl}`, { status: 500 }),
    () => new Response(`${key} ${baseUrl}`),
    () => new Response(new Uint8Array([0xff])),
    () => new Response('x', { headers: { 'content-length': String(SEMANTIC_LIMITS.responseBytes + 1) } }),
    () => new Response('x'.repeat(SEMANTIC_LIMITS.responseBytes + 1)),
    () => new Response(new ReadableStream({ start(controller) { controller.error(new Error(`${key} ${baseUrl}`)); } })),
  ];
  for (const implementation of cases) {
    await mockedFetch(implementation, async () => assert.rejects(embedTexts(config()), safeError));
  }
  const coded = { 401: 'unauthorized', 403: 'forbidden', 404: 'not-found', 429: 'rate-limit', 500: 'http-error' };
  for (const [status, code] of Object.entries(coded)) {
    await mockedFetch(() => new Response('no', { status: Number(status) }), async () => {
      await assert.rejects(embedTexts(config()), error => error.code === code && !error.message.includes(key));
    });
  }
  await mockedFetch(() => new Response('x', { headers: { 'content-length': String(SEMANTIC_LIMITS.responseBytes + 1) } }), async () => {
    await assert.rejects(embedTexts(config()), /响应过大/);
  });
  await mockedFetch(() => new Response('x'.repeat(SEMANTIC_LIMITS.responseBytes + 1)), async () => {
    await assert.rejects(embedTexts(config()), /响应过大/);
  });
});

test('abort before fetch, during fetch, and during stream read without waiting for providers', async () => {
  const before = new AbortController();
  before.abort();
  await mockedFetch(async () => assert.fail('unexpected network'), async () => {
    await assert.rejects(embedTexts(config({ signal: before.signal })), /已取消/);
  });
  const duringFetch = new AbortController();
  await mockedFetch(() => new Promise(() => {}), async () => {
    const pending = embedTexts(config({ signal: duringFetch.signal }));
    duringFetch.abort();
    await assert.rejects(pending, /已取消/);
  });
  const duringBody = new AbortController();
  let canceled = false;
  const stream = new ReadableStream({ pull() { return new Promise(() => {}); }, cancel() { canceled = true; } });
  await mockedFetch(async () => new Response(stream), async () => {
    const pending = embedTexts(config({ signal: duringBody.signal }));
    setTimeout(() => duringBody.abort(), 5);
    await assert.rejects(pending, /已取消/);
    assert.equal(canceled, true);
  });
});

test('30-second deadline interrupts fetch and response reads with sanitized errors', async () => {
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (callback, delay, ...args) => realSetTimeout(callback, delay === 30_000 ? 5 : delay, ...args);
  try {
    for (const implementation of [
      () => new Promise(() => {}),
      () => new Response(new ReadableStream({ pull() { return new Promise(() => {}); } })),
    ]) {
      await mockedFetch(implementation, async () => {
        await assert.rejects(embedTexts(config()), (error) => /超时/.test(error.message) && safeError(error));
      });
    }
  } finally { globalThis.setTimeout = realSetTimeout; }
});

test('local cosine ranking is normalized, stable, bounded and exposes only index and score', () => {
  const records = [
    { vector: [4, 0], id: 'not-exposed', url: 'https://private.example' },
    { vector: [0, 2], secret: 'not-exposed' },
    { vector: [1, 0] },
    { vector: [-3, 0] },
  ];
  const before = structuredClone(records);
  assert.deepEqual(rankSemantic([2, 0], records, 3), [
    { index: 0, score: 1 }, { index: 2, score: 1 }, { index: 1, score: 0 },
  ]);
  assert.deepEqual(records, before);
  assert.equal(rankSemantic([1, 0], records, 20)[3].score, -1);
  assert.deepEqual(rankSemantic([1], [], 1), []);
  assert.deepEqual(rankSemantic([Number.MIN_VALUE, 0], [{ vector: [Number.MAX_VALUE, 0] }], 1), [{ index: 0, score: 1 }]);
  assert.ok(Math.abs(rankSemantic([1, 1], [{ vector: [1, 0] }], 1)[0].score - 1 / Math.sqrt(2)) < 1e-15);
});

test('ranking rejects invalid, zero, non-finite, sparse or mismatched vectors and invalid limits', () => {
  for (const [query, records, limit] of [
    [[], [], 1], [[0, 0], [], 1], [[NaN], [], 1], [[Infinity], [], 1],
    [Array(2), [], 1], [[1], [{ vector: [0] }], 1], [[1], [{ vector: [NaN] }], 1],
    [[1], [{ vector: [1, 0] }], 1], [[1], [{}], 1], [[1], [null], 1],
    [[1], 'not-array', 1], [[1], [], 0], [[1], [], -1], [[1], [], 1.5], [[1], [], Infinity],
    [Array(SEMANTIC_LIMITS.dimensions + 1).fill(1), [], 1],
  ]) assert.throws(() => rankSemantic(query, records, limit));
});
