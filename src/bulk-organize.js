// Storage and bookmark access are deliberately injected. Callers must obtain
// confirmation and serialize this operation with all other history writers.
const MAX_MOVES = 5000;
const MAX_HISTORY = 500;
const MAX_ANCESTORS = 256;
const JOURNAL_FIELDS = ['id', 'bookmarkId', 'title', 'url', 'fromId', 'fromIndex', 'fromPath', 'toId', 'toPath', 'at', 'undone', 'state'];

function unresolved(entry) {
  // Preserve unknown states as well as known pending states. Legacy entries
  // without a state are considered completed, as in the existing activity UI.
  return !entry || typeof entry !== 'object' || ![undefined, 'applied', 'undone'].includes(entry.state);
}

function historyWithPending(history, entry) {
  const protectedCount = history.filter(unresolved).length;
  if (protectedCount >= MAX_HISTORY) return null;
  let remainingProtected = protectedCount;
  const kept = [];
  for (const item of history) {
    if (unresolved(item)) {
      remainingProtected--;
      kept.push(item);
    } else if (kept.length + remainingProtected < MAX_HISTORY - 1) {
      kept.push(item);
    }
  }
  return [entry, ...kept];
}

function validMove(move) {
  return move && ['bookmarkId', 'fromId', 'toId'].every(key => typeof move[key] === 'string' && move[key].length > 0)
    && ['title', 'url', 'fromPath', 'toPath'].every(key => typeof move[key] === 'string')
    && move.url.length > 0
    && Number.isInteger(move.fromIndex) && move.fromIndex >= 0;
}

function oneNode(value, id) {
  const node = Array.isArray(value) ? (value.length === 1 ? value[0] : null) : value;
  return node && typeof node === 'object' && node.id === id ? node : null;
}

function isFolder(node) {
  return node && (node.url === undefined || node.url === null);
}

function isManaged(node) {
  return Boolean(node.unmodifiable || node.managed);
}

// Inspect ancestors as well: Chrome's flattened view inherits managed status.
// Refuse incomplete, cyclic or implausibly deep trees rather than guessing.
async function inspectLineage(node, protectedIds, getBookmark) {
  const seen = new Set();
  for (let depth = 0; depth < MAX_ANCESTORS; depth++) {
    if (!node || typeof node.id !== 'string' || seen.has(node.id)) return 'invalid-ancestry';
    seen.add(node.id);
    if (protectedIds.has(node.id)) return 'protected';
    if (isManaged(node)) return 'managed';
    if (node.id === '0') return node.parentId == null && isFolder(node) ? null : 'invalid-ancestry';
    if (typeof node.parentId !== 'string' || !node.parentId) return 'invalid-ancestry';
    node = oneNode(await getBookmark(node.parentId), node.parentId);
    if (!isFolder(node)) return 'invalid-ancestry';
  }
  return 'invalid-ancestry';
}

async function inspect(move, protectedIds, getBookmark, getChildren) {
  if (!validMove(move)) return { reason: 'invalid-move' };
  if (protectedIds.has(move.bookmarkId) || protectedIds.has(move.fromId) || protectedIds.has(move.toId)) return { reason: 'protected' };
  if (move.fromId === move.toId) return { reason: 'same-folder' };
  if (move.toId === '0') return { reason: 'invalid-destination' };

  const source = oneNode(await getBookmark(move.bookmarkId), move.bookmarkId);
  if (!source || source.parentId !== move.fromId || source.url !== move.url || (source.title || source.url) !== move.title) return { reason: 'source-changed' };
  if (isManaged(source)) return { reason: 'managed' };
  const siblings = await getChildren(move.fromId);
  if (!Array.isArray(siblings)) return { reason: 'invalid-source-children' };
  const index = siblings.findIndex(item => item && item.id === move.bookmarkId);
  if (index < 0 || siblings.findIndex((item, i) => i !== index && item && item.id === move.bookmarkId) >= 0
      || (source.index !== undefined && source.index !== index)) return { reason: 'source-changed' };
  let reason = await inspectLineage(source, protectedIds, getBookmark);
  if (reason) return { reason };

  const destination = oneNode(await getBookmark(move.toId), move.toId);
  if (!isFolder(destination)) return { reason: 'invalid-destination' };
  reason = await inspectLineage(destination, protectedIds, getBookmark);
  if (reason) return { reason };
  async function pathOf(node) {
    const names = [];
    while (node.id !== '0') {
      names.push(node.title || '');
      node = oneNode(await getBookmark(node.parentId), node.parentId);
      if (!node) return null;
    }
    return names.reverse().join(' / ');
  }
  const sourceFolder = oneNode(await getBookmark(move.fromId),move.fromId);
  if (!sourceFolder || await pathOf(sourceFolder) !== move.fromPath || await pathOf(destination) !== move.toPath) return {reason:'folder-path-changed'};
  return { index };
}

function samePending(actual, expected) {
  return actual && JOURNAL_FIELDS.every(key => actual[key] === expected[key]);
}

/**
 * Apply a confirmed snapshot sequentially. getBookmark(id) accepts a Chrome
 * get() array or one node; getChildren(id) returns Chrome's ordered node array.
 * moveBookmark(id, {parentId}) has Chrome's move() signature. readHistory()
 * returns the history array and writeHistory(array) persists the whole array.
 * Ancestor lookups must include the real root (id "0"). No callback accesses
 * real browser data unless the caller explicitly supplies such callbacks.
 *
 * Detail statuses: applied, skipped, uncertain, not-started. An uncertain
 * pending-write means the journal write may have committed but no move was
 * invoked; other uncertain stages mean the bookmark's outcome needs review.
 * An entry can remain pending when cancellation/revalidation stops a move.
 * Input plans and protection IDs are snapshotted at invocation. The browser
 * APIs do not provide a compare-and-swap, so external writers can still race.
 */
export async function applyBulkMoves({ moves, protectedIds = [], getBookmark, getChildren, moveBookmark, readHistory, writeHistory, signal, onProgress }) {
  if (!Array.isArray(moves)) throw new TypeError('moves must be an array');
  if (moves.length > MAX_MOVES) throw new RangeError(`at most ${MAX_MOVES} moves are allowed`);
  if (!Array.isArray(protectedIds) && !(protectedIds instanceof Set)) throw new TypeError('protectedIds must be an array or Set');
  for (const callback of [getBookmark, getChildren, moveBookmark, readHistory, writeHistory]) {
    if (typeof callback !== 'function') throw new TypeError('bookmark and history callbacks are required');
  }
  if (onProgress !== undefined && typeof onProgress !== 'function') throw new TypeError('onProgress must be a function');
  const plans = moves.map(move => move && typeof move === 'object' ? {
    bookmarkId: move.bookmarkId, title: move.title, url: move.url, fromId: move.fromId,
    fromIndex: move.fromIndex, fromPath: move.fromPath, toId: move.toId, toPath: move.toPath
  } : null);
  const protectedSet = new Set(protectedIds);
  const result = { applied: 0, skipped: 0, uncertain: 0, stopped: false, details: [] };

  async function report(detail) {
    result.details.push(detail);
    result[detail.status]++;
    if (onProgress) {
      // UI exceptions must not affect the journal or silently cause more moves.
      try {
        await onProgress({ processed: result.details.length, total: plans.length, applied: result.applied,
          skipped: result.skipped, uncertain: result.uncertain, stopped: result.stopped, detail: { ...detail } });
      } catch { /* Progress reporting is best-effort. */ }
    }
  }

  for (let i = 0; i < plans.length; i++) {
    const plan = plans[i];
    const detail = { index: i, bookmarkId: plan?.bookmarkId };
    if (signal?.aborted) { result.stopped = true; break; }
    let before;
    try { before = await inspect(plan, protectedSet, getBookmark, getChildren); }
    catch { before = { reason: 'read-failed' }; }
    if (signal?.aborted) { result.stopped = true; break; }
    if (before.reason) {
      await report({ ...detail, status: 'skipped', reason: before.reason });
      continue;
    }

    const entry = { id: globalThis.crypto.randomUUID(), bookmarkId: plan.bookmarkId, title: plan.title,
      url: plan.url, fromId: plan.fromId, fromIndex: before.index, fromPath: plan.fromPath,
      toId: plan.toId, toPath: plan.toPath, at: Date.now(), undone: false, state: 'pending' };
    let history;
    try {
      history = await readHistory();
      if (!Array.isArray(history)) throw new TypeError('invalid history');
    } catch {
      result.stopped = true;
      await report({ ...detail, status: 'skipped', reason: 'history-read-failed' });
      break;
    }
    if (signal?.aborted) { result.stopped = true; break; }
    const pendingHistory = historyWithPending(history, entry);
    if (!pendingHistory) {
      result.stopped = true;
      await report({ ...detail, status: 'skipped', reason: 'history-capacity' });
      break;
    }
    try { await writeHistory(pendingHistory); }
    catch {
      // The write itself may have committed, but moveBookmark was not called.
      result.stopped = true;
      await report({ ...detail, status: 'uncertain', reason: 'pending-write-failed', journalId: entry.id, moveAttempted: false });
      break;
    }
    if (signal?.aborted) {
      result.stopped = true;
      await report({ ...detail, status: 'skipped', reason: 'cancelled-before-move', journalId: entry.id, journalPending: true });
      break;
    }

    // The confirmed source or destination may have changed while the pending
    // record was being written. Also require the recorded original index to
    // remain correct, so undo will not silently restore to a stale position.
    let after;
    try { after = await inspect(plan, protectedSet, getBookmark, getChildren); }
    catch { after = { reason: 'read-failed' }; }
    if (signal?.aborted) {
      result.stopped = true;
      await report({ ...detail, status: 'skipped', reason: 'cancelled-before-move', journalId: entry.id, journalPending: true });
      break;
    }
    if (after.reason || after.index !== entry.fromIndex) {
      await report({ ...detail, status: 'skipped', reason: after.reason || 'source-index-changed', journalId: entry.id, journalPending: true });
      continue;
    }
    try { await moveBookmark(plan.bookmarkId, { parentId: plan.toId }); }
    catch {
      // A rejected browser call may still have moved the bookmark.
      result.stopped = true;
      await report({ ...detail, status: 'uncertain', reason: 'move-failed', journalId: entry.id, moveAttempted: true });
      break;
    }
    try {
      const latest = await readHistory();
      if (!Array.isArray(latest)) throw new Error('invalid history');
      const matches = latest.filter(item => item && item.id === entry.id);
      if (matches.length !== 1 || !samePending(matches[0], entry)) throw new Error('pending entry missing or changed');
      await writeHistory(latest.map(item => item && item.id === entry.id ? { ...item, state: 'applied' } : item));
    } catch {
      // A rejected final write can have committed. Never overwrite it with a
      // guessed rollback, and do not proceed to the next bookmark.
      result.stopped = true;
      await report({ ...detail, status: 'uncertain', reason: 'applied-write-failed', journalId: entry.id, moveAttempted: true });
      break;
    }
    await report({ ...detail, status: 'applied', journalId: entry.id });
    if (signal?.aborted) { result.stopped = true; break; }
  }
  for (let i = result.details.length; i < plans.length; i++) {
    result.details.push({ index: i, bookmarkId: plans[i]?.bookmarkId, status: 'not-started', reason: result.stopped ? 'stopped' : 'not-started' });
  }
  return result;
}
