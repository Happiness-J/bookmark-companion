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
  // A user-set "needs a human look" flag. It is not an observation: checks
  // never set it, only preserve or clear it (see record). Invalid values are
  // dropped rather than trusted.
  const reviewFlaggedAt = typeof previous.reviewFlaggedAt === 'number' && Number.isFinite(previous.reviewFlaggedAt) && previous.reviewFlaggedAt >= 0
    ? previous.reviewFlaggedAt : null;
  return { checked: validChecks, lastSuccessAt, consecutiveFailures, reviewFlaggedAt };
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
    // A link that answers again no longer needs a human look; any other
    // outcome keeps the user's flag until they clear it.
    reviewFlaggedAt: observation.status === 'online' ? null : (history.reviewFlaggedAt ?? null),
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
 * Tally one link-check run so the three numbers never overlap.
 * looked: a check was sent and a result came back (any HTTP or network outcome).
 * skipped: nothing was sent — unsupported or local address, or a no-check rule.
 * failed: the run could not even decide (the bookmark changed, or the live
 * read itself failed) so there is no result to show.
 * A stopped run leaves the rest uncounted; looked + skipped + failed is only
 * the bookmarks this run actually handled.
 */
export function emptyHealthCounts() {
  return { looked: 0, skipped: 0, failed: 0 };
}

export function tallyHealthCheck(counts, outcome) {
  const next = {
    looked: counts?.looked || 0,
    skipped: counts?.skipped || 0,
    failed: counts?.failed || 0
  };
  if (outcome === 'looked' || outcome === 'skipped' || outcome === 'failed') next[outcome] += 1;
  return next;
}

export function healthCheckOutcome(result) {
  if (!result || result.status === 'skipped' || result.reason === 'aborted') return 'skipped';
  return 'looked';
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

/**
 * Mark a dead link for a human recheck. Only the latest observation decides:
 * the most recent check must have failed (not-found, gone or unreachable).
 * The flag is only a marker — it never deletes, hides or rechecks anything
 * by itself, and it is cleared automatically when the link answers again.
 * Marking an already flagged link keeps the original flag time.
 */
export function markForRecheck(history) {
  const previous = previousHistory(history);
  const latest = previous.checked.at(-1);
  if (!latest || !FAILURES.has(latest.status)) throw new Error('只能标记死链为待复查');
  if (previous.reviewFlaggedAt !== null) return previous;
  // previousHistory keeps the observation log but drops the top-level status
  // the health view reads. Carry the latest observation forward so marking a
  // link does not blank its result.
  return { ...latest, ...previous, reviewFlaggedAt: Date.now() };
}

/** Remove the recheck flag, if any. Never touches the check observations. */
export function clearRecheckFlag(history) {
  const previous = previousHistory(history);
  if (previous.reviewFlaggedAt === null) return previous;
  const latest = previous.checked.at(-1);
  return { ...(latest || {}), ...previous, reviewFlaggedAt: null };
}

/** Whether this link is currently flagged for a human recheck. */
export function isMarkedForRecheck(history) {
  return previousHistory(history).reviewFlaggedAt !== null;
}
