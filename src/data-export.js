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

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readableMetadataEntry(entry) {
  if (!isRecord(entry)) return null;
  const next = { ...entry };
  let partial = false;
  if (entry.note != null && typeof entry.note !== 'string') { delete next.note; partial = true; }
  if (entry.summary != null && typeof entry.summary !== 'string') { delete next.summary; partial = true; }
  if (entry.tags != null && !Array.isArray(entry.tags)) { delete next.tags; partial = true; }
  else if (Array.isArray(entry.tags)) {
    const tags = entry.tags.filter(tag => typeof tag === 'string' && tag.trim());
    if (entry.tags.some(tag => typeof tag !== 'string')) partial = true;
    if (tags.length) next.tags = tags;
    else delete next.tags;
  }
if ('apiKey' in next || 'key' in next) { delete next.apiKey; delete next.key; }
  const keptField = (typeof next.note === 'string' && next.note.trim())
    || (typeof next.summary === 'string' && next.summary.trim())
    || (Array.isArray(next.tags) && next.tags.length);
  if (!keptField) return { entry: null, partial };
  return { entry: next, partial };
}

function metadataFieldCounts(entry) {
  const readable = readableMetadataEntry(entry);
  const kept = readable?.entry;
  return {
    note: Boolean(kept && typeof kept.note === 'string' && kept.note.trim()),
    summary: Boolean(kept && typeof kept.summary === 'string' && kept.summary.trim()),
    tags: Boolean(kept && Array.isArray(kept.tags) && kept.tags.length),
  };
}

function readableCheck(check) {
  return isRecord(check) && typeof (check.kind || check.status) === 'string' ? check : null;
}

function readableHistory(item) {
  return isRecord(item) ? item : null;
}

function readableRule(rule) {
  return isRecord(rule) ? rule : null;
}

function exportedProfiles(value) {
  const profiles = [];
  let omittedForKey = 0;
  let omittedBad = 0;
  if (!Array.isArray(value)) return { profiles, omittedForKey, omittedBad: value == null ? 0 : 1 };
  for (const item of value) {
    if (!isRecord(item)) { omittedBad += 1; continue; }
    if ('apiKey' in item || 'key' in item) {
      omittedForKey += 1;
      continue;
    }
    const copy = { ...item };
    delete copy.apiKey;
    delete copy.key;
    profiles.push(copy);
  }
  return { profiles, omittedForKey, omittedBad };
}

function exportedMetadata(value) {
  const metadata = {};
  let omitted = 0;
  let partial = 0;
  if (!isRecord(value)) return { metadata, omitted: value == null ? 0 : 1, partial };
  for (const [id, entry] of Object.entries(value)) {
    const readable = readableMetadataEntry(entry);
    if (!readable) { omitted += 1; continue; }
    metadata[id] = readable.entry;
    if (readable.partial) partial += 1;
  }
  return { metadata, omitted, partial };
}

function exportedChecks(value) {
  const checks = {};
  let omitted = 0;
  if (!isRecord(value)) return { checks, omitted: value == null ? 0 : 1 };
  for (const [id, check] of Object.entries(value)) {
    const readable = readableCheck(check);
    if (!readable) { omitted += 1; continue; }
    checks[id] = readable;
  }
  return { checks, omitted };
}

function exportedHistory(value) {
  if (!Array.isArray(value)) return { history: [], omitted: value == null ? 0 : 1 };
  const history = [];
  let omitted = 0;
  for (const item of value) {
    const readable = readableHistory(item);
    if (!readable) { omitted += 1; continue; }
    history.push(readable);
  }
  return { history, omitted };
}

function exportedRules(value) {
  const rules = {};
  let omitted = 0;
  if (!isRecord(value)) return { rules, omitted: value == null ? 0 : 1 };
  for (const [id, rule] of Object.entries(value)) {
    const readable = readableRule(rule);
    if (!readable) { omitted += 1; continue; }
    rules[id] = readable;
  }
  return { rules, omitted };
}

export function buildExportPayload(data = {}, exportedAt = new Date()) {
  const metadata = exportedMetadata(data.metadata);
  const checks = exportedChecks(data.checks);
  const history = exportedHistory(data.history);
  const rules = exportedRules(data.protectionRules);
  const profiles = exportedProfiles(data.profiles);
  const jobBad = data.analysisJob != null && !isRecord(data.analysisJob);
  return {
    version: 1,
    exportedAt: new Date(exportedAt).toISOString(),
    metadata: metadata.metadata,
    checks: checks.checks,
    history: history.history,
    protectionRules: rules.rules,
    profiles: profiles.profiles,
    profilesOmittedForKey: profiles.omittedForKey,
    omittedBad: {
      notes: metadata.omitted,
      partialNotes: metadata.partial,
      checks: checks.omitted,
      activity: history.omitted,
      rules: rules.omitted,
      profiles: profiles.omittedBad,
      analysis: jobBad ? 1 : 0,
    },
    analysisJob: isRecord(data.analysisJob) ? data.analysisJob : null,
  };
}

export function serializeExportPayload(payload) {
  return JSON.stringify(payload, null, 2);
}

// downloads.search returns the newest match first. An older file from the same
// minute still ends with this name, so only the newest row can say this export
// was saved. A cancelled or failed row does not.
export function exportDownloadSaved(items) {
  const [latest] = Array.isArray(items) ? items : [];
  return Boolean(latest && (latest.state === 'complete' || latest.state === 'in_progress'));
}

// Local clock. A caller that passes the same second again gets the next
// suffix, so a later export is not named after an earlier download.
const extensionDataExportCounts = new Map();
export function extensionDataExportFilename(date = new Date()) {
  const value = new Date(date);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  const hour = String(value.getHours()).padStart(2, '0');
  const minute = String(value.getMinutes()).padStart(2, '0');
  const second = String(value.getSeconds()).padStart(2, '0');
  const stamp = `${year}-${month}-${day}-${hour}${minute}${second}`;
  const seen = extensionDataExportCounts.get(stamp) || 0;
  extensionDataExportCounts.set(stamp, seen + 1);
  const suffix = seen ? `-${seen}` : '';
  return `bookmark-companion-data-${stamp}${suffix}.json`;
}

// Clears the IndexedDB semantic index first, then resets the stored
// extension data. Storage is left untouched when the index clear fails,
// mirroring the handler's await order. `store` is the object returned by
// createIndexedDBSemanticStore; `storage` is chrome.storage.local.
function listedCount(value, readable) {
  if (Array.isArray(value)) return value.filter(item => readable(item)).length;
  if (isRecord(value)) return Object.values(value).filter(item => readable(item)).length;
  return 0;
}

function omittedCount(value, readable) {
  if (value == null) return 0;
  if (Array.isArray(value)) return value.filter(item => !readable(item)).length;
  if (isRecord(value)) return Object.values(value).filter(item => !readable(item)).length;
  return 1;
}

function omittedMetadataCount(value) {
  return omittedCount(value, item => {
    const readable = readableMetadataEntry(item);
    if (!readable) return false;
    if (!readable.partial) return true;
    return Boolean(readable.entry);
  });
}

// Counts shown in the clear confirmation. Each number is the stored rows for
// that section, not Chrome bookmarks. The index count is every local vector,
// across services and models, because clear removes the whole index.
export function clearDataCounts(data = {}, indexRows = 0) {
  const metadata = isRecord(data.metadata) ? data.metadata : {};
  let notes = 0;
  let summaries = 0;
  let tags = 0;
  for (const entry of Object.values(metadata)) {
    const fields = metadataFieldCounts(entry);
    if (fields.note) notes += 1;
    if (fields.summary) summaries += 1;
    if (fields.tags) tags += 1;
  }
  const rows = Number.isInteger(indexRows) && indexRows > 0 ? indexRows : 0;
  const readableView = isRecord;
  const readablePreset = isRecord;
  const readableEmpty = isRecord;
  return {
    notes,
    summaries,
    tags,
    checks: listedCount(data.checks, readableCheck),
    activity: listedCount(data.history, readableHistory),
    analysis: isRecord(data.analysisJob) ? 1 : 0,
    index: rows,
    emptyFolders: listedCount(data.emptyFolderActions, readableEmpty),
    views: listedCount(data.reviewTemplates, readableView),
    presets: listedCount(data.localModelPresets, readablePreset),
    omitted: {
      notes: omittedMetadataCount(data.metadata),
      checks: omittedCount(data.checks, readableCheck),
      activity: omittedCount(data.history, readableHistory),
      analysis: data.analysisJob != null && !isRecord(data.analysisJob) ? 1 : 0,
      emptyFolders: omittedCount(data.emptyFolderActions, readableEmpty),
      views: omittedCount(data.reviewTemplates, readableView),
      presets: omittedCount(data.localModelPresets, readablePreset),
    },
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
  const metadata = isRecord(data.metadata) ? data.metadata : {};
  let notes = 0;
  let summaries = 0;
  let tags = 0;
  for (const entry of Object.values(metadata)) {
    const fields = metadataFieldCounts(entry);
    if (fields.note) notes += 1;
    if (fields.summary) summaries += 1;
    if (fields.tags) tags += 1;
  }
  const rules = listedCount(data.protectionRules, readableRule);
  const profiles = listedCount(data.profiles, isRecord);
  return {
    notes,
    summaries,
    tags,
    rules,
    profiles,
    omitted: {
      notes: Object.values(metadata).filter(item => {
        const readable = readableMetadataEntry(item);
        return !readable || readable.partial || !readable.entry;
      }).length + (isRecord(data.metadata) ? 0 : (data.metadata == null ? 0 : 1)),
      rules: omittedCount(data.protectionRules, readableRule),
      profiles: omittedCount(data.profiles, isRecord),
    },
  };
}

export function exportSectionCounts(data = {}, payload = null) {
  const built = payload || buildExportPayload(data);
  const metadata = isRecord(built.metadata) ? built.metadata : {};
  let notes = 0;
  let summaries = 0;
  let tags = 0;
  for (const entry of Object.values(metadata)) {
    if (!isRecord(entry)) continue;
    if (typeof entry.note === 'string' && entry.note.trim()) notes += 1;
    if (typeof entry.summary === 'string' && entry.summary.trim()) summaries += 1;
    if (Array.isArray(entry.tags) && entry.tags.some(tag => String(tag).trim())) tags += 1;
  }
  const checks = isRecord(built.checks) ? Object.keys(built.checks).length : 0;
  const activity = Array.isArray(built.history) ? built.history.length : 0;
  const rules = isRecord(built.protectionRules) ? Object.keys(built.protectionRules).length : 0;
  const profiles = Array.isArray(built.profiles) ? built.profiles.length : 0;
  const omitted = Number(built.profilesOmittedForKey) || 0;
  const bad = isRecord(built.omittedBad) ? built.omittedBad : {};
  return {
    notes, summaries, tags, checks, activity, rules, profiles, omitted,
    omittedBad: {
      notes: Number(bad.notes) || 0,
      partialNotes: Number(bad.partialNotes) || 0,
      checks: Number(bad.checks) || 0,
      activity: Number(bad.activity) || 0,
      rules: Number(bad.rules) || 0,
      profiles: Number(bad.profiles) || 0,
      analysis: Number(bad.analysis) || 0,
    },
  };
}
