import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBulkMoves } from '../src/bulk-organize.js';

// The entire fixture is in memory: never access Chrome, the filesystem or a
// browser profile. Each test gets a fresh, explicitly constructed tree.
function fixture(options = {}) {
  const nodes = new Map([
    ['0', { id: '0', title: '' }],
    ['1', { id: '1', title: 'bar', parentId: '0' }],
    ['2', { id: '2', title: 'old', parentId: '1' }],
    ['3', { id: '3', title: 'new', parentId: '1' }],
    ['4', { id: '4', title: 'nested', parentId: '3' }],
    ['a', { id: 'a', title: 'A', url: 'https://example.invalid/a?private=x', parentId: '2' }],
    ['b', { id: 'b', title: 'B', url: 'https://example.invalid/b', parentId: '2' }]
  ]);
  const children = new Map([['0', ['1']], ['1', ['2', '3']], ['2', ['a', 'b']], ['3', ['4']], ['4', []]]);
  const events = [];
  let history = structuredClone(options.history ?? []);
  const calls = { get: 0, children: 0, move: 0, read: 0, write: 0 };
  const nodeCopy = id => {
    const node = nodes.get(id);
    if (!node) return null;
    return { ...node, ...(node.parentId ? { index: children.get(node.parentId)?.indexOf(id) } : {}) };
  };
  const plan = (id = 'a', target = '3') => {
    const node = nodeCopy(id);
    return { bookmarkId: id, title: node.title || node.url, url: node.url, fromId: node.parentId,
      fromIndex: node.index, fromPath: 'bar / old', toId: target, toPath: `bar / ${target === '3' ? 'new' : 'nested'}` };
  };
  const hooks = {};
  const api = {
    protectedIds: [],
    async getBookmark(id) {
      events.push(`get:${id}`); calls.get++;
      if (hooks.get) await hooks.get(id, calls.get);
      const node = nodeCopy(id);
      return node ? [node] : [];
    },
    async getChildren(id) {
      events.push(`children:${id}`); calls.children++;
      if (hooks.children) await hooks.children(id, calls.children);
      if (!children.has(id)) throw new Error('not a folder');
      return children.get(id).map(nodeCopy);
    },
    async moveBookmark(id, destination) {
      events.push(`move:${id}:${destination.parentId}`); calls.move++;
      if (hooks.move) return hooks.move(id, destination, calls.move);
      performMove(id, destination);
    },
    async readHistory() {
      events.push('read-history'); calls.read++;
      if (hooks.read) await hooks.read(calls.read);
      return structuredClone(history);
    },
    async writeHistory(value) {
      events.push(`write:${value[0]?.state}`); calls.write++;
      if (hooks.write) return hooks.write(value, calls.write);
      history = structuredClone(value);
    }
  };
  function performMove(id, destination) {
    const node = nodes.get(id);
    const sourceChildren = children.get(node.parentId);
    sourceChildren.splice(sourceChildren.indexOf(id), 1);
    children.get(destination.parentId).push(id);
    node.parentId = destination.parentId;
  }
  return { nodes, children, events, calls, api, plan, hooks, performMove,
    get history() { return structuredClone(history); },
    set history(value) { history = structuredClone(value); } };
}
const run = (f, moves = [f.plan()], extra = {}) => applyBulkMoves({ ...f.api, moves, ...extra });

test('confirmed plans write pending, move one at a time, then write applied; undo fields match app', async () => {
  const f = fixture();
  const progress = [];
  const result = await run(f, [f.plan('a'), f.plan('b')], { onProgress: event => progress.push(event) });
  assert.deepEqual([result.applied, result.skipped, result.uncertain, result.stopped], [2, 0, 0, false]);
  assert.deepEqual(result.details.map(d => d.status), ['applied', 'applied']);
  assert.deepEqual(f.events.filter(e => /^(write|move):/.test(e)), ['write:pending', 'move:a:3', 'write:applied', 'write:pending', 'move:b:3', 'write:applied']);
  assert.equal(f.history.length, 2);
  const first = f.history.find(item => item.bookmarkId === 'a');
  assert.match(first.id, /^[\da-f-]{36}$/);
  assert.deepEqual(Object.keys(first).sort(), ['id', 'bookmarkId', 'title', 'url', 'fromId', 'fromIndex', 'fromPath', 'toId', 'toPath', 'at', 'undone', 'state'].sort());
  assert.deepEqual({ fromId: first.fromId, fromIndex: first.fromIndex, fromPath: first.fromPath, toId: first.toId, toPath: first.toPath, state: first.state, undone: first.undone },
    { fromId: '2', fromIndex: 0, fromPath: 'bar / old', toId: '3', toPath: 'bar / new', state: 'applied', undone: false });
  assert.equal(f.history.find(item => item.bookmarkId === 'b').fromIndex, 0); // prior move shifted it
  assert.deepEqual(progress.map(p => [p.processed, p.total, p.applied]), [[1, 2, 1], [2, 2, 2]]);
  assert.equal(f.nodes.get('a').parentId, '3');
});

test('each invocation is explicit; snapshot plans and protected IDs cannot be changed during execution', async () => {
  const f = fixture();
  const plans = [f.plan('a'), f.plan('b')];
  const protectedIds = new Set();
  assert.equal(f.calls.move, 0);
  f.hooks.get = async (_, n) => {
    if (n === 1) { plans[0].toId = '4'; plans[1].toId = '4'; protectedIds.add('b'); }
  };
  const result = await run(f, plans, { protectedIds });
  assert.equal(result.applied, 2);
  assert.equal(f.nodes.get('a').parentId, '3');
  assert.equal(f.nodes.get('b').parentId, '3');
});

test('renamed or moved folder invalidates a confirmed destination', async () => {
  const f = fixture(); const plan = f.plan();
  f.nodes.get('3').title = 'renamed';
  const result = await run(f,[plan]);
  assert.equal(result.details[0].reason,'folder-path-changed');
  assert.equal(f.calls.move,0);
});

test('source id, title, url and parent conflicts are skipped independently', async () => {
  for (const change of [
    (f, p) => { p.bookmarkId = 'missing'; },
    f => { f.nodes.get('a').title = 'changed'; },
    f => { f.nodes.get('a').url += 'changed'; },
    f => { f.nodes.get('a').parentId = '3'; }
  ]) {
    const f = fixture(); const p = f.plan(); change(f, p);
    const result = await run(f, [p, f.plan('b')]);
    assert.deepEqual(result.details.map(d => d.status), ['skipped', 'applied']);
    assert.equal(result.details[0].reason, 'source-changed');
    assert.equal(f.calls.move, 1);
  }
});

test('empty Chrome title agrees with existing app title fallback', async () => {
  const f = fixture(); f.nodes.get('a').title = '';
  const result = await run(f);
  assert.equal(result.applied, 1);
  assert.equal(f.history[0].title, f.history[0].url);
});

test('protected source, source folder, target or any ancestor are never touched', async () => {
  for (const protectedId of ['a', '2', '3', '1', '0']) {
    const f = fixture();
    const result = await run(f, [f.plan()], { protectedIds: protectedId === '1' ? [protectedId] : new Set([protectedId]) });
    assert.equal(result.skipped, 1, protectedId);
    assert.equal(result.details[0].reason, 'protected');
    assert.equal(f.calls.move, 0); assert.equal(f.calls.write, 0);
  }
});

test('managed nodes and inherited managed folders are rejected', async () => {
  for (const id of ['a', '2', '3', '1']) {
    const f = fixture(); f.nodes.get(id).unmodifiable = 'managed';
    const result = await run(f);
    assert.equal(result.details[0].reason, 'managed', id);
    assert.equal(f.calls.move, 0); assert.equal(f.calls.write, 0);
  }
});

test('invalid, missing, same-folder and root destinations never move a bookmark', async () => {
  for (const target of ['a', 'missing', '2', '0']) {
    const f = fixture();
    const result = await run(f, [f.plan('a', target)]);
    assert.equal(result.skipped, 1, target);
    assert.equal(f.calls.move, 0); assert.equal(f.calls.write, 0);
  }
});

test('invalid, missing, cyclic or excessively deep ancestry fails closed', async () => {
  for (const parentId of ['missing', '3', 'a']) {
    const f = fixture(); f.nodes.get('3').parentId = parentId;
    const result = await run(f);
    assert.equal(result.skipped, 1);
    assert.equal(result.details[0].reason, 'invalid-ancestry');
    assert.equal(f.calls.move, 0);
  }
  const f = fixture();
  for (let i = 0; i < 260; i++) f.nodes.set(`deep${i}`, { id: `deep${i}`, parentId: i === 259 ? '0' : `deep${i + 1}` });
  f.nodes.get('3').parentId = 'deep0';
  assert.equal((await run(f)).details[0].reason, 'invalid-ancestry');
});

test('permission or retrieval failure before writing skips, without treating it as a successful move', async () => {
  const f = fixture(); f.hooks.get = async () => { throw new Error('permission denied'); };
  const result = await run(f);
  assert.equal(result.details[0].reason, 'read-failed');
  assert.equal(result.skipped, 1); assert.equal(f.calls.write, 0); assert.equal(f.calls.move, 0);
});

test('changes during pending write are detected before moving and leave a reviewable pending record', async () => {
  for (const mutate of [
    f => { f.nodes.get('a').title = 'changed'; },
    f => { f.nodes.delete('3'); },
    f => { f.nodes.get('3').unmodifiable = 'managed'; },
    f => { f.children.get('2').reverse(); }
  ]) {
    const f = fixture();
    f.hooks.write = async value => { f.history = value; mutate(f); };
    const result = await run(f);
    assert.equal(result.skipped, 1);
    assert.equal(result.details[0].journalPending, true);
    assert.equal(f.history[0].state, 'pending');
    assert.equal(f.calls.move, 0);
  }
});

test('abort before work or while reading causes no journal or bookmark changes and accounts for all plans', async () => {
  for (const when of ['before', 'reading']) {
    const f = fixture(); const controller = new AbortController();
    if (when === 'before') controller.abort();
    else f.hooks.get = async () => controller.abort();
    const result = await run(f, [f.plan('a'), f.plan('b')], { signal: controller.signal });
    assert.deepEqual([result.applied, result.skipped, result.uncertain, result.stopped], [0, 0, 0, true]);
    assert.deepEqual(result.details.map(d => d.status), ['not-started', 'not-started']);
    assert.equal(f.calls.move, 0); assert.equal(f.calls.write, 0);
  }
});

test('abort after pending write never calls move and preserves pending entry', async () => {
  const f = fixture(); const controller = new AbortController();
  f.hooks.write = async value => { f.history = value; controller.abort(); };
  const result = await run(f, [f.plan('a'), f.plan('b')], { signal: controller.signal });
  assert.deepEqual(result.details.map(d => d.status), ['skipped', 'not-started']);
  assert.equal(result.details[0].reason, 'cancelled-before-move');
  assert.equal(result.details[0].journalPending, true);
  assert.equal(f.calls.move, 0); assert.equal(f.history[0].state, 'pending');
});

test('abort during move still finalizes the in-flight journal, then stops', async () => {
  const f = fixture(); const controller = new AbortController();
  f.hooks.move = async (id, dest) => { f.performMove(id, dest); controller.abort(); };
  const result = await run(f, [f.plan('a'), f.plan('b')], { signal: controller.signal });
  assert.deepEqual(result.details.map(d => d.status), ['applied', 'not-started']);
  assert.equal(result.stopped, true); assert.equal(f.history[0].state, 'applied'); assert.equal(f.calls.move, 1);
});

test('rejected pending write, even if committed, stops and never invokes move', async () => {
  for (const commit of [false, true]) {
    const f = fixture();
    f.hooks.write = async value => { if (commit) f.history = value; throw new Error('write failed'); };
    const result = await run(f, [f.plan('a'), f.plan('b')]);
    assert.deepEqual(result.details.map(d => d.status), ['uncertain', 'not-started']);
    assert.equal(result.details[0].reason, 'pending-write-failed');
    assert.equal(result.details[0].moveAttempted, false);
    assert.equal(result.stopped, true); assert.equal(f.calls.move, 0);
    assert.equal(f.history.length, commit ? 1 : 0);
  }
});

test('a failed move could still commit; pending is retained, outcome uncertain and the batch stops', async () => {
  for (const commit of [false, true]) {
    const f = fixture();
    f.hooks.move = async (id, dest) => { if (commit) f.performMove(id, dest); throw new Error('move failed'); };
    const result = await run(f, [f.plan('a'), f.plan('b')]);
    assert.deepEqual(result.details.map(d => d.status), ['uncertain', 'not-started']);
    assert.equal(result.details[0].reason, 'move-failed');
    assert.equal(result.details[0].moveAttempted, true);
    assert.equal(f.history[0].state, 'pending'); assert.equal(f.calls.move, 1);
    assert.equal(f.nodes.get('a').parentId, commit ? '3' : '2');
  }
});

test('a failed final write may have committed and must never be rolled back or followed by another move', async () => {
  for (const commit of [false, true]) {
    const f = fixture();
    f.hooks.write = async (value, count) => {
      if (count === 1 || commit) f.history = value;
      if (count === 2) throw new Error('write failed');
    };
    const result = await run(f, [f.plan('a'), f.plan('b')]);
    assert.deepEqual(result.details.map(d => d.status), ['uncertain', 'not-started']);
    assert.equal(result.details[0].reason, 'applied-write-failed');
    assert.equal(f.history[0].state, commit ? 'applied' : 'pending');
    assert.equal(f.calls.move, 1); assert.equal(f.nodes.get('a').parentId, '3');
  }
});

test('history read failure before moving stops; after moving is uncertain', async () => {
  for (const failAt of [1, 2]) {
    const f = fixture(); f.hooks.read = async count => { if (count === failAt) throw new Error('storage denied'); };
    const result = await run(f, [f.plan('a'), f.plan('b')]);
    assert.equal(result.stopped, true);
    assert.equal(result.details[0].status, failAt === 1 ? 'skipped' : 'uncertain');
    assert.equal(result.details[1].status, 'not-started');
    assert.equal(f.calls.move, failAt - 1);
    if (failAt === 2) assert.equal(f.history[0].state, 'pending');
  }
});

test('history is re-read before finalization and a changed or missing pending entry is uncertain', async () => {
  for (const change of [
    f => { f.history = []; },
    f => { const h = f.history; h[0].state = 'undone'; f.history = h; },
    f => { const h = f.history; h.push(structuredClone(h[0])); f.history = h; }
  ]) {
    const f = fixture();
    f.hooks.move = async (id, dest) => { f.performMove(id, dest); change(f); };
    const result = await run(f, [f.plan('a'), f.plan('b')]);
    assert.equal(result.uncertain, 1); assert.equal(result.stopped, true);
    assert.equal(f.calls.write, 1); assert.equal(f.calls.move, 1);
  }
});

test('caps history at 500 while preserving legacy entries and all unresolved states', async () => {
  const old = Array.from({ length: 600 }, (_, i) => ({ id: `old${i}`, title: `old${i}`, ...(i === 550 ? { state: 'pending' } : {}) }));
  const f = fixture({ history: old });
  const result = await run(f);
  assert.equal(result.applied, 1); assert.equal(f.history.length, 500);
  assert.equal(f.history[0].state, 'applied');
  assert.ok(f.history.some(x => x.id === 'old550' && x.state === 'pending'));
  assert.ok(f.history.some(x => x.id === 'old0' && x.state === undefined));
  assert.deepEqual(f.history.find(x => x.id === 'old0'), old[0]);
});

test('full unresolved history blocks new work without dropping any uncertain record', async () => {
  const old = Array.from({ length: 500 }, (_, i) => ({ id: `old${i}`, state: i % 2 ? 'undo-pending' : 'pending' }));
  const f = fixture({ history: old });
  const result = await run(f, [f.plan('a'), f.plan('b')]);
  assert.deepEqual(result.details.map(d => d.status), ['skipped', 'not-started']);
  assert.equal(result.details[0].reason, 'history-capacity');
  assert.deepEqual(f.history, old); assert.equal(f.calls.write, 0); assert.equal(f.calls.move, 0);
});

test('invalid or oversize input fails without invoking any callback', async () => {
  const f = fixture();
  await assert.rejects(run(f, Array.from({ length: 5001 }, () => f.plan())), RangeError);
  await assert.rejects(applyBulkMoves({ ...f.api, moves: 'invalid' }), TypeError);
  await assert.rejects(run(f, [f.plan()], { protectedIds: 'a' }), TypeError);
  assert.equal(f.events.length, 0);
  const invalid = await run(f, [{ ...f.plan(), url: '' }, null, { ...f.plan(), fromIndex: -1 }]);
  assert.deepEqual(invalid.details.map(d => d.reason), ['invalid-move', 'invalid-move', 'invalid-move']);
  assert.equal(f.events.length, 0);
});

test('the maximum of 5000 plans is accepted and all plans are accounted for', async () => {
  const f = fixture();
  const result = await run(f, Array.from({ length: 5000 }, () => null));
  assert.equal(result.skipped, 5000);
  assert.equal(result.details.length, 5000);
  assert.equal(result.stopped, false);
  assert.equal(f.events.length, 0);
});

test('progress errors cannot corrupt journal or produce an unreported in-flight move', async () => {
  const f = fixture();
  const result = await run(f, [f.plan()], { onProgress: () => { throw new Error('UI failed'); } });
  assert.equal(result.applied, 1); assert.equal(f.history[0].state, 'applied');
});

test('an empty plan list finishes with zero counts and touches no callback', async () => {
  const f = fixture();
  const result = await run(f, []);
  assert.deepEqual([result.applied, result.skipped, result.uncertain, result.stopped], [0, 0, 0, false]);
  assert.deepEqual(result.details, []);
  assert.equal(f.events.length, 0);
});

test('protected IDs can be given as a plain array', async () => {
  const f = fixture();
  const result = await run(f, [f.plan()], { protectedIds: ['3'] });
  assert.equal(result.skipped, 1);
  assert.equal(result.details[0].reason, 'protected');
  assert.equal(f.calls.move, 0);
  assert.equal(f.nodes.get('a').parentId, '2');
});

test('missing or mistyped callbacks fail before any bookmark or history call', async () => {
  const f = fixture();
  await assert.rejects(applyBulkMoves({ ...f.api, moves: [f.plan()], moveBookmark: undefined }), TypeError);
  await assert.rejects(applyBulkMoves({ ...f.api, moves: [f.plan()], getChildren: null }), TypeError);
  await assert.rejects(run(f, [f.plan()], { onProgress: 'not a function' }), TypeError);
  assert.equal(f.events.length, 0);
  assert.equal(f.history.length, 0);
});

test('a failed move stops the batch and reports the rest as not started', async () => {
  const f = fixture();
  f.hooks.move = () => { throw new Error('browser rejected the move'); };
  const result = await run(f, [f.plan('a'), f.plan('b')]);
  assert.equal(result.stopped, true);
  assert.deepEqual(result.details.map(d => d.status), ['uncertain', 'not-started']);
  assert.equal(result.details[0].reason, 'move-failed');
  assert.equal(result.details[0].moveAttempted, true);
  assert.equal(result.details[1].reason, 'stopped');
  assert.equal(f.nodes.get('b').parentId, '2');
});

test('a stale source index in the plan is corrected from the verified sibling position', async () => {
  const f = fixture();
  const stale = { ...f.plan('a'), fromIndex: 9 };
  const result = await run(f, [stale]);
  assert.equal(result.applied, 1);
  assert.equal(f.history[0].fromIndex, 0);
  assert.equal(f.nodes.get('a').parentId, '3');
});

test('progress reports skipped plans with running counts', async () => {
  const f = fixture();
  const progress = [];
  const result = await run(f, [null, f.plan('a')], { onProgress: event => progress.push(event) });
  assert.deepEqual([result.applied, result.skipped], [1, 1]);
  assert.deepEqual(progress.map(p => [p.processed, p.total, p.applied, p.skipped]),
    [[1, 2, 0, 1], [2, 2, 1, 1]]);
});
