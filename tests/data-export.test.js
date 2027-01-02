// Run directly with Node's built-in test runner; no browser or network required.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExportPayload, clearDataCounts, clearExtensionData, CLEARED_STORAGE_STATE, EXPORT_KEYS, exportDownloadSaved, exportSectionCounts, extensionDataExportFilename, metadataWithoutNotes, sectionClearCounts, serializeExportPayload } from '../src/data-export.js';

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
    metadata: {}, checks: {}, history: [], protectionRules: {}, profiles: [], profilesOmittedForKey: 0,
    omittedBad: { notes: 0, partialNotes: 0, checks: 0, activity: 0, rules: 0, profiles: 0, analysis: 0 },
    analysisJob: null,
  });
});

test('export payload only includes the documented keys', () => {
  assert.deepEqual([...EXPORT_KEYS], ['metadata', 'checks', 'history', 'protectionRules', 'profiles', 'analysisJob']);
  const payload = buildExportPayload({ ...sampleData, language: 'zh', searchEnabled: true, newBookmarksSince: 42 });
  assert.equal('language' in payload, false);
  assert.equal('searchEnabled' in payload, false);
  assert.equal('newBookmarksSince' in payload, false);
  assert.deepEqual(Object.keys(payload).sort(), ['analysisJob', 'checks', 'exportedAt', 'history', 'metadata', 'omittedBad', 'profiles', 'profilesOmittedForKey', 'protectionRules', 'version']);
  assert.deepEqual(payload.omittedBad, { notes: 0, partialNotes: 0, checks: 0, activity: 0, rules: 0, profiles: 0, analysis: 0 });
});


test('export leaves a saved profile and drops one that carries a key', () => {
  const payload = buildExportPayload({
    profiles: [
      { id: 'plain', name: 'Plain', baseUrl: 'http://127.0.0.1:9/v1', model: 'mock' },
      { id: 'keyed', name: 'Keyed', baseUrl: 'http://127.0.0.1:9/v1', model: 'mock', apiKey: 'not-a-real-key' },
    ],
  }, new Date('2026-11-26T10:00:00.000Z'));
  assert.equal(payload.profiles.length, 1);
  assert.equal(payload.profiles[0].id, 'plain');
  assert.equal(payload.profilesOmittedForKey, 1);
  assert.equal(JSON.stringify(payload).includes('not-a-real-key'), false);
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

test('extension data filename uses the local date and second', () => {
  assert.equal(extensionDataExportFilename(new Date(2026, 11, 16, 10, 28, 7)), 'bookmark-companion-data-2026-12-16-102807.json');
  assert.equal(extensionDataExportFilename(new Date(2026, 11, 16, 10, 28, 8)), 'bookmark-companion-data-2026-12-16-102808.json');
  assert.equal(extensionDataExportFilename(new Date(2026, 11, 16, 10, 28, 7)), 'bookmark-companion-data-2026-12-16-102807-1.json');
  assert.equal(extensionDataExportFilename(new Date(2026, 11, 16, 10, 29, 7)), 'bookmark-companion-data-2026-12-16-102907.json');
});

test('an empty library still exports every section and the same clock as the filename', () => {
  const when = new Date(2026, 11, 16, 10, 28);
  const payload = buildExportPayload({}, when);
  assert.equal(payload.exportedAt, when.toISOString());
  assert.deepEqual(payload.metadata, {});
  assert.deepEqual(payload.history, []);
  assert.equal(extensionDataExportFilename(when).includes('2026-12-16-102800'), true);
  const text = serializeExportPayload(payload);
  assert.equal(JSON.parse(text).analysisJob, null);
  assert.equal(text.includes('semanticIndex'), false);
});

test('export docs state and omit any API key or key field from payload', () => {
  const payload = buildExportPayload({
    profiles: [
      { id: 'plain', name: 'Plain' },
      { id: 'keyed', name: 'Keyed', apiKey: 'not-a-real-key', key: 'also-not-real' },
    ],
    metadata: {
      a: { note: 'Keep', summary: 'Summary', tags: ['one'] },
      b: { note: 'Keep', apiKey: 'stored-note-key', key: 'stored-note-key-2' },
    },
  }, new Date('2026-12-24T01:02:00.000Z'));
  assert.equal(payload.profiles.length, 1);
  assert.equal('apiKey' in payload.profiles[0], false);
  assert.equal('key' in payload.profiles[0], false);
  assert.deepEqual(payload.metadata, {
    a: { note: 'Keep', summary: 'Summary', tags: ['one'] },
    b: { note: 'Keep' },
  });
  const text = serializeExportPayload(payload);
  assert.equal(text.includes('not-a-real-key'), false);
  assert.equal(text.includes('also-not-real'), false);
  assert.equal(text.includes('stored-note-key'), false);
});

test('clear confirmation counts notes, summaries, tags and the whole index separately', () => {
  const counts = clearDataCounts({
    metadata: {
      a: { note: 'Keep this', summary: 'A summary', tags: ['one'] },
      b: { note: '   ', summary: '', tags: ['', '  '] },
      c: { tags: ['two'] },
    },
    checks: { a: { status: 'online' }, b: { status: 'offline' } },
    history: [{ id: 'h1' }],
    analysisJob: { pending: [1] },
    emptyFolderActions: { f1: { action: 'confirmed' } },
    reviewTemplates: [{ id: 'v1' }, { id: 'v2' }],
    localModelPresets: [],
    protectionRules: { f1: { protect: true } },
    profiles: [{ id: 'p1' }],
    language: 'en',
    newBookmarksSince: 42,
  }, 3);
  assert.deepEqual(counts, {
    notes: 1,
    summaries: 1,
    tags: 2,
    checks: 2,
    activity: 1,
    analysis: 1,
    index: 3,
    emptyFolders: 1,
    views: 2,
    presets: 0,
    omitted: { notes: 0, checks: 0, activity: 0, analysis: 0, emptyFolders: 0, views: 0, presets: 0 },
  });
});

test('export and clear recount omit a wrong type and keep the readable part', () => {
  const stored = {
    metadata: {
      good: { note: 'kept', summary: 12, tags: ['maple', 4] },
      gone: 'not-an-entry',
    },
    checks: { good: { status: 'online', checkedAt: 'yesterday' }, gone: 'not-a-check' },
    history: [null, { id: 'moved', title: 'Kept' }],
    protectionRules: { shelf: { protect: true }, bad: 'nope' },
    profiles: [
      { id: 'plain', name: 'Plain' },
      { id: 'keyed', apiKey: 'not-a-real-key' },
      'not-a-profile',
    ],
    analysisJob: 'not-a-job',
    emptyFolderActions: ['not-a-map'],
    reviewTemplates: [{ id: 'view', name: 'View' }, 'not-a-view'],
    localModelPresets: [{ id: 'local', endpoint: 'http://127.0.0.1:9/v1', model: 'local' }, { id: 'broken' }],
  };
  const payload = buildExportPayload(stored, new Date('2026-12-24T01:02:00.000Z'));
  assert.deepEqual(payload.metadata.good, { note: 'kept', tags: ['maple'] });
  assert.equal('gone' in payload.metadata, false);
  assert.equal(JSON.stringify(payload).includes('not-a-real-key'), false);
  assert.equal(payload.analysisJob, null);
  assert.equal(payload.history.length, 1);
  assert.deepEqual(exportSectionCounts(stored, payload).omittedBad, {
    notes: 1, partialNotes: 1, checks: 1, activity: 1, rules: 1, profiles: 1, analysis: 1,
  });
  const counts = clearDataCounts(stored, 0);
  assert.equal(counts.notes, 1);
  assert.equal(counts.summaries, 0);
  assert.equal(counts.tags, 1);
  assert.equal(counts.checks, 1);
  assert.equal(counts.activity, 1);
  assert.equal(counts.analysis, 0);
  assert.equal(counts.emptyFolders, 0);
  assert.equal(counts.views, 1);
  assert.equal(counts.presets, 2);
  assert.equal(counts.omitted.notes, 1);
  assert.equal(counts.omitted.checks, 1);
  assert.equal(counts.omitted.emptyFolders, 1);
  assert.equal(counts.omitted.views, 1);
  assert.equal(counts.omitted.presets, 0);
  assert.equal(JSON.stringify(payload.metadata).includes('12'), false);
  assert.equal(JSON.stringify(payload.metadata).includes('"4"'), false);
  const sections = sectionClearCounts(stored);
  assert.equal(sections.rules, 1);
  assert.equal(sections.profiles, 2);
  assert.equal(sections.notes, 1);
  assert.equal(sections.summaries, 0);
  assert.equal(sections.tags, 1);
  assert.equal(sections.omitted.notes, 2);
  assert.equal(sections.omitted.rules, 1);
  assert.equal(sections.omitted.profiles, 1);
  const whole = clearDataCounts({ metadata: 'not-a-map', checks: [], history: { id: 1 }, profiles: { id: 'one' } }, 0);
  assert.equal(whole.omitted.notes, 1);
  assert.equal(whole.omitted.checks, 0);
  assert.equal(whole.omitted.activity, 1);
  assert.equal(whole.notes, 0);
  assert.equal(whole.checks, 0);
  assert.equal(whole.activity, 0);
});

test('clear confirmation treats a missing index count as zero and ignores rules', () => {
  const counts = clearDataCounts({ protectionRules: { f1: { protect: true } }, profiles: [{ id: 'p1' }] }, -1);
  assert.equal(counts.index, 0);
  assert.equal(counts.notes, 0);
  assert.equal(counts.analysis, 0);
  assert.equal('rules' in counts, false);
});

test('storage is still untouched when the index clear fails, and the marker runs only after it', async () => {
  const order = [];
  const store = makeStore(order, true);
  const storage = makeStorage(order, { ...sampleData, language: 'zh' });
  let marked = false;
  await assert.rejects(() => clearExtensionData({
    store,
    storage,
    onIndexCleared() { marked = true; order.push('marked'); },
  }), /index clear failed/);
  assert.equal(marked, false);
  assert.deepEqual(order, ['store']);
  assert.equal(storage.data.language, 'zh');
});

test('section counts follow the exported rows and omit a profile that carries a key', () => {
  const payload = buildExportPayload({
    metadata: {
      a: { note: 'kept', tags: ['one'] },
      b: { summary: 'brief' },
      c: { tags: [' ', ''] },
    },
    checks: { a: { status: 'online' }, b: { status: 'offline' } },
    history: [{ id: 'h1' }, { id: 'h2' }],
    protectionRules: { f1: { protect: true } },
    profiles: [
      { id: 'plain', name: 'Plain' },
      { id: 'keyed', name: 'Keyed', apiKey: 'not-a-real-key' },
    ],
  }, new Date('2026-12-23T00:00:00.000Z'));
  assert.deepEqual(exportSectionCounts({}, payload), {
    notes: 1, summaries: 1, tags: 1, checks: 2, activity: 2, rules: 1, profiles: 1, omitted: 1,
    omittedBad: { notes: 0, partialNotes: 0, checks: 0, activity: 0, rules: 0, profiles: 0, analysis: 0 },
  });
  assert.equal(JSON.stringify(payload).includes('not-a-real-key'), false);
});

test('a separate clear counts notes, rules and profiles without mixing them', () => {
  const data = {
    metadata: {
      a: { note: 'Keep this', summary: 'A summary', tags: ['one'], suggestedFolderId: 'shelf' },
      b: { tags: ['two'] },
    },
    protectionRules: { shelf: { protect: true }, drawer: { noCloud: true } },
    profiles: [{ id: 'p1', name: 'One' }, { id: 'p2', name: 'Two' }],
    checks: { a: { status: 'online' } },
    history: [{ id: 'h1' }],
  };
  assert.deepEqual(sectionClearCounts(data), {
    notes: 1, summaries: 1, tags: 2, rules: 2, profiles: 2,
    omitted: { notes: 0, rules: 0, profiles: 0 },
  });
  const next = metadataWithoutNotes(data.metadata);
  assert.deepEqual(next.a, { suggestedFolderId: 'shelf' });
  assert.deepEqual(next.b, {});
  assert.equal(sectionClearCounts({ ...data, metadata: next }).notes, 0);
  assert.equal(sectionClearCounts({ ...data, protectionRules: {} }).rules, 0);
  assert.equal(sectionClearCounts({ ...data, profiles: [] }).profiles, 0);
  assert.equal(sectionClearCounts({}).notes, 0);
  assert.equal(sectionClearCounts({}).rules, 0);
  assert.equal(sectionClearCounts({}).profiles, 0);
});

test('a cancelled download is not saved when an older file has the same name', () => {
  const name = 'bookmark-companion-data-2026-12-25-210400.json';
  assert.equal(exportDownloadSaved([
    { filename: `/tmp/${name}`, state: 'interrupted' },
    { filename: `/tmp/${name}`, state: 'complete' },
  ]), false);
  assert.equal(exportDownloadSaved([
    { filename: `/tmp/${name}`, state: 'complete' },
  ]), true);
  assert.equal(exportDownloadSaved([]), false);
});
