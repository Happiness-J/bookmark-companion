// Run directly with Node's built-in test runner; no browser or network required.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExportPayload, clearExtensionData, CLEARED_STORAGE_STATE, EXPORT_KEYS, extensionDataExportFilename, serializeExportPayload } from '../src/data-export.js';

const sampleData = {
  metadata: { b1: { summary: 'Example summary', tags: ['example'] } },
  checks: { b1: { status: 'online' } },
  history: [{ id: 'h1', bookmarkId: 'b1', title: 'Example', url: 'https://example.com/', fromPath: 'A', toPath: 'B', at: 1 }],
  protectionRules: { f1: { protect: true } },
  profiles: [{ id: 'p1', name: 'Example', baseUrl: 'https://api.example.com/v1', model: 'model-name' }],
  analysisJob: { jobId: 'j1', pending: [], complete: [] },
};

test('export payload carries version, timestamp and every stored section', () => {
  const payload = buildExportPayload(sampleData, new Date('2026-11-26T10:00:00.000Z'));
  assert.equal(payload.version, 1);
  assert.equal(payload.exportedAt, '2026-11-26T10:00:00.000Z');
  assert.deepEqual(payload.metadata, sampleData.metadata);
  assert.deepEqual(payload.checks, sampleData.checks);
  assert.deepEqual(payload.history, sampleData.history);
  assert.deepEqual(payload.protectionRules, sampleData.protectionRules);
  assert.deepEqual(payload.profiles, sampleData.profiles);
  assert.deepEqual(payload.analysisJob, sampleData.analysisJob);
});

test('export payload defaults missing sections instead of dropping them', () => {
  const payload = buildExportPayload({}, new Date('2026-11-26T10:00:00.000Z'));
  assert.deepEqual(payload, {
    version: 1,
    exportedAt: '2026-11-26T10:00:00.000Z',
    metadata: {}, checks: {}, history: [], protectionRules: {}, profiles: [], analysisJob: null,
  });
});

test('export payload only includes the documented keys', () => {
  assert.deepEqual([...EXPORT_KEYS], ['metadata', 'checks', 'history', 'protectionRules', 'profiles', 'analysisJob']);
  const payload = buildExportPayload({ ...sampleData, language: 'zh', searchEnabled: true, newBookmarksSince: 42 });
  assert.equal('language' in payload, false);
  assert.equal('searchEnabled' in payload, false);
  assert.equal('newBookmarksSince' in payload, false);
  assert.deepEqual(Object.keys(payload).sort(), ['analysisJob', 'checks', 'exportedAt', 'history', 'metadata', 'profiles', 'protectionRules', 'version']);
});

test('export serialization round-trips as indented JSON', () => {
  const text = serializeExportPayload(buildExportPayload(sampleData, new Date('2026-11-26T10:00:00.000Z')));
  assert.equal(text.includes('\n  "version": 1,'), true);
  assert.deepEqual(JSON.parse(text), buildExportPayload(sampleData, new Date('2026-11-26T10:00:00.000Z')));
});

function makeStore(order, fail = false) {
  return {
    cleared: 0,
    async clearAll() { order.push('store'); this.cleared++; if (fail) throw new Error('index clear failed'); },
  };
}

function makeStorage(order, initial = {}) {
  const data = { ...initial };
  return {
    data,
    setCalls: [],
    async set(patch) { order.push('storage'); this.setCalls.push(patch); Object.assign(data, patch); },
  };
}

test('clear wipes the semantic index first, then resets stored extension data', async () => {
  const order = [];
  const store = makeStore(order);
  const storage = makeStorage(order, { ...sampleData, language: 'zh' });
  await clearExtensionData({ store, storage });
  assert.deepEqual(order, ['store', 'storage']);
  assert.equal(store.cleared, 1);
  assert.deepEqual(storage.setCalls, [CLEARED_STORAGE_STATE]);
  assert.deepEqual(storage.data.metadata, {});
  assert.deepEqual(storage.data.checks, {});
  assert.deepEqual(storage.data.history, []);
  assert.equal(storage.data.analysisJob, null);
  assert.equal(storage.data.semanticIndex, null);
});

test('clear leaves bookmarks settings, rules and profiles, and resets companion lists', async () => {
  const order = [];
  const store = makeStore(order);
  const storage = makeStorage(order, {
    ...sampleData,
    language: 'zh',
    librarySort: 'title',
    searchEnabled: true,
    searchEngines: ['baidu'],
    emptyFolderActions: { f1: { action: 'confirmed' } },
    reviewTemplates: [{ id: 'mine', name: 'Mine' }],
    localModelPresets: [{ id: 'local', name: 'Local' }],
    unknownFutureSetting: { enabled: true },
  });
  await clearExtensionData({ store, storage });
  assert.deepEqual(storage.data.protectionRules, sampleData.protectionRules);
  assert.deepEqual(storage.data.profiles, sampleData.profiles);
  assert.equal(storage.data.language, 'zh');
  assert.equal(storage.data.librarySort, 'title');
  assert.equal(storage.data.searchEnabled, true);
  assert.deepEqual(storage.data.searchEngines, ['baidu']);
  assert.deepEqual(storage.data.emptyFolderActions, {});
  assert.deepEqual(storage.data.reviewTemplates, []);
  assert.deepEqual(storage.data.localModelPresets, []);
  assert.deepEqual(storage.data.unknownFutureSetting, { enabled: true });
});

test('clear does not touch storage when the index clear fails', async () => {
  const order = [];
  const store = makeStore(order, true);
  const storage = makeStorage(order, { ...sampleData });
  await assert.rejects(() => clearExtensionData({ store, storage }), /index clear failed/);
  assert.deepEqual(order, ['store']);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(storage.data, { ...sampleData });
});

test('clear rejects unavailable store or storage instead of silently succeeding', async () => {
  const order = [];
  await assert.rejects(() => clearExtensionData({ storage: makeStorage(order) }), /store unavailable/);
  await assert.rejects(() => clearExtensionData({ store: makeStore(order) }), /storage unavailable/);
  assert.deepEqual(order, []);
});

test('extension data filename uses the local date and minute', () => {
  assert.equal(extensionDataExportFilename(new Date(2026, 11, 16, 10, 28)), 'bookmark-companion-data-2026-12-16-1028.json');
  assert.notEqual(extensionDataExportFilename(new Date(2026, 11, 16, 10, 28)), extensionDataExportFilename(new Date(2026, 11, 16, 10, 29)));
});

test('an empty library still exports every section and the same clock as the filename', () => {
  const when = new Date(2026, 11, 16, 10, 28);
  const payload = buildExportPayload({}, when);
  assert.equal(payload.exportedAt, when.toISOString());
  assert.deepEqual(payload.metadata, {});
  assert.deepEqual(payload.history, []);
  assert.equal(extensionDataExportFilename(when).includes('2026-12-16-1028'), true);
  const text = serializeExportPayload(payload);
  assert.equal(JSON.parse(text).analysisJob, null);
  assert.equal(text.includes('semanticIndex'), false);
});
