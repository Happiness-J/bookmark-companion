// Export and clear of extension data (settings > "Your data & permissions").
//
// Pure, dependency-injected helpers extracted from the click handlers in
// app.js so they can be tested without a browser, chrome.* APIs or the DOM.
// Behaviour intentionally matches the handlers: export carries the stored
// metadata, checks, history, protection rules, profiles and analysis job;
// clear wipes the local semantic index and resets notes, checks, activity,
// the analysis job, dismissed empty-folder rows, saved review views and
// custom local presets. It never touches Chrome bookmarks, protection rules,
// saved provider profiles, language, sort or search settings.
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

export function buildExportPayload(data = {}, exportedAt = new Date()) {
  return {
    version: 1,
    exportedAt: new Date(exportedAt).toISOString(),
    metadata: data.metadata ?? {},
    checks: data.checks ?? {},
    history: data.history ?? [],
    protectionRules: data.protectionRules ?? {},
    profiles: data.profiles ?? [],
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
export async function clearExtensionData({ store, storage }) {
  if (!store || typeof store.clearAll !== 'function') throw new Error('store unavailable');
  if (!storage || typeof storage.set !== 'function') throw new Error('storage unavailable');
  await store.clearAll();
  await storage.set({ ...CLEARED_STORAGE_STATE });
}
