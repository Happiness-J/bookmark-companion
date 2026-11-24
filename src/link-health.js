import { getCheckUrl } from './core.js';

const TIMEOUT_MS = 12_000;
const MAX_CHECKS = 30;
const STATUSES = new Set(['online', 'auth', 'blocked', 'not-found', 'gone', 'redirect', 'uncertain', 'unreachable', 'skipped']);
const FAILURES = new Set(['not-found', 'gone', 'unreachable']);

// Hostname filtering is only a heuristic: DNS may resolve an apparently public
// name to a private address or change between checks. The caller must obtain
// informed user consent and must not use this for sensitive/internal links.
// This module does not expose a message handler to untrusted web pages.
function isExtensionContext() {
  const location = globalThis.location;
  const id = globalThis.chrome?.runtime?.id;
  return location?.protocol === 'chrome-extension:' && typeof id === 'string' && id.length > 0 && location.hostname === id;
}

function previousHistory(history) {
  const previous = history && typeof history === 'object' ? history : {};
  const checked = Array.isArray(previous.checked) ? previous.checked : [];
  const validChecks = checked.filter(item => item && STATUSES.has(item.status) &&
    typeof item.checkedAt === 'number' && Number.isFinite(item.checkedAt) && item.checkedAt >= 0)
    .slice(-MAX_CHECKS).map(item => ({
      status: item.status,
      checkedAt: item.checkedAt,
      ...(Number.isInteger(item.httpStatus) && item.httpStatus >= 100 && item.httpStatus <= 599 ? { httpStatus: item.httpStatus } : {})
    }));
  const lastSuccessAt = typeof previous.lastSuccessAt === 'number' && Number.isFinite(previous.lastSuccessAt) && previous.lastSuccessAt >= 0
    ? previous.lastSuccessAt : validChecks.filter(item => item.status === 'online').at(-1)?.checkedAt ?? null;
  const consecutiveFailures = Number.isSafeInteger(previous.consecutiveFailures) && previous.consecutiveFailures >= 0
    ? previous.consecutiveFailures : 0;
  return { checked: validChecks, lastSuccessAt, consecutiveFailures };
}

function classify(response) {
  // Fetch's opaque/opaque redirect response has no inspectable HTTP status.
  if (!response || response.type === 'opaque' || response.type === 'opaqueredirect' || response.redirected) {
    return { status: 'uncertain' };
  }
  const code = response.status;
  if (!Number.isInteger(code) || code < 100 || code > 599) return { status: 'uncertain' };
  let status = 'uncertain';
  if (code >= 200 && code < 300) status = 'online';
  else if (code === 401 || code === 407) status = 'auth';
  else if (code === 403 || code === 429 || code === 451) status = 'blocked';
  else if (code === 404) status = 'not-found';
  else if (code === 410) status = 'gone';
  else if (code >= 300 && code < 400 && code !== 304) status = 'redirect';
  return { status, httpStatus: code };
}

function record(history, observation) {
  const checkedAt = Date.now();
  const checked = [...history.checked, { ...observation, checkedAt }].slice(-MAX_CHECKS);
  return {
    ...observation,
    checkedAt,
    lastSuccessAt: observation.status === 'online' ? checkedAt : history.lastSuccessAt,
    // Only these observed failures increment the streak; other HTTP outcomes
    // break it. A cancelled or skipped check never alters the history.
    consecutiveFailures: FAILURES.has(observation.status) ? Math.min(history.consecutiveFailures + 1, Number.MAX_SAFE_INTEGER) : 0,
    checked
  };
}

function skipped(history, reason) {
  return { status: 'skipped', reason, checkedAt: Date.now(), ...history };
}

/**
 * Perform at most one unauthenticated HEAD request. `history` is the previous
 * result returned by checkLink; callers decide when to store it and seek consent.
 * Timestamps are Unix milliseconds. `online` means only that this sanitized
 * unauthenticated HEAD returned 2xx: it does not establish that the bookmarked
 * page, an authenticated page, or the original query-dependent URL works.
 */
export async function checkLink(bookmark, { signal, history } = {}) {
  const previous = previousHistory(history);
  if (signal?.aborted) return skipped(previous, 'aborted');
  if (!isExtensionContext()) return skipped(previous, 'untrusted-context');
  const url = typeof bookmark?.url === 'string' ? getCheckUrl(bookmark.url) : '';
  if (!url) return skipped(previous, 'unsupported-or-local');

  const controller = new AbortController();
  let timedOut = false;
  let interrupt;
  const interrupted = new Promise(resolve => { interrupt = resolve; });
  const abort = () => { controller.abort(); interrupt(); };
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
    interrupt();
  }, TIMEOUT_MS);
  try {
    const request = fetch(url, {
      method: 'HEAD', credentials: 'omit', redirect: 'manual', cache: 'no-store',
      referrer: '', referrerPolicy: 'no-referrer', signal: controller.signal
    });
    const response = await Promise.race([request, interrupted]);
    if (signal?.aborted) return skipped(previous, 'aborted');
    if (timedOut) return record(previous, { status: 'unreachable', reason: 'timeout' });
    return record(previous, classify(response));
  } catch {
    if (signal?.aborted) return skipped(previous, 'aborted');
    if (timedOut) return record(previous, { status: 'unreachable', reason: 'timeout' });
    // Browser fetch does not distinguish a network failure from CORS, policy,
    // or other cases where the HEAD response is not visible to this context.
    return record(previous, { status: 'uncertain', reason: 'network-or-visibility' });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

/**
 * Suggest human review only after consecutive missing/gone responses on three
 * distinct UTC dates since the last success. Auth, blocking and uncertain
 * responses interrupt that sequence. This never deletes a bookmark; private
 * resources can deliberately return 404 to unauthenticated requests.
 */
export function suggestReview(history) {
  const previous = previousHistory(history);
  const dates = new Set();
  for (let i = previous.checked.length - 1; i >= 0; i--) {
    const entry = previous.checked[i];
    if ((entry.status !== 'not-found' && entry.status !== 'gone') ||
        (previous.lastSuccessAt !== null && entry.checkedAt <= previous.lastSuccessAt)) break;
    const date = new Date(entry.checkedAt);
    if (Number.isFinite(date.getTime())) dates.add(date.toISOString().slice(0, 10));
  }
  return dates.size >= 3 ? 'review' : null;
}
