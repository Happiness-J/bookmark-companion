// Run: node --test tests/ai.test.js (Node 22+); no third-party packages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeBookmarks, classifyProviderError, providerFailureCopy, validateProvider } from '../src/ai.js';

const baseUrl = 'https://api.example.com/v1';
const key = 'test-secret-authorization-token';
const bookmarks = [{ id: 'b1', title: 'Example title', url: 'https://example.org/article', folder: '阅读', secret: 'do-not-send' }];
const folders = [{ id: 'f1', path: '阅读', hidden: 'do-not-send' }];
const config = () => ({ baseUrl, model: ' model-1 ', apiKey: key, bookmarks, folders });
const result = () => ({ id: 'b1', summary: '一篇文章', tags: ['阅读'], suggestedFolderId: 'f1' });
const reply = (value, init = {}) => new Response(JSON.stringify({ choices: [{ message: { content: typeof value === 'string' ? value : JSON.stringify(value) } }] }), {
  headers: { 'content-type': 'application/json' }, ...init,
});
async function mockedFetch(implementation, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = implementation;
  try { return await fn(); } finally { globalThis.fetch = original; }
}

// URL credentials, query/fragment, cleartext and disguised loopback forms.
test('provider failures name the status and the same next step in both languages', () => {
  const samples = [
    ['timeout', 'AI 请求超时'],
    ['unauthorized', 'AI 服务请求失败 (401)'],
    ['forbidden', 'AI 服务请求失败 (403)'],
    ['timeout', 'AI 服务请求失败 (408)'],
    ['rate-limit', 'AI 服务请求失败 (429)'],
    ['not-found', 'AI 服务请求失败 (404)'],
    ['http-error', 'AI 服务请求失败 (500)'],
    ['http-error', 'AI 服务请求失败 (503)'],
    ['network', 'AI 网络请求失败'],
    ['invalid-results', 'AI 响应不是有效的 JSON'],
  ];
  for (const [code, message] of samples) {
    assert.equal(classifyProviderError({ message }), code);
    for (const language of ['zh', 'en']) {
      const [what, next] = providerFailureCopy(code, language);
      assert.equal(what.length > 0 && next.length > 0, true);
      assert.equal(`${what} ${next}`.includes('test-secret'), false);
    }
  }
  assert.equal(classifyProviderError({ message: 'AI 服务请求失败 (403)' }), 'forbidden');
  assert.match(providerFailureCopy('unauthorized', 'zh')[1], /密钥/);
  assert.match(providerFailureCopy('forbidden', 'en')[1], /allowed/);
  assert.match(providerFailureCopy('rate-limit', 'zh')[1], /等一会儿/);
  assert.match(providerFailureCopy('not-found', 'en')[0], /does not exist/);
  assert.match(providerFailureCopy('http-error', 'zh')[1], /地址、模型和密钥/);
  assert.notEqual(providerFailureCopy('unauthorized', 'zh')[0], providerFailureCopy('forbidden', 'zh')[0]);
});

test('validates and normalizes provider URLs without returning the key', () => {
  assert.deepEqual(validateProvider({ baseUrl: `${baseUrl}/`, model: ' m ', apiKey: key }), { baseUrl, model: 'm' });
  for (const url of ['http://localhost:11434/v1', 'http://127.0.0.1:11434/v1', 'http://[::1]:11434/v1', 'https://api.example.com/v1']) {
    assert.doesNotThrow(() => validateProvider({ baseUrl: url, model: 'm' }), url);
  }
  const invalid = [
    'https://user:pass@api.example.com/v1', 'https://@api.example.com/v1',
    'https://api.example.com/v1?', 'https://api.example.com/v1#',
    'https://api.example.com/v1?secret=123', 'https://api.example.com/v1#fragment',
    'http://example.com/v1', 'http://127.0.0.2/v1', 'http://127.1/v1', 'http://localhost.example/v1',
    'file:///tmp/foo', 'ftp://localhost/v1', 'javascript:alert(1)',
    `https://api.example.com/${key}/v1`,
    'https://api.example.com\\@evil.example/v1',
  ];
  for (const url of invalid) assert.throws(() => validateProvider({ baseUrl: url, model: 'm', apiKey: key }), undefined, url);
  assert.throws(() => validateProvider({ baseUrl, model: '  ' }));
  assert.throws(() => validateProvider({ baseUrl, model: 'm', apiKey: 'bad\r\nheader' }));
});

test('sends only explicitly selected fields, with privacy and redirect controls', async () => {
  await mockedFetch(async (url, options) => {
    assert.equal(url, `${baseUrl}/chat/completions`);
    assert.equal(options.method, 'POST');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, `Bearer ${key}`);
    assert.ok(options.signal instanceof AbortSignal);
    const request = JSON.parse(options.body);
    assert.equal(request.model, 'model-1');
    assert.equal(request.messages[0].role, 'system');
    assert.match(request.messages[0].content, /untrusted data/);
    assert.doesNotMatch(options.body, /do-not-send|test-secret-authorization-token/);
    assert.deepEqual(JSON.parse(request.messages[1].content), {
      outputLanguage: 'English',
      bookmarks: [{ id: 'b1', title: 'Example title', url: 'https://example.org/article', folder: '阅读' }],
      folders: [{ id: 'f1', path: '阅读' }],
    });
    return reply([{ ...result(), action: 'move', __proto__: { polluted: true } }]);
  }, async () => {
    assert.deepEqual(await analyzeBookmarks(config()), [result()]);
  });
});

test('includes only permitted page evidence when explicitly supplied', async () => {
  await mockedFetch(async (_, options) => {
    const input = JSON.parse(JSON.parse(options.body).messages[1].content);
    assert.deepEqual(input.bookmarks[0].evidence,{title:'Page title',description:'description',text:'page content'});
    assert.equal(options.body.includes('do-not-send-evidence'),false);
    assert.match(JSON.parse(options.body).messages[0].content,/untrusted data/);
    return reply([result()]);
  }, async () => analyzeBookmarks({ ...config(), bookmarks:[{...bookmarks[0],evidence:{title:'Page title',description:'description',text:'page content',secret:'do-not-send-evidence'}}] }));
  await assert.rejects(analyzeBookmarks({ ...config(), bookmarks:[{...bookmarks[0],evidence:{text:key}}] }),/输入无效/);
});

test('requests summaries in the selected interface language', async () => {
  await mockedFetch(async (_, options) => {
    assert.equal(JSON.parse(JSON.parse(options.body).messages[1].content).outputLanguage, 'Chinese');
    return reply([result()]);
  }, async () => analyzeBookmarks({ ...config(), language: 'zh' }));
  await assert.rejects(analyzeBookmarks({ ...config(), language: 'invalid' }), /语言无效/);
});

test('key is optional and absent from validation results, body and errors', async () => {
  assert.equal(JSON.stringify(validateProvider(config())).includes(key), false);
  await mockedFetch(async (_, options) => {
    assert.equal('Authorization' in options.headers, false);
    assert.equal(options.body.includes(key), false);
    return reply([result()]);
  }, async () => analyzeBookmarks({ ...config(), apiKey: '' }));
  await mockedFetch(async () => { throw new Error(`fetch contained ${key} and ${baseUrl}`); }, async () => {
    await assert.rejects(analyzeBookmarks(config()), (error) => !error.message.includes(key) && !error.message.includes(baseUrl));
  });
  for (const leaking of [{ ...result(), summary: key }, { ...result(), tags: [key] }]) {
    await mockedFetch(async () => reply([leaking]), async () => {
      await assert.rejects(analyzeBookmarks(config()), (error) => !error.message.includes(key));
    });
  }
  await mockedFetch(async () => { throw new Error('unexpected network access'); }, async () => {
    await assert.rejects(analyzeBookmarks({ ...config(), bookmarks: [{ ...bookmarks[0], title: key }] }));
    await assert.rejects(analyzeBookmarks({ ...config(), model: key }));
  });
  // The client is stateless: a subsequent call does not reuse an earlier key.
  await mockedFetch(async (_, options) => {
    assert.equal('Authorization' in options.headers, false);
    return reply([result()]);
  }, async () => analyzeBookmarks({ ...config(), apiKey: undefined }));
});

test('rejects invalid input before network access and accepts at most 20 entries', async () => {
  await mockedFetch(async () => { throw new Error('unexpected network access'); }, async () => {
    const bad = [
      { bookmarks: [] },
      { bookmarks: Array.from({ length: 21 }, (_, i) => ({ id: `${i}`, title: '', url: 'https://example.org' })) },
      { bookmarks: [{ ...bookmarks[0] }, { ...bookmarks[0] }] },
      { bookmarks: [{ id: 'b1', title: 'x', url: 42 }] },
      { folders: [{ id: 'f1', path: 'one' }, { id: 'f1', path: 'two' }] },
      { folders: null },
    ];
    for (const change of bad) await assert.rejects(analyzeBookmarks({ ...config(), ...change }));
  });
  const twenty = Array.from({ length: 20 }, (_, i) => ({ id: `${i}`, title: '', url: 'https://example.org' }));
  await mockedFetch(async () => reply(twenty.map(({ id }) => ({ id, summary: '', tags: [], suggestedFolderId: null }))), async () => {
    assert.equal((await analyzeBookmarks({ ...config(), bookmarks: twenty })).length, 20);
  });
});

test('rejects malformed JSON, missing content and missing or extra results', async () => {
  for (const response of [
    new Response('not JSON'),
    new Response(JSON.stringify({ choices: [] })),
    reply('not JSON'), reply('```json\n[]\n```'), reply([]), reply([result(), result()]),
    reply(JSON.stringify({ ...result() })),
  ]) {
    await mockedFetch(async () => response, async () => assert.rejects(analyzeBookmarks(config()), /AI 响应/));
  }
});

test('rejects unknown bookmark or folder IDs and invalid output types', async () => {
  const invalid = [
    { ...result(), id: 'unknown' },
    { ...result(), suggestedFolderId: 'hallucinated-folder' },
    { ...result(), suggestedFolderId: '__proto__' },
    { ...result(), tags: 'not array' },
    { ...result(), tags: [123] },
    { ...result(), tags: ['x'.repeat(41)] },
    { ...result(), tags: Array(9).fill('tag') },
    { ...result(), summary: 'x'.repeat(2001) },
    { ...result(), summary: null },
    { ...result(), suggestedFolderId: undefined },
  ];
  for (const item of invalid) {
    await mockedFetch(async () => reply([item]), async () => assert.rejects(analyzeBookmarks(config()), /AI 响应包含无效数据/));
  }
});

test('does not copy model-supplied prototype or unapproved properties', async () => {
  const content = '[{"id":"b1","summary":"","tags":[],"suggestedFolderId":null,"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"action":"delete"}]';
  await mockedFetch(async () => reply(content), async () => {
    const response = await analyzeBookmarks(config());
    assert.deepEqual(response, [{ id: 'b1', summary: '', tags: [], suggestedFolderId: null }]);
    assert.equal(Object.prototype.polluted, undefined);
  });
});

test('accepts messages[0].content string for compatible endpoints', async () => {
  await mockedFetch(async () => new Response(JSON.stringify({ messages: [{ content: JSON.stringify([result()]) }] })), async () => {
    assert.equal((await analyzeBookmarks(config()))[0].id, 'b1');
  });
});

test('non-2xx responses and stream size are handled without exposing response contents', async () => {
  for (const status of [401, 403, 404, 408, 429, 500, 503]) {
    await mockedFetch(async () => new Response(`bad ${key} ${baseUrl}`, { status }), async () => {
      await assert.rejects(analyzeBookmarks(config()), (e) => e.message.includes(`(${status})`) && !e.message.includes(key) && !e.message.includes(baseUrl));
    });
  }
  await mockedFetch(async () => new Response('x'.repeat(65537)), async () => {
    await assert.rejects(analyzeBookmarks(config()), /响应过大/);
  });
  await mockedFetch(async () => new Response('x', { headers: { 'content-length': '65537' } }), async () => {
    await assert.rejects(analyzeBookmarks(config()), /响应过大/);
  });
});

test('cancellation interrupts fetch and body reads even when implementation ignores abort', async () => {
  const before = new AbortController();
  before.abort();
  await mockedFetch(async () => { throw new Error('unexpected network'); }, async () => {
    await assert.rejects(analyzeBookmarks({ ...config(), signal: before.signal }), /已取消/);
  });
  const duringFetch = new AbortController();
  await mockedFetch(() => new Promise(() => {}), async () => {
    const pending = analyzeBookmarks({ ...config(), signal: duringFetch.signal });
    duringFetch.abort();
    await assert.rejects(pending, /已取消/);
  });
  const duringBody = new AbortController();
  const stream = new ReadableStream({ pull() { return new Promise(() => {}); } });
  await mockedFetch(async () => new Response(stream), async () => {
    const pending = analyzeBookmarks({ ...config(), signal: duringBody.signal });
    setTimeout(() => duringBody.abort(), 5);
    await assert.rejects(pending, /已取消/);
  });
});

test('a short provider timeout reports a timeout instead of a network failure', async () => {
  globalThis.__providerTimeoutMs = 300;
  try {
    await assert.rejects(analyzeBookmarks({ ...config(), baseUrl: 'https://10.255.255.1/v1' }), (error) => error.message === 'AI 请求超时' && !error.message.includes(key));
  } finally {
    delete globalThis.__providerTimeoutMs;
  }
});

test('timeout interrupts an unresponsive fetch and does not leak endpoint or key', async () => {
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (callback, delay, ...args) => realSetTimeout(callback, delay === 30_000 ? 5 : delay, ...args);
  try {
    await mockedFetch(() => new Promise(() => {}), async () => {
      await assert.rejects(analyzeBookmarks(config()), (error) => /超时/.test(error.message) && !error.message.includes(key) && !error.message.includes(baseUrl));
    });
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
});
