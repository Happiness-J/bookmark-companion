import test from 'node:test';
import assert from 'node:assert/strict';
import { checkLink, suggestReview, markForRecheck, clearRecheckFlag, isMarkedForRecheck, emptyHealthCounts, tallyHealthCheck, healthCheckOutcome, describeHealthCheck, summarizeHealthResults, filterHealthResults, readableHealthCheck, healthFilterKey, healthOutcomeSentence, healthProgressLine, healthResumeLine, healthRunPlan, markStoppedHealthItems, reattachHealthCheck, healthTallyLine, HEALTH_CHECK_CONCURRENCY, HEALTH_CHECK_LIMIT, HEALTH_DELETE_LIMIT } from '../src/link-health.js';

const DAY = 86_400_000;
const extensionLocation = { protocol: 'chrome-extension:', hostname: 'testextension' };
const extensionChrome = { runtime: { id: 'testextension' } };

function setGlobal(t, name, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, name, original);
    else delete globalThis[name];
  });
}

function extension(t, fetchImpl) {
  setGlobal(t, 'location', extensionLocation);
  setGlobal(t, 'chrome', extensionChrome);
  setGlobal(t, 'fetch', fetchImpl);
}

function reply(status, type = 'basic', extra = {}) {
  return { status, type, redirected: false, ...extra };
}

function noFetch() {
  throw new Error('fetch must not be called');
}

test('makes exactly one sanitized unauthenticated HEAD without following redirects', async t => {
  const calls = [];
  extension(t, async (...args) => { calls.push(args); return reply(200); });
  const result = await checkLink({ url: 'https://EXAMPLE.org:443/path/to/page?token=secret#section' });
  assert.equal(calls.length, 1);
  const [url, options] = calls[0];
  assert.equal(url, 'https://example.org/path/to/page');
  assert.equal(options.method, 'HEAD');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.redirect, 'manual');
  assert.equal(options.cache, 'no-store');
  assert.equal(options.referrer, '');
  assert.equal(options.referrerPolicy, 'no-referrer');
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(result.status, 'online');
  assert.equal(result.httpStatus, 200);
  assert.equal(result.lastSuccessAt, result.checkedAt);
  assert.equal(result.consecutiveFailures, 0);
  assert.deepEqual(result.checked, [{ status: 'online', httpStatus: 200, checkedAt: result.checkedAt }]);
});

test('classifies visible HTTP responses conservatively', async t => {
  let response;
  extension(t, async () => response);
  const cases = [
    [200, 'online'], [204, 'online'], [301, 'redirect'], [302, 'redirect'], [304, 'uncertain'],
    [401, 'auth'], [407, 'auth'], [403, 'blocked'], [429, 'blocked'], [451, 'blocked'],
    [404, 'not-found'], [410, 'gone'], [405, 'uncertain'], [500, 'uncertain']
  ];
  for (const [code, expected] of cases) {
    response = reply(code);
    const result = await checkLink({ url: 'https://example.com/' });
    assert.equal(result.status, expected, `HTTP ${code}`);
    assert.equal(result.httpStatus, code);
    assert.equal(result.checked.length, 1);
  }
});

test('opaque responses and a reported followed redirect cannot become online', async t => {
  let response;
  extension(t, async () => response);
  response = reply(0, 'opaqueredirect');
  const redirect = await checkLink({ url: 'https://example.com/' });
  assert.equal(redirect.status, 'redirect');
  assert.equal(redirect.httpStatus, undefined);
  for (response of [reply(0, 'opaque'), reply(0), reply(200, 'basic', { redirected: true })]) {
    const result = await checkLink({ url: 'https://example.com/' });
    assert.equal(result.status, 'uncertain');
    assert.equal(result.httpStatus, undefined);
  }
});

test('skips missing, unsafe and local URLs without making any requests', async t => {
  extension(t, noFetch);
  for (const bookmark of [
    null, {}, { url: '' }, { url: 2 }, { url: 'not a URL' },
    { url: 'file:///etc/passwd' }, { url: 'javascript:alert(1)' },
    { url: 'https://user:password@example.com/' }, { url: 'http://localhost:3000/' },
    { url: 'http://service.localhost/' }, { url: 'http://service.local/' },
    { url: 'http://service.internal/' }, { url: 'http://service.lan/' },
    { url: 'http://service.home/' }, { url: 'http://service.corp/' },
    { url: 'http://service.test/' }, { url: 'http://service.invalid/' },
    { url: 'http://intranet/' }, { url: 'http://127.0.0.1/' },
    { url: 'http://10.0.0.1/' }, { url: 'http://169.254.169.254/' },
    { url: 'http://192.168.1.2/' }, { url: 'http://2130706433/' },
    { url: 'http://[::1]/' }, { url: 'http://[fd00::1]/' }
  ]) {
    const result = await checkLink(bookmark);
    assert.equal(result.status, 'skipped', JSON.stringify(bookmark));
    assert.equal(result.reason, 'unsupported-or-local');
    assert.deepEqual(result.checked, []);
  }
});

test('never sends requests from a regular web page or an unrelated extension', async t => {
  setGlobal(t, 'fetch', noFetch);
  setGlobal(t, 'chrome', extensionChrome);
  setGlobal(t, 'location', { protocol: 'https:', hostname: 'example.com' });
  let result = await checkLink({ url: 'http://private.example.com/' });
  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'untrusted-context');
  globalThis.location = { protocol: 'chrome-extension:', hostname: 'otherextension' };
  result = await checkLink({ url: 'http://example.com/' });
  assert.equal(result.reason, 'untrusted-context');
});

test('pre-abort and in-flight abort do not count as failed observations', async t => {
  let calls = 0;
  extension(t, (_url, options) => {
    calls++;
    return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  });
  const history = { lastSuccessAt: 1, consecutiveFailures: 2, checked: [{ status: 'not-found', checkedAt: 2, httpStatus: 404 }] };
  const before = structuredClone(history);
  const controller = new AbortController();
  controller.abort();
  const pre = await checkLink({ url: 'https://example.com/' }, { signal: controller.signal, history });
  assert.equal(calls, 0);
  assert.equal(pre.reason, 'aborted');
  assert.deepEqual(pre.checked, history.checked);
  assert.equal(pre.consecutiveFailures, 2);
  assert.equal(pre.lastSuccessAt, 1);

  const active = new AbortController();
  const pending = checkLink({ url: 'https://example.com/' }, { signal: active.signal, history });
  assert.equal(calls, 1);
  active.abort();
  const stopped = await pending;
  assert.equal(stopped.status, 'skipped');
  assert.equal(stopped.reason, 'aborted');
  assert.deepEqual(stopped.checked, history.checked);
  assert.equal(stopped.consecutiveFailures, 2);
  assert.deepEqual(history, before);
});

test('timeout aborts the single request after 12 seconds and records a transient failure', async t => {
  let delay;
  let abortObserved = false;
  let calls = 0;
  const clearCalls = [];
  setGlobal(t, 'setTimeout', (callback, ms) => { delay = ms; queueMicrotask(callback); return 123; });
  setGlobal(t, 'clearTimeout', id => clearCalls.push(id));
  extension(t, (_url, options) => {
    calls++;
    return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => {
      abortObserved = true;
      reject(new Error('aborted'));
    }, { once: true }));
  });
  const result = await checkLink({ url: 'https://example.com/' });
  assert.equal(delay, 12_000);
  assert.equal(calls, 1);
  assert.equal(abortObserved, true);
  assert.deepEqual(clearCalls, [123]);
  assert.equal(result.status, 'unreachable');
  assert.equal(result.reason, 'timeout');
  assert.equal(result.consecutiveFailures, 1);
  assert.equal(result.checked.length, 1);
});

test('a rejected fetch after permission is a connection failure, not an uncertain page', async t => {
  extension(t, async () => { throw new TypeError('Failed to fetch'); });
  const result = await checkLink({ url: 'https://example.com/' });
  assert.equal(result.status, 'unreachable');
  assert.equal(result.reason, 'network');
  assert.equal(result.consecutiveFailures, 1);
  assert.equal(suggestReview(result), null);
  const plain = describeHealthCheck(result, 'zh');
  assert.equal(plain.label, '打不开');
  assert.match(plain.why, /连不上/);
  assert.match(plain.why, /再试一次/);
});

test('timeout and cancellation complete even if fetch ignores abort', async t => {
  let fireTimeout;
  let calls = 0;
  setGlobal(t, 'setTimeout', callback => { fireTimeout = callback; return 123; });
  setGlobal(t, 'clearTimeout', () => {});
  extension(t, () => { calls++; return new Promise(() => {}); });
  const timeout = checkLink({ url: 'https://example.com/' });
  fireTimeout();
  assert.equal((await timeout).reason, 'timeout');
  const controller = new AbortController();
  const cancelled = checkLink({ url: 'https://example.com/' }, { signal: controller.signal });
  controller.abort();
  assert.equal((await cancelled).reason, 'aborted');
  assert.equal(calls, 2);
});

test('tracks last success and consecutive failures without mutating previous results', async t => {
  let status = 404;
  extension(t, async () => reply(status));
  const previous = { lastSuccessAt: 100, consecutiveFailures: 2, checked: [{ status: 'online', checkedAt: 100, httpStatus: 200 }] };
  const snapshot = structuredClone(previous);
  const first = await checkLink({ url: 'https://example.com/' }, { history: previous });
  assert.equal(first.lastSuccessAt, 100);
  assert.equal(first.consecutiveFailures, 3);
  assert.equal(first.checked.length, 2);
  assert.deepEqual(previous, snapshot);
  status = 401;
  const auth = await checkLink({ url: 'https://example.com/' }, { history: first });
  assert.equal(auth.status, 'auth');
  assert.equal(auth.consecutiveFailures, 0);
  assert.equal(auth.lastSuccessAt, 100);
  status = 200;
  const success = await checkLink({ url: 'https://example.com/' }, { history: auth });
  assert.equal(success.consecutiveFailures, 0);
  assert.equal(success.lastSuccessAt, success.checkedAt);
  assert.equal(success.checked.length, 4);
});

test('review needs missing responses on at least three distinct dates since last success', () => {
  const start = Date.UTC(2026, 0, 1);
  const observation = (days, status = 'not-found') => ({ checkedAt: start + days * DAY, status });
  assert.equal(suggestReview({ checked: [observation(0), observation(0), observation(1)] }), null);
  assert.equal(suggestReview({ checked: [observation(0), observation(1), observation(2, 'gone')] }), 'review');
  assert.equal(suggestReview({ lastSuccessAt: start + DAY, checked: [observation(0), observation(1), observation(2)] }), null);
  assert.equal(suggestReview({ checked: [observation(0, 'unreachable'), observation(1, 'unreachable'), observation(2, 'unreachable')] }), null);
  assert.equal(suggestReview({ checked: [observation(0, 'auth'), observation(1, 'blocked'), observation(2, 'uncertain')] }), null);
  for (const status of ['auth', 'blocked', 'redirect', 'uncertain', 'unreachable', 'online']) {
    assert.equal(suggestReview({ checked: [observation(0), observation(1), observation(2), observation(3, status)] }), null, status);
  }
  assert.equal(suggestReview({ checked: [{ status: 'not-found', checkedAt: Infinity }, null] }), null);
});

test('bounds stored checks and cleans malformed history', async t => {
  extension(t, async () => reply(200));
  const checks = Array.from({ length: 45 }, (_, i) => ({ status: 'not-found', checkedAt: i, httpStatus: 404, ignored: 'value' }));
  const result = await checkLink({ url: 'https://example.com/' }, {
    history: { checked: [...checks, null, { status: 'invalid', checkedAt: 1 }], consecutiveFailures: -1 }
  });
  assert.equal(result.checked.length, 30);
  assert.deepEqual(result.checked[0], { status: 'not-found', checkedAt: 16, httpStatus: 404 });
  assert.equal(result.checked.at(-1).status, 'online');
  assert.equal(result.consecutiveFailures, 0);
});

test('dead links can be marked for recheck and unmarked; other states cannot', async t => {
  let status = 404;
  extension(t, async () => reply(status));
  const dead = await checkLink({ url: 'https://example.com/' });
  assert.equal(isMarkedForRecheck(dead), false);
  const flagged = markForRecheck(dead);
  assert.equal(isMarkedForRecheck(flagged), true);
  assert.equal(typeof flagged.reviewFlaggedAt, 'number');
  assert.equal(flagged.checked.length, dead.checked.length);
  assert.equal(flagged.consecutiveFailures, dead.consecutiveFailures);
  // Marking again keeps the original flag time instead of moving it.
  assert.equal(markForRecheck(flagged).reviewFlaggedAt, flagged.reviewFlaggedAt);
  assert.equal(isMarkedForRecheck(clearRecheckFlag(flagged)), false);
  assert.equal(clearRecheckFlag(flagged).reviewFlaggedAt, null);
  // Clearing an unflagged history is a no-op, not an error.
  assert.equal(clearRecheckFlag(dead).reviewFlaggedAt, null);

  status = 200;
  const online = await checkLink({ url: 'https://example.com/' });
  assert.throws(() => markForRecheck(online), /只能标记死链为待复查/);
  assert.throws(() => markForRecheck({ checked: [] }), /只能标记死链为待复查/);
  assert.throws(() => markForRecheck(null), /只能标记死链为待复查/);
  status = 401;
  const auth = await checkLink({ url: 'https://example.com/' });
  assert.throws(() => markForRecheck(auth), /只能标记死链为待复查/);
});

test('the recheck flag survives later failures and skipped checks but clears when the link answers', async t => {
  let status = 410;
  extension(t, async () => reply(status));
  const dead = await checkLink({ url: 'https://example.com/' });
  const flagged = markForRecheck(dead);
  const stillDead = await checkLink({ url: 'https://example.com/' }, { history: flagged });
  assert.equal(stillDead.status, 'gone');
  assert.equal(isMarkedForRecheck(stillDead), true);
  assert.equal(stillDead.reviewFlaggedAt, flagged.reviewFlaggedAt);
  // A check that never runs (untrusted context) leaves the flag untouched.
  setGlobal(t, 'location', { protocol: 'https:', hostname: 'example.com' });
  const skipped = await checkLink({ url: 'https://example.com/' }, { history: stillDead });
  assert.equal(skipped.status, 'skipped');
  assert.equal(isMarkedForRecheck(skipped), true);
  setGlobal(t, 'location', extensionLocation);
  status = 200;
  const back = await checkLink({ url: 'https://example.com/' }, { history: skipped });
  assert.equal(back.status, 'online');
  assert.equal(isMarkedForRecheck(back), false);
  assert.equal(back.reviewFlaggedAt, null);
});

test('malformed recheck flags are dropped instead of trusted', () => {
  for (const history of [
    { checked: [{ status: 'not-found', checkedAt: 1 }], reviewFlaggedAt: 'soon' },
    { checked: [{ status: 'not-found', checkedAt: 1 }], reviewFlaggedAt: -5 },
    { checked: [{ status: 'not-found', checkedAt: 1 }], reviewFlaggedAt: Infinity },
  ]) {
    assert.equal(isMarkedForRecheck(history), false);
    const flagged = markForRecheck(history);
    assert.ok(Number.isFinite(flagged.reviewFlaggedAt));
    assert.ok(flagged.reviewFlaggedAt >= 0);
  }
});

test('non-failure outcomes reset the failure streak instead of extending it', async t => {
  let status = 404;
  extension(t, async () => reply(status));
  const dead = await checkLink({ url: 'https://example.com/' });
  assert.equal(dead.consecutiveFailures, 1);
  for (const [code, expected] of [[403, 'blocked'], [301, 'redirect'], [500, 'uncertain']]) {
    status = code;
    const result = await checkLink({ url: 'https://example.com/' }, { history: dead });
    assert.equal(result.status, expected, `HTTP ${code}`);
    assert.equal(result.consecutiveFailures, 0, `HTTP ${code} must reset the streak`);
  }
  status = 404;
  const deadAgain = await checkLink({ url: 'https://example.com/' }, { history: dead });
  assert.equal(deadAgain.consecutiveFailures, 2);
});

test('classifies the remaining visible HTTP bands without guessing', async t => {
  let response;
  extension(t, async () => response);
  const cases = [
    [201, 'online'], [300, 'redirect'], [303, 'redirect'], [307, 'redirect'], [308, 'redirect'],
    [100, 'uncertain'], [101, 'uncertain'], [418, 'uncertain'], [502, 'uncertain']
  ];
  for (const [code, expected] of cases) {
    response = reply(code);
    const result = await checkLink({ url: 'https://example.com/' });
    assert.equal(result.status, expected, `HTTP ${code}`);
    assert.equal(result.httpStatus, code);
  }
});

test('unreachable links can be marked for recheck and the flag keeps the latest observation', () => {
  const flagged = markForRecheck({ checked: [{ status: 'gone', checkedAt: 1, httpStatus: 410 }], consecutiveFailures: 2 });
  assert.equal(flagged.status, 'gone');
  assert.equal(flagged.httpStatus, 410);
  assert.equal(flagged.consecutiveFailures, 2);
  assert.equal(isMarkedForRecheck(flagged), true);
  const timeoutFlagged = markForRecheck({ checked: [{ status: 'unreachable', checkedAt: 1 }] });
  assert.equal(timeoutFlagged.status, 'unreachable');
  assert.equal(isMarkedForRecheck(timeoutFlagged), true);
});

test('last success is recovered from the latest online check when the stored value is missing', async t => {
  extension(t, async () => reply(404));
  const history = { checked: [
    { status: 'online', checkedAt: 50, httpStatus: 200 },
    { status: 'not-found', checkedAt: 60, httpStatus: 404 }
  ] };
  const result = await checkLink({ url: 'https://example.com/' }, { history });
  assert.equal(result.lastSuccessAt, 50);
  assert.equal(result.consecutiveFailures, 1);
  const invalid = await checkLink({ url: 'https://example.com/' }, {
    history: { ...history, lastSuccessAt: -1, consecutiveFailures: 'three' }
  });
  assert.equal(invalid.lastSuccessAt, 50);
  assert.equal(invalid.consecutiveFailures, 1);
});

test('clearing the recheck flag keeps the observations and the failure streak', () => {
  const history = { lastSuccessAt: null, consecutiveFailures: 2,
    checked: [{ status: 'not-found', checkedAt: 1, httpStatus: 404 }] };
  const flagged = markForRecheck(history);
  const cleared = clearRecheckFlag(flagged);
  assert.equal(cleared.reviewFlaggedAt, null);
  assert.deepEqual(cleared.checked, history.checked);
  assert.equal(cleared.consecutiveFailures, 2);
  assert.equal(isMarkedForRecheck(cleared), false);
});

test('review counts only failures after the last success, even across many dates', () => {
  const start = Date.UTC(2026, 0, 1);
  const observation = days => ({ checkedAt: start + days * DAY, status: 'not-found' });
  const checks = [observation(0), observation(1), observation(2), observation(3), observation(4)];
  assert.equal(suggestReview({ lastSuccessAt: start + 4 * DAY, checked: checks }), null);
  assert.equal(suggestReview({ lastSuccessAt: start + 2 * DAY, checked: checks }), null);
  assert.equal(suggestReview({ lastSuccessAt: start + DAY, checked: checks }), 'review');
  assert.equal(suggestReview({ lastSuccessAt: start + DAY, checked: [observation(0), observation(1), observation(2)] }), null);
});

test('finish line counts a skipped bookmark once, and not as looked', () => {
  const bookmarks = [
    { id: 'http', url: 'https://example.com/a', result: { status: 'online', httpStatus: 200 } },
    { id: 'missing', url: 'https://example.com/missing', result: { status: 'not-found', httpStatus: 404 } },
    { id: 'local', url: 'http://127.0.0.1/', result: { status: 'skipped', reason: 'unsupported-or-local' } },
    { id: 'chrome', url: 'chrome://bookmarks/', result: { status: 'skipped', reason: 'unsupported-or-local' } },
    { id: 'ruled', url: 'https://example.com/ruled', guard: 'LIVE_NO_CHECK' },
    { id: 'changed', url: 'https://example.com/changed', guard: 'LIVE_BOOKMARK_CHANGED' },
    { id: 'unsure', url: 'https://example.com/login', result: { status: 'auth', httpStatus: 401 } }
  ];
  let counts = emptyHealthCounts();
  const lookedIds = [];
  for (const bookmark of bookmarks) {
    if (bookmark.guard) {
      counts = tallyHealthCheck(counts, bookmark.guard === 'LIVE_NO_CHECK' ? 'skipped' : 'failed');
      continue;
    }
    const outcome = healthCheckOutcome(bookmark.result);
    counts = tallyHealthCheck(counts, outcome);
    if (outcome === 'looked') lookedIds.push(bookmark.id);
  }
  assert.deepEqual(counts, { looked: 3, skipped: 3, failed: 1 });
  assert.equal(counts.looked + counts.skipped + counts.failed, bookmarks.length);
  assert.deepEqual(lookedIds, ['http', 'missing', 'unsure']);
  assert.equal(healthCheckOutcome({ status: 'skipped', reason: 'unsupported-or-local' }), 'skipped');
  assert.equal(healthCheckOutcome({ status: 'unreachable', reason: 'timeout' }), 'looked');
  assert.equal(healthCheckOutcome({ status: 'unreachable', reason: 'network' }), 'looked');
  assert.equal(healthCheckOutcome({ status: 'skipped', reason: 'aborted' }), 'skipped');
  const stopped = tallyHealthCheck(tallyHealthCheck(emptyHealthCounts(), 'looked'), 'skipped');
  assert.deepEqual(stopped, { looked: 1, skipped: 1, failed: 0 });
  assert.notEqual(stopped.looked, 2);
});

test('a stopped run keeps finished results and names what was not checked', () => {
  const bookmarks = [
    { id: 'ok' },
    { id: 'slow' },
    { id: 'wait' },
    { id: 'old' }
  ];
  const checks = {
    ok: { status: 'online', httpStatus: 200 },
    slow: { status: 'unreachable', reason: 'timeout' },
    wait: { status: 'not-checked', reason: 'stopped' },
    old: { status: 'redirect' }
  };
  const summary = summarizeHealthResults(bookmarks, checks);
  assert.deepEqual(summary, { total: 4, shown: 4, ok: 1, failed: 1, review: 0, redirect: 1, skipped: 0, notChecked: 1 });
  assert.deepEqual(filterHealthResults(bookmarks, checks, 'redirect').map(item => item.id), ['old']);
  assert.deepEqual(filterHealthResults(bookmarks, checks, 'failed').map(item => item.id), ['slow']);
  assert.deepEqual(filterHealthResults(bookmarks, checks, 'not-checked').map(item => item.id), ['wait']);
  assert.equal(filterHealthResults(bookmarks, checks, 'all').length, summary.total);
  const broken = { ...checks, bad: 'not-a-check', empty: {} };
  const withBad = summarizeHealthResults([...bookmarks, { id: 'bad' }, { id: 'empty' }], broken);
  assert.equal(withBad.total, 4);
  assert.equal(readableHealthCheck('not-a-check'), false);
  assert.equal(readableHealthCheck({}), false);
  assert.deepEqual(filterHealthResults([...bookmarks, { id: 'bad' }], broken, 'all').map(item => item.id), ['ok', 'slow', 'wait', 'old']);
  const timeout = describeHealthCheck(checks.slow, 'zh');
  assert.equal(timeout.label, '打不开');
  assert.match(timeout.why, /等了太久/);
  assert.match(timeout.why, /再试一次/);
  assert.match(describeHealthCheck(checks.wait, 'en').why, /stopped before this one/);
  const plan = healthRunPlan(HEALTH_CHECK_LIMIT + 40);
  assert.equal(plan.planned, HEALTH_CHECK_LIMIT);
  assert.equal(plan.beyondLimit, 40);
  const line = healthProgressLine({ language: 'zh', handled: 2, planned: 4, looked: 1, skipped: 0, failed: 1, notChecked: 2, stopped: true });
  assert.match(line, /检查已停下/);
  assert.match(line, /已处理 2 \/ 4/);
  assert.doesNotMatch(line, /已查 2/);
  assert.match(line, /还有 2 条这次没查到/);
  assert.match(line, /这次检查没有删除书签/);
  assert.match(healthProgressLine({ language: 'en', looked: 500, skipped: 0, failed: 0, beyondLimit: 40, stopped: false }), /not queued/);
  assert.match(healthOutcomeSentence(12, 0, 0, 'zh'), /都有回应/);
  assert.match(healthOutcomeSentence(12, 0, 0, 'en'), /every one answered/);
  assert.match(healthOutcomeSentence(1, 0, 0, 'en'), /Looked at 1 bookmark, and it answered/);
  assert.equal(/1 bookmarks/.test(healthOutcomeSentence(1, 0, 0, 'en')), false);
  assert.match(healthOutcomeSentence(1, 0, 0, 'en', 1), /1 bookmark, and it did not open/);
  assert.match(healthOutcomeSentence(0, 0, 1, 'en'), /Could not check 1 bookmark, and it did not finish/);
  assert.match(healthOutcomeSentence(1, 1, 0, 'en'), /Looked at 1 bookmark, skipped 1 bookmark/);
  assert.match(healthProgressLine({ language: 'en', looked: 1, skipped: 0, failed: 0, notChecked: 1, stopped: true }), /1 bookmark was not checked this time/);
  assert.match(healthProgressLine({ language: 'en', looked: 1, skipped: 0, failed: 0, beyondLimit: 1, stopped: false }), /1 bookmark was not queued this time/);
  assert.match(healthProgressLine({ language: 'zh', handled: 2, planned: 500, looked: 2, skipped: 0, failed: 0, scopeTotal: 1200 }), /这次范围一共 1200 条/);
  assert.match(healthProgressLine({ language: 'en', handled: 2, planned: 500, looked: 2, skipped: 0, failed: 0, scopeTotal: 1200 }), /This scope has 1200 bookmarks/);
  assert.match(healthProgressLine({ language: 'zh', looked: 1, skipped: 0, failed: 0, notChecked: 2, stopped: true }), /重新检查这个范围/);
  assert.match(healthProgressLine({ language: 'en', looked: 1, skipped: 0, failed: 0, notChecked: 2, stopped: true }), /starts this scope over/);
  const elsewhere = healthProgressLine({ language: 'en', handled: 4, planned: 5, looked: 4, skipped: 0, failed: 0, inFlight: 1, scopeTotal: 5, scopeName: 'Shelf' });
  assert.match(elsewhere, /This line is for “Shelf”/);
  assert.match(elsewhere, /That scope has 5 bookmarks/);
  assert.doesNotMatch(elsewhere, /This scope has/);
  const elsewhereZh = healthProgressLine({ language: 'zh', handled: 4, planned: 5, looked: 4, skipped: 0, failed: 0, inFlight: 1, scopeTotal: 5, scopeName: 'Shelf' });
  assert.match(elsewhereZh, /这句是「Shelf」的检查/);
  assert.match(elsewhereZh, /那次范围一共 5 条/);
  assert.doesNotMatch(elsewhereZh, /这次范围一共/);
  assert.match(healthProgressLine({ language: 'zh', handled: 4, planned: 5, looked: 4, skipped: 0, failed: 0, scopeName: 'Shelf', stopped: true }), /这句是「Shelf」的检查/);
  assert.doesNotMatch(healthProgressLine({ language: 'en', handled: 1, planned: 1, looked: 1, stopped: false }), /This line is for/);
  assert.match(healthTallyLine({ total: 1200 }, 40, 'zh'), /一共 1200 条/);
  assert.match(healthTallyLine({ total: 1200 }, 40, 'zh'), /这个筛选 40 条/);
  assert.match(healthTallyLine({ total: 1 }, 1, 'en'), /1 result/);
  assert.equal(HEALTH_DELETE_LIMIT, 50);

  assert.match(healthOutcomeSentence(12, 0, 0, 'zh', 12), /都没有打开/);
  assert.match(healthOutcomeSentence(12, 0, 0, 'en', 12), /none of them opened/);
  assert.match(healthOutcomeSentence(0, 0, 4, 'zh'), /一条都没有查完/);
  assert.match(healthOutcomeSentence(0, 0, 4, 'en'), /none of them finished/);
  assert.equal((healthOutcomeSentence(12, 0, 0, 'en').match(/\./g) || []).length, 0);
  const moving = healthProgressLine({ language: 'en', handled: 8, planned: 12, looked: 6, skipped: 1, failed: 1, inFlight: 3 });
  assert.match(moving, /Checking 8 \/ 12/);
  assert.match(moving, /3 are still waiting/);
  assert.match(healthProgressLine({ language: 'en', handled: 1, planned: 2, looked: 1, skipped: 0, failed: 0, inFlight: 1 }), /1 is still waiting/);
  assert.match(healthProgressLine({ language: 'zh', handled: 1, planned: 2, looked: 1, skipped: 0, failed: 0, inFlight: 0 }), /没有正在等回应的/);
  assert.match(healthProgressLine({ language: 'en', handled: 1, planned: 2, looked: 1, skipped: 0, failed: 0, inFlight: 0 }), /No bookmark is waiting/);
  assert.doesNotMatch(moving, /Checking 3 \/ 12/);
  assert.match(healthResumeLine(7, 'zh'), /不会接着上次没查完的请求/);
  assert.match(healthResumeLine(7, 'en'), /does not continue the requests/);
  assert.match(healthResumeLine(1, 'en'), /1 bookmark was not checked this time/);
  assert.doesNotMatch(healthResumeLine(1, 'en'), /1 were not checked/);
  assert.equal(healthResumeLine(0, 'en'), '');
  assert.equal(HEALTH_CHECK_CONCURRENCY, 4);
});

test('stopping marks only the bookmarks that have no finished result', () => {
  const items = [{ id:'ok' }, { id:'slow' }, { id:'later' }];
  const marked = markStoppedHealthItems(items, { ok:{ status:'online' } }, 5);
  assert.equal(marked.notChecked, 2);
  assert.equal(marked.checks.ok.status, 'online');
  assert.equal(marked.checks.slow.status, 'not-checked');
  assert.equal(marked.checks.later.reason, 'stopped');
  assert.equal(marked.checks.slow.checkedAt, 5);
  const open = markStoppedHealthItems(items, { ok:{ status:'online' } }, 5, ['slow']);
  assert.equal(open.checks.slow.reason, 'in-flight');
  assert.equal(open.checks.later.reason, 'stopped');
  const queued = markStoppedHealthItems(items.slice(0, 2), { ok:{ status:'online' }, later:{ status:'online', checkedAt: 1 } }, 9);
  assert.equal(queued.notChecked, 1);
  assert.equal(queued.checks.later.status, 'online');
  assert.equal(queued.checks.slow.reason, 'stopped');
  assert.match(describeHealthCheck(open.checks.slow, 'en').why, /still waiting/);
  assert.match(describeHealthCheck(open.checks.later, 'zh').why, /还没轮到/);
});

test('a local test hook does not let a public page send a check', async t => {
  setGlobal(t, 'location', { protocol: 'https:', hostname: 'example.com' });
  setGlobal(t, 'chrome', extensionChrome);
  setGlobal(t, '__BOOKMARK_COMPANION_TEST_EXTENSION__', 'testextension');
  setGlobal(t, 'fetch', () => { throw new Error('fetch must not be called'); });
  const result = await checkLink({ url: 'https://example.com/' });
  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'untrusted-context');
});

test('an unsupported address says it was not checked, not that the link failed', () => {
  for (const language of ['zh', 'en']) {
    const plain = describeHealthCheck({ status: 'skipped', reason: 'unsupported-or-local' }, language);
    assert.equal(plain.label, language === 'zh' ? '已跳过' : 'Skipped');
    assert.equal(plain.tone, '');
    assert.match(plain.why, language === 'zh' ? /不是失效/ : /not a broken link/);
    assert.doesNotMatch(plain.why, /打不开|Did not open|看不准|could not tell/);
  }
  const other = describeHealthCheck({ status: 'skipped', reason: 'aborted' }, 'zh');
  assert.match(other.why, /没有发出检查/);
  assert.equal(healthFilterKey({ status: 'skipped', reason: 'unsupported-or-local' }), 'skipped');
  assert.equal(healthFilterKey({ status: 'skipped', reason: 'aborted' }), 'skipped');
  assert.equal(healthFilterKey({ status: 'redirect' }), 'redirect');
  const mixed = summarizeHealthResults(
    [{ id: 'local' }, { id: 'login' }, { id: 'ok' }],
    {
      local: { status: 'skipped', reason: 'unsupported-or-local' },
      login: { status: 'auth' },
      ok: { status: 'online' }
    }
  );
  assert.equal(mixed.skipped, 1);
  assert.equal(mixed.review, 1);
  assert.deepEqual(filterHealthResults([{ id: 'local' }, { id: 'login' }], {
    local: { status: 'skipped', reason: 'unsupported-or-local' },
    login: { status: 'auth' }
  }, 'review').map(item => item.id), ['login']);
  assert.deepEqual(filterHealthResults([{ id: 'local' }, { id: 'login' }], {
    local: { status: 'skipped', reason: 'unsupported-or-local' },
    login: { status: 'auth' }
  }, 'skipped').map(item => item.id), ['local']);
});

test('a redirect says it redirected instead of looking uncertain', () => {
  const plain = describeHealthCheck({ status: 'redirect' }, 'zh');
  assert.equal(plain.label, '发生了跳转');
  assert.match(plain.why, /没有跟着走/);
  assert.equal(describeHealthCheck({ status: 'uncertain' }, 'zh').label, '待复查');
  assert.equal(healthFilterKey({ status: 'offline' }), 'failed');
  assert.equal(describeHealthCheck({ status: 'offline' }, 'en').label, 'Did not open');
  assert.equal(describeHealthCheck({ status: 'offline' }, 'zh').label, '打不开');

});

test('a certificate or unsupported protocol is unreachable, not a missing page', async t => {
  setGlobal(t, 'location', extensionLocation);
  setGlobal(t, 'chrome', extensionChrome);
  setGlobal(t, 'fetch', () => Promise.reject(Object.assign(new Error('net::ERR_CERT_AUTHORITY_INVALID'), { name: 'TypeError' })));
  const certificate = await checkLink({ url: 'https://example.com/cert' });
  assert.equal(certificate.status, 'unreachable');
  assert.equal(certificate.reason, 'certificate');
  setGlobal(t, 'fetch', () => Promise.reject(new Error('unsupported protocol')));
  const protocol = await checkLink({ url: 'https://example.com/proto' });
  assert.equal(protocol.status, 'unreachable');
  assert.equal(protocol.reason, 'protocol');
  for (const language of ['zh', 'en']) {
    const certCopy = describeHealthCheck(certificate, language);
    const protocolCopy = describeHealthCheck(protocol, language);
    assert.equal(certCopy.label, language === 'zh' ? '打不开' : 'Did not open');
    assert.match(certCopy.why, language === 'zh' ? /证书没通过/ : /certificate was not accepted/);
    assert.match(protocolCopy.why, language === 'zh' ? /协议这里不支持/ : /protocol this check does not support/);
    assert.equal(healthFilterKey(certificate), 'failed');
    assert.equal(healthFilterKey(protocol), 'failed');
  }
});

test('restoring a removed bookmark keeps the earlier link result on the new id', () => {
  const earlier = { status: 'unreachable', reason: 'timeout', checkedAt: 4 };
  const other = { status: 'online', checkedAt: 2 };
  const next = reattachHealthCheck({ old: earlier, stay: other }, 'old', 'new');
  assert.equal(next.old, undefined);
  assert.equal(next.new, earlier);
  assert.equal(next.stay, other);
  const kept = reattachHealthCheck({ old: earlier, neu: other }, 'old', 'neu');
  assert.equal(kept.old, undefined);
  assert.equal(kept.neu, other);
  assert.equal(reattachHealthCheck({ old: earlier }, 'old', 'old').old, earlier);
});
