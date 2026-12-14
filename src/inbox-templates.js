// Named review-inbox views: a saved scope plus filter flags.
// Applying a template only changes which rows the inbox shows. It never
// moves, removes, updates or creates bookmarks.

export const REVIEW_TEMPLATE_KEY = 'reviewTemplates';
export const REVIEW_FILTERS = ['new', 'suggestions', 'linkReview'];
export const BUILTIN_TEMPLATE_IDS = ['builtin-all', 'builtin-dead-links'];

export const BUILTIN_REVIEW_TEMPLATES = [
  { id: 'builtin-all', builtin: true, scope: 'all', filters: { new: true, suggestions: true, linkReview: true } },
  { id: 'builtin-dead-links', builtin: true, scope: 'all', filters: { new: false, suggestions: false, linkReview: true } },
];

const QUIET_LINKS = new Set(['online', 'reachable', 'skipped', 'not-checked']);

function blankFilters() {
  return { new: false, suggestions: false, linkReview: false };
}

export function normalizeFilters(filters) {
  const source = filters && typeof filters === 'object' ? filters : {};
  const next = blankFilters();
  for (const key of REVIEW_FILTERS) next[key] = source[key] === true;
  return next;
}

export function normalizeReviewTemplate(template) {
  if (!template || typeof template !== 'object') return null;
  const id = typeof template.id === 'string' ? template.id : '';
  if (!id || id.length > 80) return null;
  const builtin = BUILTIN_TEMPLATE_IDS.includes(id);
  if (builtin) {
    return BUILTIN_REVIEW_TEMPLATES.find(item => item.id === id);
  }
  const name = typeof template.name === 'string' ? template.name.trim() : '';
  if (!name || name.length > 80) return null;
  const scope = template.scope === 'all' || (typeof template.scope === 'string' && template.scope.length > 0 && template.scope.length <= 80)
    ? template.scope : 'all';
  return { id, builtin: false, name, scope, filters: normalizeFilters(template.filters) };
}

/** Built-ins first, then saved templates. Invalid rows are dropped. Cap 30 saved. */
export function listReviewTemplates(stored) {
  const custom = [];
  const seen = new Set(BUILTIN_TEMPLATE_IDS);
  for (const item of Array.isArray(stored) ? stored : []) {
    const template = normalizeReviewTemplate(item);
    if (!template || template.builtin || seen.has(template.id)) continue;
    seen.add(template.id);
    custom.push(template);
    if (custom.length >= 30) break;
  }
  return [...BUILTIN_REVIEW_TEMPLATES, ...custom];
}

export function activeReviewTemplate(templates, activeId) {
  return templates.find(item => item.id === activeId) || templates[0];
}

/**
 * Rows the inbox should show for one template.
 * linkReview keeps a stored check that still needs a look: it did not open,
 * asked for a login, was blocked, redirected, or could not be told apart.
 * A link that opened, was skipped, or was not reached this time stays out.
 */
export function filterInboxItems(bookmarks, { template, newIds, suggestionIds, checks, ancestorsOf }) {
  const source = Array.isArray(bookmarks) ? bookmarks : [];
  const filters = normalizeFilters(template?.filters);
  const any = REVIEW_FILTERS.some(key => filters[key]);
  const news = newIds instanceof Set ? newIds : new Set(newIds || []);
  const suggestions = suggestionIds instanceof Set ? suggestionIds : new Set(suggestionIds || []);
  const stored = checks && typeof checks === 'object' ? checks : {};
  const scope = template?.scope || 'all';
  return source.filter(item => item && matchesTemplate(item, { filters, any, news, suggestions, checks: stored, scope, ancestorsOf }));
}

function inScope(item, scope, ancestorsOf) {
  if (!scope || scope === 'all') return true;
  if (typeof ancestorsOf === 'function') return ancestorsOf(item).includes(scope);
  const chain = item.ancestorIds;
  if (Array.isArray(chain)) return chain.includes(scope) || item.parentId === scope;
  return item.parentId === scope;
}

function matchesTemplate(item, { filters, any, news, suggestions, checks, scope, ancestorsOf }) {
  if (!inScope(item, scope, ancestorsOf)) return false;
  if (!any) return false;
  const check = checks[item.id];
  const linkReview = Boolean(check) && !QUIET_LINKS.has(check.status || check.kind);
  return (filters.new && news.has(item.id))
    || (filters.suggestions && suggestions.has(item.id))
    || (filters.linkReview && linkReview);
}

export function saveReviewTemplate(stored, { name, scope, filters, id }) {
  const templates = listReviewTemplates(stored).filter(item => !item.builtin);
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!cleanName || cleanName.length > 80) throw new Error('invalid name');
  const next = normalizeReviewTemplate({
    id: id || (globalThis.crypto?.randomUUID?.() || `tmpl-${Date.now()}`),
    name: cleanName,
    scope: scope || 'all',
    filters,
  });
  if (!next || next.builtin) throw new Error('invalid template');
  const without = templates.filter(item => item.id !== next.id && item.name !== next.name);
  return [next, ...without].slice(0, 30);
}

export function renameReviewTemplate(stored, id, name) {
  const templates = listReviewTemplates(stored).filter(item => !item.builtin);
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!cleanName || cleanName.length > 80) throw new Error('invalid name');
  if (BUILTIN_TEMPLATE_IDS.includes(id)) throw new Error('builtin');
  if (!templates.some(item => item.id === id)) throw new Error('missing');
  if (templates.some(item => item.id !== id && item.name === cleanName)) throw new Error('duplicate name');
  return templates.map(item => item.id === id ? { ...item, name: cleanName } : item);
}

export function deleteReviewTemplate(stored, id) {
  if (BUILTIN_TEMPLATE_IDS.includes(id)) throw new Error('builtin');
  return listReviewTemplates(stored).filter(item => !item.builtin && item.id !== id);
}
