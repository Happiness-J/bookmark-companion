// Local OpenAI-compatible presets. Applying one only fills the settings form.
// It does not contact a model, save settings, or change bookmarks.

export const LOCAL_PRESET_KEY = 'localModelPresets';

const OLLAMA = 'http://localhost:11434/v1';
const LM_STUDIO = 'http://localhost:1234/v1';

export const BUILTIN_LOCAL_PRESETS = [
  { id: 'builtin-ollama-llama', builtin: true, endpoint: OLLAMA, model: 'llama3.1' },
  { id: 'builtin-ollama-qwen', builtin: true, endpoint: OLLAMA, model: 'qwen2.5' },
  { id: 'builtin-ollama-mistral', builtin: true, endpoint: OLLAMA, model: 'mistral' },
  { id: 'builtin-lmstudio-llama', builtin: true, endpoint: LM_STUDIO, model: 'llama3.1' },
  { id: 'builtin-lmstudio-qwen', builtin: true, endpoint: LM_STUDIO, model: 'qwen2.5' },
  { id: 'builtin-lmstudio-mistral', builtin: true, endpoint: LM_STUDIO, model: 'mistral' },
];

export const BUILTIN_LOCAL_PRESET_IDS = BUILTIN_LOCAL_PRESETS.map(item => item.id);

export function isBuiltinLocalPreset(id) {
  return BUILTIN_LOCAL_PRESET_IDS.includes(id);
}

function cleanText(value, max) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > max) return '';
  return text;
}

/** http(s) base URL only. No credentials, no non-http schemes. */
export function normalizeEndpoint(value) {
  const text = cleanText(value, 300);
  if (!text) return '';
  let url;
  try { url = new URL(text); } catch { return ''; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
  if (url.username || url.password) return '';
  return text;
}

export function normalizeModelName(value) {
  return cleanText(value, 120);
}

export function normalizeLocalModelPreset(preset) {
  if (!preset || typeof preset !== 'object') return null;
  const id = cleanText(preset.id, 80);
  if (!id) return null;
  if (isBuiltinLocalPreset(id)) return BUILTIN_LOCAL_PRESETS.find(item => item.id === id);
  const name = cleanText(preset.name, 80);
  const endpoint = normalizeEndpoint(preset.endpoint);
  const model = normalizeModelName(preset.model);
  if (!name || !endpoint || !model) return null;
  return { id, builtin: false, name, endpoint, model };
}

/** Built-ins first, then saved presets. Invalid rows are dropped. Cap 30 saved. */
export function listLocalModelPresets(stored) {
  const custom = [];
  const seen = new Set(BUILTIN_LOCAL_PRESET_IDS);
  for (const item of Array.isArray(stored) ? stored : []) {
    const preset = normalizeLocalModelPreset(item);
    if (!preset || preset.builtin || seen.has(preset.id)) continue;
    seen.add(preset.id);
    custom.push(preset);
    if (custom.length >= 30) break;
  }
  return [...BUILTIN_LOCAL_PRESETS, ...custom];
}

/**
 * Form fields for one preset. The key is always cleared.
 * Callers write these into inputs; they do not persist or send a request.
 */
export function applyLocalModelPreset(preset) {
  const found = normalizeLocalModelPreset(preset);
  if (!found) throw new Error('missing');
  return { endpoint: found.endpoint, model: found.model, apiKey: '' };
}

export function saveLocalModelPreset(stored, { name, endpoint, model, id }) {
  const presets = listLocalModelPresets(stored).filter(item => !item.builtin);
  const cleanName = cleanText(name, 80);
  if (!cleanName) throw new Error('invalid name');
  const next = normalizeLocalModelPreset({
    id: id || (globalThis.crypto?.randomUUID?.() || `preset-${Date.now()}`),
    name: cleanName,
    endpoint,
    model,
  });
  if (!next || next.builtin) throw new Error('invalid preset');
  const without = presets.filter(item => item.id !== next.id && item.name !== next.name);
  return [next, ...without].slice(0, 30);
}

export function renameLocalModelPreset(stored, id, name) {
  const presets = listLocalModelPresets(stored).filter(item => !item.builtin);
  const cleanName = cleanText(name, 80);
  if (!cleanName) throw new Error('invalid name');
  if (isBuiltinLocalPreset(id)) throw new Error('builtin');
  if (!presets.some(item => item.id === id)) throw new Error('missing');
  if (presets.some(item => item.id !== id && item.name === cleanName)) throw new Error('duplicate name');
  return presets.map(item => item.id === id ? { ...item, name: cleanName } : item);
}

export function deleteLocalModelPreset(stored, id) {
  if (isBuiltinLocalPreset(id)) throw new Error('builtin');
  return listLocalModelPresets(stored).filter(item => !item.builtin && item.id !== id);
}
