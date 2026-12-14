// Live eligibility checks for explicitly initiated analysis. No Chrome, storage,
// timers, or network access is performed here; callers inject both readers.
//
// These independent reads are not a transaction with browser bookmark edits or
// the subsequent network request. Double sampling rejects observed changes
// during the reads, but cannot detect an ABA change or changes after the final
// read. Invoke immediately before EACH request, use shared locks for cooperating
// extension writers, and do not claim protection from already in-flight requests.

const FIELDS = ['id', 'title', 'url', 'parentId', 'path'];
const RULES = ['protect', 'noCloud', 'noCheck', 'noSearch'];

function error(code) {
  const result = new Error(code);
  result.code = code;
  return result;
}
function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function validString(value, max, empty = false) {
  return typeof value === 'string' && value.length <= max && (empty || value.trim().length > 0);
}
function copyExpected(ids) {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 5000) throw error('LIVE_INVALID_ARGUMENT');
  const seen = new Set();
  return ids.map(item => {
    if (!object(item) || !validString(item.id, 256) || !validString(item.title, 2048, true) ||
        !validString(item.url, 8192) || !validString(item.parentId, 256) ||
        !validString(item.path, 4096, true) || seen.has(item.id)) throw error('LIVE_INVALID_ARGUMENT');
    seen.add(item.id);
    return Object.fromEntries(FIELDS.map(field => [field, item[field]]));
  });
}
function copyRules(input) {
  if (!object(input)) throw error('LIVE_DATA_INVALID');
  const rules = new Map();
  for (const [id, entry] of Object.entries(input)) {
    if (!id || !object(entry) || Object.keys(entry).some(key => !RULES.includes(key))) throw error('LIVE_DATA_INVALID');
    const own = Object.create(null);
    for (const name of RULES) {
      if (Object.hasOwn(entry, name) && typeof entry[name] !== 'boolean') throw error('LIVE_DATA_INVALID');
      own[name] = Object.hasOwn(entry, name) && entry[name];
    }
    rules.set(id, own);
  }
  return rules;
}
function copyTree(tree) {
  if (!Array.isArray(tree) || tree.length !== 1 || !object(tree[0]) || tree[0].id !== '0') {
    throw error('LIVE_DATA_INVALID');
  }
  const nodes = new Map();
  const stack = [{ node: tree[0], parentId: undefined, path: [] }];
  while (stack.length) {
    const { node, parentId, path } = stack.pop();
    if (!object(node) || !validString(node.id, 256) || nodes.has(node.id) ||
        typeof node.title !== 'string' || node.parentId !== parentId ||
        (node.children !== undefined && !Array.isArray(node.children))) throw error('LIVE_DATA_INVALID');
    const isBookmark = node.url !== undefined;
    if (isBookmark && (!validString(node.url, 8192) || (node.children && node.children.length))) throw error('LIVE_DATA_INVALID');
    if (node.id === '0' && isBookmark) throw error('LIVE_DATA_INVALID');
    const title = isBookmark ? (String(node.title || '').trim() ? node.title : '') : node.title;
    // Match flattenBookmarks: a blank bookmark title stays blank, empty folder names stay.
    const currentPath = node.id === '0' || isBookmark ? path : [...path, title];
    nodes.set(node.id, { id: node.id, parentId, title, url: isBookmark ? node.url : undefined,
      path: path.join(' / '), isBookmark });
    if (node.children) {
      for (let i = node.children.length - 1; i >= 0; i--) {
        stack.push({ node: node.children[i], parentId: node.id, path: currentPath });
      }
    }
  }
  return nodes;
}
function evaluate(nodes, rules, expected, checks) {
  const actual = nodes.get(expected.id);
  if (!actual || !actual.isBookmark || FIELDS.some(field => actual[field] !== expected[field])) {
    throw error('LIVE_BOOKMARK_CHANGED');
  }
  const lineage = [];
  const visited = new Set();
  let node = actual;
  for (;;) {
    if (!node || visited.has(node.id)) throw error('LIVE_DATA_INVALID');
    visited.add(node.id);
    const own = rules.get(node.id);
    if (checks.noCheck && own?.noCheck) throw error('LIVE_NO_CHECK');
    if (checks.noCloud && own?.noCloud) throw error('LIVE_NO_CLOUD');
    lineage.push([node.id, node.parentId, node.title,
      checks.noCheck ? !!own?.noCheck : null, checks.noCloud ? !!own?.noCloud : null]);
    if (node.id === '0') break;
    node = nodes.get(node.parentId);
    if (!node || node.isBookmark) throw error('LIVE_DATA_INVALID');
  }
  return { item: Object.fromEntries(FIELDS.map(field => [field, actual[field]])), lineage };
}

/**
 * ids: non-empty array of original {id,title,url,parentId,path} snapshots (not
 *      strings); all five fields are required. Duplicate IDs are rejected.
 * getTree(): fresh, complete Chrome getTree()-shaped array, including root '0'.
 * getRules(): fresh protectionRules object keyed by node ID (not storage wrapper).
 * checks: {noCheck:boolean,noCloud:boolean}; both switches must be explicit.
 *
 * Both injected readers are called twice; each result is copied immediately.
 * Returns fresh, ordered, five-field validated bookmark objects. All items must
 * pass both observations; partial results are never returned. Errors contain
 * only one constant code/message: LIVE_INVALID_ARGUMENT, LIVE_READ_FAILED,
 * LIVE_DATA_INVALID, LIVE_BOOKMARK_CHANGED, LIVE_NO_CHECK, LIVE_NO_CLOUD, or
 * LIVE_STATE_CHANGED. No input, reader error, URL, credentials or cause is kept.
 */
export async function readLiveEligibility(options = {}) {
  let expected, selected, getTree, getRules;
  try {
    if (!object(options)) throw error('LIVE_INVALID_ARGUMENT');
    const { ids, checks } = options;
    ({ getTree, getRules } = options);
    if (typeof getTree !== 'function' || typeof getRules !== 'function' || !object(checks) ||
        Object.keys(checks).some(key => key !== 'noCheck' && key !== 'noCloud') ||
        !Object.hasOwn(checks, 'noCheck') || !Object.hasOwn(checks, 'noCloud') ||
        typeof checks.noCheck !== 'boolean' || typeof checks.noCloud !== 'boolean') throw error('LIVE_INVALID_ARGUMENT');
    expected = copyExpected(ids);
    selected = { noCheck: checks.noCheck, noCloud: checks.noCloud };
  } catch { throw error('LIVE_INVALID_ARGUMENT'); }

  async function read(reader, copy) {
    let value;
    try { value = await reader(); } catch { throw error('LIVE_READ_FAILED'); }
    try { return copy(value); } catch { throw error('LIVE_DATA_INVALID'); }
  }
  const firstTree = await read(getTree, copyTree);
  const firstRules = await read(getRules, copyRules);
  const secondTree = await read(getTree, copyTree);
  const secondRules = await read(getRules, copyRules);
  try {
    const first = expected.map(item => evaluate(firstTree, firstRules, item, selected));
    const second = expected.map(item => evaluate(secondTree, secondRules, item, selected));
    if (JSON.stringify(first.map(item => item.lineage)) !== JSON.stringify(second.map(item => item.lineage))) {
      throw error('LIVE_STATE_CHANGED');
    }
    return second.map(item => item.item);
  } catch (cause) {
    const allowed = ['LIVE_DATA_INVALID', 'LIVE_BOOKMARK_CHANGED', 'LIVE_NO_CHECK', 'LIVE_NO_CLOUD', 'LIVE_STATE_CHANGED'];
    throw error(allowed.includes(cause?.code) ? cause.code : 'LIVE_DATA_INVALID');
  }
}
