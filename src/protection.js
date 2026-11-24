export const RULES = ['protect', 'noCloud', 'noCheck', 'noSearch'];

export function effectiveRules(bookmark, folderMap, rules) {
  const result = Object.fromEntries(RULES.map(rule => [rule, false]));
  const visited = new Set();
  let id = bookmark.id;
  while (id && !visited.has(id)) {
    visited.add(id);
    const own = rules[id];
    for (const rule of RULES) if (own?.[rule]) result[rule] = true;
    id = id === bookmark.id ? bookmark.parentId : folderMap.get(id)?.parentId;
  }
  return result;
}

export function expandedRules(bookmarks, folders, rules, rule) {
  if (!RULES.includes(rule)) throw new Error('Invalid rule');
  const folderMap = new Map(folders.map(folder => [folder.id, folder]));
  return new Set([...bookmarks, ...folders].filter(item => effectiveRules(item, folderMap, rules)[rule]).map(item => item.id));
}
