// Run with Node 22+: node --test tests/page-analysis.test.js
// Real-Chrome interception test: needs playwright-core (devDependency) and a
// Chrome binary; CHROME_PATH / PLAYWRIGHT_CORE_PATH override the auto-detect.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

// Phase 1 item 2: prefer the playwright-core devDependency, then an explicit
// PLAYWRIGHT_CORE_PATH; prefer CHROME_PATH, then a local Chrome install.
const CHROME_CANDIDATES = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'];
function findChromeBinary() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  return CHROME_CANDIDATES.find(path => existsSync(path)) || null;
}
function loadPlaywright() {
  const require = createRequire(import.meta.url);
  try { return require('playwright-core'); } catch { /* fall through to env path */ }
  if (!process.env.PLAYWRIGHT_CORE_PATH) return null;
  try { return require(process.env.PLAYWRIGHT_CORE_PATH); } catch { return null; }
}
const playwright = loadPlaywright();
const chromePath = findChromeBinary();
import { fetchPageEvidence, parsePageHtml } from '../src/page-analysis.js';

const bookmark = { url: 'https://example.com/article?token=private#secret', title: 'Saved title' };
const html = '<!doctype html><html><head><title>Title &amp; Details</title><meta name="description" content="A &quot;description&quot;"><script>alert(1)</script></head><body><nav>MENU</nav><article><h1>Headline</h1><p>Some &lt;useful&gt; content.</p><script>SECRET SCRIPT</script><style>SECRET STYLE</style><form>SECRET FORM<input value="secret"></form><iframe src="https://remote.example/">SECRET FRAME</iframe></article><footer>FOOTER</footer></body></html>';
const response = (body = html, init = {}) => new Response(body, {
  ...init, headers: { 'content-type': 'text/html; charset=utf-8', ...(init.headers || {}) },
});
async function mockedFetch(implementation, run) {
  const original = globalThis.fetch;
  globalThis.fetch = implementation;
  try { return await run(); } finally { globalThis.fetch = original; }
}

test('fetches sanitized URL with privacy controls and extracts bounded text', async () => {
  await mockedFetch(async (url, options) => {
    assert.equal(url, 'https://example.com/article');
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.redirect, 'manual');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.body, undefined);
    assert.equal(options.headers, undefined);
    return response();
  }, async () => {
    const value = await fetchPageEvidence(bookmark);
    assert.deepEqual(Object.keys(value), ['status', 'basis', 'title', 'description', 'text', 'sourceUrl', 'fetchedAt']);
    assert.equal(value.status, 'ok');
    assert.equal(value.basis, 'page-html');
    assert.equal(value.sourceUrl, 'https://example.com/article');
    assert.equal(value.title, 'Title & Details');
    assert.equal(value.description, 'A "description"');
    assert.equal(value.text, 'Headline Some <useful> content.');
    assert.ok(!Number.isNaN(Date.parse(value.fetchedAt)));
    assert.doesNotMatch(JSON.stringify(value), /private|secret|Saved title|MENU|FOOTER|SECRET SCRIPT|SECRET FORM|SECRET STYLE|SECRET FRAME/i);
  });
});

test('does not issue requests for unsupported, local or numeric hosts', async () => {
  let calls = 0;
  await mockedFetch(async () => { calls++; throw new Error('unexpected'); }, async () => {
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'https://user:pass@example.com/x',
      'http://localhost:8080/', 'http://foo.localhost/', 'http://host.local/', 'http://service.internal/',
      'http://service.home.arpa/', 'http://home.arpa/', 'http://server.localdomain/', 'http://router/', 'http://127.0.0.1/',
      'http://0x7f000001/', 'http://[::1]/', 'http://10.0.0.1/', 'http://169.254.169.254/', 'http://192.168.1.2/']) {
      assert.equal((await fetchPageEvidence({ url })).status, 'blocked', url);
    }
    assert.equal((await fetchPageEvidence({ url: 'https://example.com/\nsecret' })).status, 'invalid_input');
    assert.equal((await fetchPageEvidence({})).status, 'invalid_input');
    assert.equal((await fetchPageEvidence(bookmark, { signal: {} })).status, 'invalid_input');
    assert.equal(calls, 0);
  });
});

test('pure parser excludes active, hidden-surface and structural content without a DOM', () => {
  const result = parsePageHtml(html, 'https://example.com/path');
  assert.deepEqual(result, { title: 'Title & Details', description: 'A "description"', text: 'Headline Some <useful> content.' });
  const risky = '<title>Document</title><meta content="fallback" property="og:description"><meta content="real" name="description">' +
    '<p>before</p><header>hidden</header><aside>hidden</aside><template><p>hidden</p></template>' +
    '<svg><script>alert(1)</script><text>hidden</text></svg><textarea>hidden</textarea>' +
    '<iframe src="https://example.com/resource">hidden</iframe><img src="https://example.com/image" onerror="alert(1)">' +
    '<p>after &#65;&#x1f600;</p><!-- hidden -->';
  assert.deepEqual(parsePageHtml(risky, 'https://example.com'), { title: 'Document', description: 'real', text: 'before after A😀' });
  assert.equal(parsePageHtml('<meta property="og:description" content="Fallback">Visible', '').description, 'Fallback');
  assert.equal(parsePageHtml('<p>safe</p><script>malformed secret', '').text, 'safe');
  assert.equal(parsePageHtml('<p>safe</p><!-- malformed secret', '').text, 'safe');
  assert.equal(parsePageHtml('<p>safe</p><form>secret', '').text, 'safe');
  assert.equal(parsePageHtml('<p>safe</p><form><script>"</form>"</script>private form text</form><p>after</p>', '').text, 'safe after');
  assert.equal(parsePageHtml('<p>safe</p><plaintext>secret', '').text, 'safe');
  assert.equal(parsePageHtml('<p title="1 > 0">hello</p>', '').text, 'hello');
  assert.equal(parsePageHtml('<p>&constructor; &toString; &amp;</p>', '').text, '&constructor; &toString; &');
  assert.throws(() => parsePageHtml('x'.repeat(512 * 1024 + 1), ''));
});

test('omits common explicitly hidden page text', () => {
  const page = parsePageHtml('<p>visible</p><div hidden>hidden instruction</div><div style="display:none">invisible</div><div aria-hidden="true">secret</div>','https://example.com/');
  assert.match(page.text,/visible/);
  assert.doesNotMatch(page.text,/hidden instruction|invisible|secret/);
});

test('enforces title, description and body character bounds with parser injection', async () => {
  await mockedFetch(async () => response(), async () => {
    let seen;
    const result = await fetchPageEvidence(bookmark, { parser: (input, source) => {
      seen = { input, source };
      return { title: 't'.repeat(900), description: 'd'.repeat(800), text: 'x'.repeat(7000) };
    } });
    assert.equal(seen.input, html);
    assert.equal(seen.source, 'https://example.com/article');
    assert.equal(result.title.length, 300);
    assert.equal(result.description.length, 500);
    assert.equal(result.text.length, 6000);
  });
  const long = parsePageHtml(`<title>${'t'.repeat(600)}</title><meta name="description" content="${'d'.repeat(600)}"><p>${'x'.repeat(7000)}</p>`, '');
  assert.equal(long.title.length, 300);
  assert.equal(long.description.length, 500);
  assert.equal(long.text.length, 6000);
});

test('distinguishes observed HTTP statuses, redirect and network failure without leaking errors', async () => {
  for (const [code, status, basis] of [[401, 'unauthorized', 'http-401'], [403, 'forbidden', 'http-403'],
    [404, 'not_found', 'http-404'], [410, 'gone', 'http-410'], [500, 'http_error', 'non-success-http']]) {
    await mockedFetch(async () => response('private response', { status: code }), async () => {
      const value = await fetchPageEvidence(bookmark);
      assert.equal(value.status, status);
      assert.equal(value.basis, basis);
      assert.equal(value.text, '');
      assert.doesNotMatch(JSON.stringify(value), /private|secret/);
    });
  }
  for (const redirected of [new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret' } }),
    { type: 'opaqueredirect', status: 0 }, { redirected: true, status: 200 }]) {
    await mockedFetch(async () => redirected, async () => {
      const value = await fetchPageEvidence(bookmark);
      assert.equal(value.status, 'redirect');
      assert.doesNotMatch(JSON.stringify(value), /127\.0\.0\.1|secret|private/);
    });
  }
  await mockedFetch(async () => { throw new Error('secret https://example.com/article?token=private'); }, async () => {
    const value = await fetchPageEvidence(bookmark);
    assert.equal(value.status, 'network_error');
    assert.equal(value.basis, 'network-or-blocked-redirect');
    assert.doesNotMatch(JSON.stringify(value), /secret|private/);
  });
});

test('rejects non-HTML, oversized responses, invalid encodings and malformed streams', async () => {
  await mockedFetch(async () => new Response('text', { headers: { 'content-type': 'text/plain' } }), async () => {
    assert.equal((await fetchPageEvidence(bookmark)).status, 'unsupported_type');
  });
  await mockedFetch(async () => new Response('<p>html</p>'), async () => {
    assert.equal((await fetchPageEvidence(bookmark)).status, 'unsupported_type');
  });
  for (const value of [response('x', { headers: { 'content-length': '524289' } }), response('x'.repeat(524289))]) {
    await mockedFetch(async () => value, async () => assert.equal((await fetchPageEvidence(bookmark)).status, 'too_large'));
  }
  let streamCancelled = false;
  const oversizedStream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(300_000).fill(0x78));
      controller.enqueue(new Uint8Array(300_000).fill(0x78));
    },
    cancel() { streamCancelled = true; },
  });
  await mockedFetch(async () => response(oversizedStream), async () => {
    assert.equal((await fetchPageEvidence(bookmark)).status, 'too_large');
    assert.equal(streamCancelled, true);
  });
  await mockedFetch(async () => response('<p>x</p>', { headers: { 'content-type': 'text/html; charset=no-such-codec' } }), async () => {
    assert.equal((await fetchPageEvidence(bookmark)).status, 'invalid_content');
  });
  await mockedFetch(async () => response(new Uint8Array([0xff])), async () => {
    assert.equal((await fetchPageEvidence(bookmark)).status, 'invalid_content');
  });
  await mockedFetch(async () => ({ status: 200, ok: true, headers: new Headers({ 'content-type': 'text/html' }), body: null }), async () => {
    assert.equal((await fetchPageEvidence(bookmark)).basis, 'body-read-failed');
  });
});

test('supports declared legacy charset and ignores malformed parser outputs', async () => {
  await mockedFetch(async () => response(new Uint8Array([0x3c, 0x70, 0x3e, 0xe9, 0x3c, 0x2f, 0x70, 0x3e]), {
    headers: { 'content-type': 'text/html; charset=windows-1252' },
  }), async () => assert.equal((await fetchPageEvidence(bookmark)).text, 'é'));
  for (const parser of [() => { throw new Error('private'); }, () => ({ title: null, text: 'x', description: '' })]) {
    await mockedFetch(async () => response(), async () => {
      const value = await fetchPageEvidence(bookmark, { parser });
      assert.equal(value.status, 'parse_error');
      assert.doesNotMatch(JSON.stringify(value), /private/);
    });
  }
});

test('caller cancellation interrupts fetch and streaming, including uncooperative mocks', async () => {
  const before = new AbortController();
  before.abort();
  let calls = 0;
  await mockedFetch(async () => { calls++; return response(); }, async () => {
    assert.equal((await fetchPageEvidence(bookmark, { signal: before.signal })).status, 'cancelled');
    assert.equal(calls, 0);
  });
  const fetchController = new AbortController();
  await mockedFetch(() => new Promise(() => {}), async () => {
    const pending = fetchPageEvidence(bookmark, { signal: fetchController.signal });
    fetchController.abort();
    assert.equal((await pending).status, 'cancelled');
  });
  let cancelled = false;
  const bodyController = new AbortController();
  const stream = new ReadableStream({ pull() { return new Promise(() => {}); }, cancel() { cancelled = true; } });
  await mockedFetch(async () => response(stream), async () => {
    const pending = fetchPageEvidence(bookmark, { signal: bodyController.signal });
    setTimeout(() => bodyController.abort(), 5);
    assert.equal((await pending).status, 'cancelled');
    assert.equal(cancelled, true);
  });
});

test('timeout interrupts fetch and body reads without exposing underlying error text', async () => {
  const original = globalThis.setTimeout;
  globalThis.setTimeout = (callback, delay, ...args) => original(callback, delay === 15_000 ? 5 : delay, ...args);
  try {
    for (const impl of [() => new Promise(() => {}), async () => response(new ReadableStream({ pull() { return new Promise(() => {}); } }))]) {
      await mockedFetch(impl, async () => {
        const value = await fetchPageEvidence(bookmark);
        assert.equal(value.status, 'timeout');
        assert.equal(value.basis, 'request-timeout');
        assert.doesNotMatch(JSON.stringify(value), /secret|private/);
      });
    }
  } finally { globalThis.setTimeout = original; }
});

test('real Chrome manual redirects and HTML extraction do not request redirect target or embedded resources', {
  skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required (npm install; CHROME_PATH / PLAYWRIGHT_CORE_PATH override)', timeout: 30_000,
}, async () => {
  const { chromium } = playwright;
  const moduleCode = await readFile(new URL('../src/page-analysis.js', import.meta.url), 'utf8');
  const coreCode = await readFile(new URL('../src/core.js', import.meta.url), 'utf8');
  const seen = [];
  const browser = await chromium.launch({ executablePath: chromePath, headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run'] });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', async route => {
      const url = route.request().url();
      seen.push(url);
      if (url === 'https://public.example/') return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>test</title>' });
      if (url === 'https://public.example/page-analysis.js') return route.fulfill({ status: 200, contentType: 'text/javascript', body: moduleCode });
      if (url === 'https://public.example/core.js') return route.fulfill({ status: 200, contentType: 'text/javascript', body: coreCode });
      if (url === 'https://public.example/redirect') return route.fulfill({ status: 302, headers: { location: 'http://127.0.0.1:18080/secret' }, body: '' });
      if (url === 'https://public.example/content') return route.fulfill({ status: 200, contentType: 'text/html', body:
        '<title>ok</title><p>content</p><img src="http://127.0.0.1:18080/image"><iframe src="http://127.0.0.1:18080/frame"></iframe><script>fetch("http://127.0.0.1:18080/script")</script>' });
      return route.abort(); // Never let any unrecognized page request reach a real network.
    });
    const page = await context.newPage();
    await page.goto('https://public.example/');
    const values = await page.evaluate(async () => {
      const { fetchPageEvidence } = await import('/page-analysis.js');
      return [await fetchPageEvidence({ url: 'https://public.example/redirect' }), await fetchPageEvidence({ url: 'https://public.example/content' })];
    });
    assert.equal(values[0].status, 'redirect');
    assert.equal(values[1].status, 'ok');
    assert.equal(values[1].text, 'content');
    assert.equal(seen.filter(url => url.includes('127.0.0.1')).length, 0, `unexpected requests: ${seen.join(', ')}`);
    await context.close();
  } finally { await browser.close(); }
});
