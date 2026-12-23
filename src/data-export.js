// Export and clear of extension data (settings > "Your data & permissions").
//
// Pure, dependency-injected helpers extracted from the click handlers in
// app.js so they can be tested without a browser, chrome.* APIs or the DOM.
// Behaviour intentionally matches the handlers: export carries the stored
// metadata, checks, history, protection rules, profiles without a key, and analysis job;
// clear wipes the local semantic index and resets notes, checks, activity,
// the analysis job, dismissed empty-folder rows, saved review views and
// custom local presets. It never touches Chrome bookmarks, protection rules,
// saved provider profiles, language, sort, fetch page content or search settings.
export const EXPORT_KEYS = ['metadata', 'checks', 'history', 'protectionRules', 'profiles', 'analysisJob'];

// Exact storage patch applied by "Delete extension data".
// semanticIndex is a legacy key: nothing ever writes it a value (the real semantic
// index lives in the IndexedDB store), but clearing still resets it to null for old
// installs; the data-export test asserts this reset, so the key stays here.
export const CLEARED_STORAGE_STATE = {
  metadata: {},
  checks: {},
  history: [],
  analysisJob: null,
  semanticIndex: null,
  emptyFolderActions: {},
  reviewTemplates: [],
  localModelPresets: [],
};

function exportedProfiles(value) {
  const profiles = [];
  let omittedForKey = 0;
  const list = Array.isArray(value) ? value : [];
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    if ('apiKey' in item || 'key' in item) {
      omittedForKey += 1;
      continue;
    }
    const copy = { ...item };
    delete copy.apiKey;
    delete copy.key;
    profiles.push(copy);
  }
  return { profiles, omittedForKey };
}

export function buildExportPayload(data = {}, exportedAt = new Date()) {
  const profiles = exportedProfiles(data.profiles);
  return {
    version: 1,
    exportedAt: new Date(exportedAt).toISOString(),
    metadata: data.metadata ?? {},
    checks: data.checks ?? {},
    history: data.history ?? [],
    protectionRules: data.protectionRules ?? {},
    profiles: profiles.profiles,
    profilesOmittedForKey: profiles.omittedForKey,
    analysisJob: data.analysisJob ?? null,
  };
}

export function serializeExportPayload(payload) {
  return JSON.stringify(payload, null, 2);
}

// Local clock, same fields as the bookmark HTML filename, so two exports in
// the same minute do not share a name and the toast can name this file.
export function extensionDataExportFilename(date = new Date()) {
  const value = new Date(date);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  const hour = String(value.getHours()).padStart(2, '0');
  const minute = String(value.getMinutes()).padStart(2, '0');
  return `bookmark-companion-data-${year}-${month}-${day}-${hour}${minute}.json`;
}

// Clears the IndexedDB semantic index first, then resets the stored
// extension data. Storage is left untouched when the index clear fails,
// mirroring the handler's await order. `store` is the object returned by
// createIndexedDBSemanticStore; `storage` is chrome.storage.local.
function listedCount(value) {
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === 'object') return Object.keys(value).length;
  return value ? 1 : 0;
}

// Counts shown in the clear confirmation. Each number is the stored rows for
// that section, not Chrome bookmarks. The index count is every local vector,
// across services and models, because clear removes the whole index.
export function clearDataCounts(data = {}, indexRows = 0) {
  const metadata = data.metadata && typeof data.metadata === 'object' ? data.metadata : {};
  let notes = 0;
  let summaries = 0;
  let tags = 0;
  for (const entry of Object.values(metadata)) {
    if (!entry || typeof entry !== 'object') continue;
    if (typeof entry.note === 'string' && entry.note.trim()) notes += 1;
    if (typeof entry.summary === 'string' && entry.summary.trim()) summaries += 1;
    if (Array.isArray(entry.tags) && entry.tags.some(tag => String(tag).trim())) tags += 1;
  }
  const rows = Number.isInteger(indexRows) && indexRows > 0 ? indexRows : 0;
  return {
    notes,
    summaries,
    tags,
    checks: listedCount(data.checks),
    activity: listedCount(data.history),
    analysis: data.analysisJob ? 1 : 0,
    index: rows,
    emptyFolders: listedCount(data.emptyFolderActions),
    views: listedCount(data.reviewTemplates),
    presets: listedCount(data.localModelPresets),
  };
}

export async function clearExtensionData({ store, storage, onIndexCleared } = {}) {
  if (!store || typeof store.clearAll !== 'function') throw new Error('store unavailable');
  if (!storage || typeof storage.set !== 'function') throw new Error('storage unavailable');
  await store.clearAll();
  if (typeof onIndexCleared === 'function') onIndexCleared();
  await storage.set({ ...CLEARED_STORAGE_STATE });
}

export function metadataWithoutNotes(metadata = {}) {
  const source = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {};
  const next = {};
  for (const [id, entry] of Object.entries(source)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const copy = { ...entry };
    delete copy.note;
    delete copy.summary;
    delete copy.tags;
    next[id] = copy;
  }
  return next;
}

export function sectionClearCounts(data = {}) {
  const metadata = data.metadata && typeof data.metadata === 'object' ? data.metadata : {};
  let notes = 0;
  let summaries = 0;
  let tags = 0;
  for (const entry of Object.values(metadata)) {
    if (!entry || typeof entry !== 'object') continue;
    if (typeof entry.note === 'string' && entry.note.trim()) notes += 1;
    if (typeof entry.summary === 'string' && entry.summary.trim()) summaries += 1;
    if (Array.isArray(entry.tags) && entry.tags.some(tag => String(tag).trim())) tags += 1;
  }
  const rules = data.protectionRules && typeof data.protectionRules === 'object' && !Array.isArray(data.protectionRules)
    ? Object.keys(data.protectionRules).length
    : 0;
  const profiles = Array.isArray(data.profiles) ? data.profiles.length : 0;
  return { notes, summaries, tags, rules, profiles };
}

export function exportSectionCounts(data = {}, payload = null) {
  const built = payload || buildExportPayload(data);
  const metadata = built.metadata && typeof built.metadata === 'object' ? built.metadata : {};
  let notes = 0;
  let summaries = 0;
  let tags = 0;
  for (const entry of Object.values(metadata)) {
    if (!entry || typeof entry !== 'object') continue;
    if (typeof entry.note === 'string' && entry.note.trim()) notes += 1;
    if (typeof entry.summary === 'string' && entry.summary.trim()) summaries += 1;
    if (Array.isArray(entry.tags) && entry.tags.some(tag => String(tag).trim())) tags += 1;
  }
  const checks = built.checks && typeof built.checks === 'object' ? Object.keys(built.checks).length : 0;
  const activity = Array.isArray(built.history) ? built.history.length : 0;
  const rules = built.protectionRules && typeof built.protectionRules === 'object' ? Object.keys(built.protectionRules).length : 0;
  const profiles = Array.isArray(built.profiles) ? built.profiles.length : 0;
  const omitted = Number(built.profilesOmittedForKey) || 0;
  return { notes, summaries, tags, checks, activity, rules, profiles, omitted };
}
