// The "of N" denominator for the library result count. While searching, the
// population is the pool being searched (every bookmark, or the open folder),
// narrowed by the "added since access" filter when it is on. Outside a search
// it is the whole library.
export function resultPopulationTotal(query, recentOnly, pool, newOnlyIds, libraryTotal) {
  if (!query) return libraryTotal;
  if (recentOnly) return pool.filter(bookmark => newOnlyIds.has(bookmark.id)).length;
  return pool.length;
}
