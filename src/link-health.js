import { getCheckUrl } from './core.js';

const TIMEOUT_MS = 12_000;
const MAX_CHECKS = 30;
const STATUSES = new Set(['online', 'auth', 'blocked', 'not-found', 'gone', 'redirect', 'uncertain', 'unreachable', 'skipped']);
const FAILURES = new Set(['not-found', 'gone', 'unreachable', 'offline']);

// Hostname filtering is only a heuristic: DNS may resolve an apparently public
// name to a private address or change between checks. The caller must obtain
// informed user consent and must not use this for sensitive/internal links.
// This module does not expose a message handler to untrusted web pages.
function isExtensionContext() {
  const location = globalThis.location;
  const id = globalThis.chrome?.runtime?.id;
  if (typeof id !== 'string' || !id) return false;
  if (location?.protocol === 'chrome-extension:' && location.hostname === id) return true;
  // The browser regression loads this page from 127.0.0.1 and cannot change
  // its origin. The hook has to name this extension, and it does nothing on
  // any other host.
  const localPage = location?.protocol === 'http:' && (location.hostname === '127.0.0.1' || location.hostname === 'localhost');
  return localPage && globalThis.__BOOKMARK_COMPANION_TEST_EXTENSION__ === id;
}

function previousHistory(history) {
  const previous = history && typeof history === 'object' ? history : {};
  const checked = Array.isArray(previous.checked) ? previous.checked : [];
  const validChecks = checked.filter(item => item && STATUSES.has(item.status) &&
    typeof item.checkedAt === 'number' && Number.isFinite(item.checkedAt) && item.checkedAt >= 0)
    .slice(-MAX_CHECKS).map(item => ({
      status: item.status,
      checkedAt: item.checkedAt,
      ...(Number.isInteger(item.httpStatus) && item.httpStatus >= 100 && item.httpStatus <= 599 ? { httpStatus: item.httpStatus } : {}),
      ...(item.status === 'unreachable' && ['timeout', 'certificate', 'protocol', 'network'].includes(item.reason) ? { reason: item.reason } : {})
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
  // redirect:manual yields an opaque redirect with no status. That still means
  // the site redirected and this check did not follow. A fully opaque response,
  // or a fetch that already followed a redirect, stays uncertain.
  if (response?.type === 'opaqueredirect') return { status: 'redirect' };
  if (!response || response.type === 'opaque' || response.redirected) {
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

function keptReason(observation) {
  return observation?.status === 'unreachable' && ['timeout', 'certificate', 'protocol', 'network'].includes(observation.reason)
    ? observation.reason : '';
}
function record(history, observation) {
  const checkedAt = Date.now();
  const reason = keptReason(observation);
  const entry = { ...observation, checkedAt, ...(reason ? { reason } : {}) };
  const checked = [...history.checked, entry].slice(-MAX_CHECKS);
  return {
    ...entry,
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


function networkFailureReason(error) {
  const name = String(error?.name || '');
  const message = String(error?.message || error || '');
  if (/cert|ssl|tls|ERR_CERT/i.test(`${name} ${message}`)) return 'certificate';
  if (/protocol|ERR_UNKNOWN_URL_SCHEME|ERR_INVALID_URL|unsupported protocol/i.test(message)) return 'protocol';
  return 'network';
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
  const timeOut = () => {
    timedOut = true;
    controller.abort();
    interrupt();
  };
  const timer = setTimeout(timeOut, TIMEOUT_MS);
  const holdTimeout = globalThis.__BOOKMARK_COMPANION_HOLD_LINK_TIMEOUT__ || globalThis.window?.__BOOKMARK_COMPANION_HOLD_LINK_TIMEOUT__;
  if (typeof holdTimeout === 'function') holdTimeout(timeOut);
  try {
    const request = fetch(url, {
      method: 'HEAD', credentials: 'omit', redirect: 'manual', cache: 'no-store',
      referrer: '', referrerPolicy: 'no-referrer', signal: controller.signal
    });
    const response = await Promise.race([
      request.then(value => ({ kind: 'response', value }), error => ({ kind: 'error', error })),
      interrupted.then(() => ({ kind: 'stopped' }))
    ]);
    if (timedOut) return record(previous, { status: 'unreachable', reason: 'timeout' });
    if (signal?.aborted || response.kind === 'stopped') return skipped(previous, 'aborted');
    if (response.kind === 'error') throw response.error;
    return record(previous, classify(response.value));
  } catch (error) {
    if (signal?.aborted) return skipped(previous, 'aborted');
    if (timedOut) return record(previous, { status: 'unreachable', reason: 'timeout' });
    // Host permission is granted before a check, so a rejected fetch is a
    // connection failure rather than a hidden CORS response. The bookmark stays.
    return record(previous, { status: 'unreachable', reason: networkFailureReason(error) });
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

/** How many checks may be open at once. One slow site must not hide the rest. */
export const HEALTH_CHECK_CONCURRENCY = 4;

/**
 * One sentence for a saved, unfinished run. A closed page cannot resume the
 * open requests, so reopening says the finished results stay and the rest
 * were not checked. It never claims the check is still running.
 */
export function healthResumeLine(notChecked, language = 'en') {
  const waiting = Math.max(0, Number(notChecked) || 0);
  if (!waiting) return '';
  if (language === 'zh') {
    return `上次检查停在这里。还有 ${waiting} 条这次没查到，已经查完的留着。再点一次会重新检查这个范围，不会接着上次没查完的请求。这次检查没有删除书签。`;
  }
  const waitingLine = waiting === 1
    ? '1 bookmark was not checked this time.'
    : `${waiting} were not checked this time.`;
  return `The last check stopped here. ${waitingLine} Finished results stay. Checking again starts this scope over. It does not continue the requests that were still open. This check did not delete a bookmark.`;
}

export const HEALTH_CHECK_LIMIT = 500;
export const HEALTH_LIST_LIMIT = 200;
/** Confirmed removals from one filter, not an automatic delete. */
export const HEALTH_DELETE_LIMIT = 50;

/** Plain labels for one saved check. Copy stays here so the list and tests agree. */
export function describeHealthCheck(check, language = 'en') {
  const zh = language === 'zh';
  const state = check?.kind || check?.status;
  if (['online', 'reachable'].includes(state)) {
    return { tone: 'ok', label: zh ? '可达' : 'Reachable', why: zh ? '网站有回应。这只是提示，不会删除书签。' : 'The site answered. This is only a hint, and the bookmark stays.' };
  }
  if (state === 'skipped') {
    const unsupported = check?.reason === 'unsupported-or-local';
    return {
      tone: '',
      label: zh ? '已跳过' : 'Skipped',
      why: unsupported
        ? (zh ? '这个地址不是公开网页，所以不检查，不是失效。书签还在。' : 'This address is not a public web page, so it was not checked. That is not a broken link. The bookmark stays.')
        : (zh ? '这条没有发出检查。书签还在。' : 'This one was not checked. The bookmark stays.')
    };
  }
  if (state === 'not-checked') {
    const open = check?.reason === 'in-flight';
    return {
      tone: '',
      label: zh ? '这次没查到' : 'Not checked this time',
      why: open
        ? (zh ? '检查停下时这条还在等回应，结果没有留下。书签还在，可以再检查一次。' : 'The check stopped while this one was still waiting. That result was not kept. The bookmark stays. You can check again.')
        : (zh ? '检查停下时还没轮到这条。书签还在，可以再检查一次。' : 'The check stopped before this one. The bookmark stays. You can check again.')
    };
  }
  if (state === 'not-found') {
    return { tone: 'error', label: zh ? '打不开' : 'Did not open', why: zh ? '网站说没有这个页面。这只是提示，不会删除书签。' : 'The site said this page is missing. This is only a hint. Nothing is deleted.' };
  }
  if (state === 'gone') {
    return { tone: 'error', label: zh ? '打不开' : 'Did not open', why: zh ? '网站说这个页面已经移除。这只是提示，不会删除书签。' : 'The site said this page is gone. This is only a hint. Nothing is deleted.' };
  }
  if (state === 'unreachable') {
    const timeout = check?.reason === 'timeout';
    const certificate = check?.reason === 'certificate';
    const protocol = check?.reason === 'protocol';
    const why = timeout
      ? (zh ? '等了太久，没有回应。这只是提示，不会删除书签。可以再试一次。' : 'It took too long to answer. This is only a hint. Nothing is deleted. You can try this one again.')
      : certificate
        ? (zh ? '证书没通过，所以没有打开。这只是提示，不会删除书签。可以再试一次。' : 'The certificate was not accepted, so it did not open. This is only a hint. Nothing is deleted. You can try this one again.')
        : protocol
          ? (zh ? '这个地址的协议这里不支持，所以没有打开。这只是提示，不会删除书签。' : 'This address uses a protocol this check does not support, so it did not open. This is only a hint. Nothing is deleted.')
          : (zh ? '这次连不上。这只是提示，不会删除书签。可以再试一次。' : 'It could not be reached this time. This is only a hint. Nothing is deleted. You can try this one again.');
    return { tone: 'error', label: zh ? '打不开' : 'Did not open', why };
  }
  if (state === 'offline') {
    return { tone: 'error', label: zh ? '打不开' : 'Did not open', why: zh ? '上次检查没有打开。这只是提示，不会删除书签。' : 'The last check did not open it. This is only a hint. Nothing is deleted.' };
  }
  if (state === 'auth') return { tone: '', label: zh ? '待复查' : 'Check again yourself', why: zh ? '这个页面要登录，自动检查看不出来。书签还在。' : 'This page asks you to sign in, so an automatic check cannot tell. The bookmark stays.' };
  if (state === 'blocked') return { tone: '', label: zh ? '待复查' : 'Check again yourself', why: zh ? '网站拦住了这次检查，不代表页面没了。书签还在。' : 'The site blocked this check. That does not mean the page is gone. The bookmark stays.' };
  if (state === 'redirect') return { tone: '', label: zh ? '发生了跳转' : 'Redirected', why: zh ? '打开时发生了跳转，没有跟着走。书签还在。' : 'It redirected, and this check did not follow. The bookmark stays.' };
  return { tone: '', label: zh ? '待复查' : 'Check again yourself', why: zh ? '这次看不准。打开书签自己看一眼。书签还在。' : 'This check could not tell. Open the bookmark and look. It stays either way.' };
}

export function readableHealthCheck(check) {
  return Boolean(check) && typeof check === 'object' && !Array.isArray(check) && typeof (check.kind || check.status) === 'string';
}

export function healthFilterKey(check) {
  const state = check?.kind || check?.status;
  if (state === 'not-checked') return 'not-checked';
  if (state === 'redirect') return 'redirect';
  if (state === 'skipped') return 'skipped';
  if (['not-found', 'gone', 'unreachable', 'offline'].includes(state)) return 'failed';
  if (['online', 'reachable'].includes(state)) return 'ok';
  return 'review';
}

/** Move one saved check onto the restored bookmark. The old id is dropped. */
export function reattachHealthCheck(checks, fromId, toId) {
  const source = checks && typeof checks === 'object' && !Array.isArray(checks) ? checks : {};
  if (!fromId || !toId || fromId === toId || !Object.prototype.hasOwnProperty.call(source, fromId)) return { ...source };
  const next = { ...source };
  const carried = next[fromId];
  delete next[fromId];
  if (!Object.prototype.hasOwnProperty.call(next, toId)) next[toId] = carried;
  return next;
}

/**
 * Counts for the current scope. A bookmark with no saved check is not a result.
 * `notChecked` is a stopped run's leftover marker, not a site response.
 */
export function summarizeHealthResults(bookmarks, checks) {
  const summary = { total: 0, shown: 0, ok: 0, failed: 0, review: 0, redirect: 0, skipped: 0, notChecked: 0 };
  for (const bookmark of bookmarks || []) {
    const check = checks?.[bookmark.id];
    if (!readableHealthCheck(check)) continue;
    summary.total += 1;
    const key = healthFilterKey(check);
    if (key === 'ok') summary.ok += 1;
    else if (key === 'failed') summary.failed += 1;
    else if (key === 'redirect') summary.redirect += 1;
    else if (key === 'skipped') summary.skipped += 1;
    else if (key === 'not-checked') summary.notChecked += 1;
    else summary.review += 1;
  }
  summary.shown = summary.total;
  return summary;
}

export function filterHealthResults(bookmarks, checks, filter = 'all') {
  const allowed = new Set(['all', 'failed', 'ok', 'review', 'redirect', 'skipped', 'not-checked']);
  const selected = allowed.has(filter) ? filter : 'all';
  return (bookmarks || []).filter(bookmark => {
    const check = checks?.[bookmark.id];
    if (!readableHealthCheck(check)) return false;
    return selected === 'all' || healthFilterKey(check) === selected;
  });
}

/** One progress sentence. `stopped` true/false is the ending line; omitted is mid-run. */
function englishHealthCount(count, singular) {
  const number = Math.max(0, Number(count) || 0);
  return `${number} ${number === 1 ? singular : `${singular}s`}`;
}
export function healthOutcomeSentence(looked = 0, skipped = 0, failed = 0, language = 'en', broken = 0) {
  const zh = language === 'zh';
  const handled = looked + skipped + failed;
  const dead = Math.max(0, Number(broken) || 0);
  const lookedAt = englishHealthCount(looked, 'bookmark');
  const skippedCount = englishHealthCount(skipped, 'bookmark');
  const failedCount = englishHealthCount(failed, 'bookmark');
  if (handled && looked === handled && dead === 0) {
    return zh
      ? `看过 ${looked} 条，都有回应，没有跳过，也没有检查失败`
      : `Looked at ${lookedAt}, and ${looked === 1 ? 'it answered' : 'every one answered'}, with none skipped or left unchecked`;
  }
  if (handled && looked === handled && dead === looked && skipped === 0 && failed === 0) {
    return zh
      ? `看过 ${looked} 条，都没有打开，没有跳过，也没有还没查完的`
      : `Looked at ${lookedAt}, and ${looked === 1 ? 'it did not open' : 'none of them opened'}, with none skipped or left unchecked`;
  }
  if (handled && failed === handled) {
    return zh
      ? `没能检查 ${failed} 条，这次一条都没有查完`
      : `Could not check ${failedCount}, and ${failed === 1 ? 'it did not finish' : 'none of them finished'}`;
  }
  return zh
    ? `看过 ${looked} 条，跳过 ${skipped} 条，没能检查 ${failed} 条`
    : `Looked at ${lookedAt}, skipped ${skippedCount}, could not check ${failedCount}`;
}

export function healthProgressLine({ language = 'en', handled = 0, planned = 0, looked = 0, skipped = 0, failed = 0, broken = 0, inFlight = 0, notChecked = 0, beyondLimit = 0, scopeTotal = 0, scopeName = '', stopped } = {}) {
  const zh = language === 'zh';
  const counts = healthOutcomeSentence(looked, skipped, failed, language, broken);
  const named = String(scopeName || '').trim();
  const namedLine = named
    ? (zh ? `这句是「${named}」的检查。` : `This line is for “${named}”. `)
    : '';
  if (stopped === true) {
    const progress = zh ? `已处理 ${handled} / ${planned}。` : `Checked ${handled} / ${planned}. `;
    const partial = notChecked ? (zh ? '这次是部分结果。' : 'This result is partial. ') : '';
    const waiting = zh
      ? (notChecked ? `还有 ${notChecked} 条这次没查到，结果留着。` : '已经查完的结果留着。')
      : (notChecked ? `${englishHealthCount(notChecked, 'bookmark')} ${notChecked === 1 ? 'was' : 'were'} not checked this time. Finished results stay.` : 'Finished results stay.');
    const again = zh
      ? '再点一次会重新检查这个范围，不会接着这次没查完的请求。这次检查没有删除书签。'
      : 'Checking again starts this scope over. It does not continue the requests that were still open. This check did not delete a bookmark.';
    return zh ? `${namedLine}检查已停下。${partial}${progress}${counts}。${waiting}${again}` : `${namedLine}Check stopped. ${partial}${progress}${counts}. ${waiting} ${again}`;
  }
  if (stopped === false) {
    const rest = beyondLimit
      ? (zh ? `还有 ${beyondLimit} 条这次没排上，没有发出检查。` : `${englishHealthCount(beyondLimit, 'bookmark')} ${beyondLimit === 1 ? 'was' : 'were'} not queued this time, so ${beyondLimit === 1 ? 'it was' : 'they were'} not opened. `)
      : '';
    const again = zh ? '可以再检查一次。这次检查没有删除书签。' : 'You can check again. This check did not delete a bookmark.';
    const scope = Math.max(0, Number(scopeTotal) || 0);
    const scopeLine = !scope ? '' : named
      ? (zh ? `那次范围一共 ${scope} 条。` : `That scope has ${englishHealthCount(scope, 'bookmark')}. `)
      : (zh ? `这次范围一共 ${scope} 条。` : `This scope has ${englishHealthCount(scope, 'bookmark')}. `);
    return zh ? `${namedLine}检查结束。${counts}。${scopeLine}${rest}${again}` : `${namedLine}Check finished. ${counts}. ${scopeLine}${rest}${again}`;
  }
  const open = Math.max(0, Number(inFlight) || 0);
  const waiting = zh
    ? (open ? `还有 ${open} 条正在等回应。` : '没有正在等回应的。')
    : (open ? `${open} ${open === 1 ? 'is' : 'are'} still waiting for an answer. ` : 'No bookmark is waiting for an answer. ');
  const scope = Math.max(0, Number(scopeTotal) || 0);
  const scopeLine = !scope ? '' : named
    ? (zh ? `那次范围一共 ${scope} 条。` : `That scope has ${englishHealthCount(scope, 'bookmark')}. `)
    : (zh ? `这次范围一共 ${scope} 条。` : `This scope has ${englishHealthCount(scope, 'bookmark')}. `);
  return zh
    ? `${namedLine}${scopeLine}正在检查 ${handled} / ${planned}。${counts}。${waiting}`
    : `${namedLine}${scopeLine}Checking ${handled} / ${planned}. ${counts}. ${waiting}`.trim();
}

export function healthTallyLine(summary, filterCount, language = 'en') {
  const zh = language === 'zh';
  const saved = Math.max(0, Number(summary?.total) || 0);
  const shown = Math.max(0, Number(filterCount) || 0);
  return zh
    ? `已保存的检查一共 ${saved} 条。这个筛选 ${shown} 条。`
    : `Saved checks: ${englishHealthCount(saved, 'result')}. This filter: ${englishHealthCount(shown, 'result')}.`;
}


/** Mark bookmarks this stopped run never finished. Finished results stay. */
export function markStoppedHealthItems(items, checks, checkedAt = Date.now(), openIds = []) {
  const next = { ...(checks || {}) };
  const open = new Set(openIds || []);
  let notChecked = 0;
  for (const bookmark of items || []) {
    const current = next[bookmark.id];
    if (current && current.status !== 'not-checked') continue;
    next[bookmark.id] = { status: 'not-checked', reason: open.has(bookmark.id) ? 'in-flight' : 'stopped', checkedAt };
    notChecked += 1;
  }
  return { checks: next, notChecked };
}
export function healthRunPlan(eligibleCount) {
  const eligible = Math.max(0, Number(eligibleCount) || 0);
  const planned = Math.min(eligible, HEALTH_CHECK_LIMIT);
  return { planned, beyondLimit: eligible - planned };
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
