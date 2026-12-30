// Fuzzy search + keyboard selection for the in-library search box.
//
// Pure functions only: no DOM, no chrome APIs, no network calls. The popup
// wires this module into the existing library search (src/app.js
// renderLibrary / #search-input); see the wiring patch in the task result
// for the exact integration. Matching covers title, URL, folder path and
// notes (a note the person wrote, plus the stored summary and tags).
//
// Matching model: every whitespace-separated token must match at least one
// field. A token matches a field when it appears as a substring (exact),
// as an ordered subsequence (fuzzy: characters in order, gaps allowed, so
// omissions such as "gthb" still find "GitHub"), or, for a Latin word of
// four letters or more, with exactly one extra, missing, swapped, or
// wrong letter ("githbu" still finds "GitHub"). Exact substring matches
// always outrank subsequence matches, which outrank that one-edit typo.
// Title matches outrank URL matches, which outrank path/notes matches.

export const FIELD_WEIGHTS = Object.freeze({ title: 3, url: 2, path: 1, notes: 1 });

// Exact-substring scores live above every subsequence score so that an exact
// hit can never lose to a fuzzy one, however long the fuzzy needle is.
const EXACT_BASE_SCORE = 10000;
const FUZZY_MAX_SCORE = 9000;
const TYPO_MAX_SCORE = 80;

function normalizeText(value) {
  return String(value || '').trim().toLocaleLowerCase();
}

// CJK characters have no spaces between words. A run of them has to appear
// together in one field ("代码托管" does not match a title that only has 代
// and 托 somewhere else). Spaced tokens stay as typed.
export function searchTokens(query) {
  return normalizeText(query).split(/\s+/).filter(Boolean);
}

function isCjkRun(token) {
  const chars = [...token];
  return chars.length > 1 && chars.every(char => /\p{Script=Han}/u.test(char));
}

function isWordChar(char) {
  return /[\p{L}\p{N}]/u.test(char);
}

function atWordBoundary(text, index) {
  return index === 0 || !isWordChar(text[index - 1]);
}

// A reason names a field only when the word stands on its own. "note" still
// matches a note, and does not also claim the address just because the host
// is "notes.example". Search ranking can still use a shorter piece.
function exactWordScore(needle, text) {
  const query = normalizeText(needle);
  const haystack = normalizeText(text);
  if (!query || !haystack) return null;
  // Chinese has no spaces between words, so a phrase can sit against the
  // next character. A Latin word has to end where the letters end.
  if ([...query].some(char => /\p{Script=Han}/u.test(char))) return exactFieldScore(query, haystack);
  let from = 0;
  while (from <= haystack.length) {
    const exactAt = haystack.indexOf(query, from);
    if (exactAt === -1) return null;
    const end = exactAt + query.length;
    if (atWordBoundary(haystack, exactAt) && (end >= haystack.length || !isWordChar(haystack[end]))) {
      let score = EXACT_BASE_SCORE + query.length;
      if (exactAt === 0) score += 100;
      else score += 50;
      return score;
    }
    from = exactAt + 1;
  }
  return null;
}

// Score of `needle` against one field `text`; null when it does not match.
// Exact substring: 10000 + start bonuses. Subsequence: 100 + per-character
// points + consecutive-run and word-boundary bonuses - gap penalties,
// capped below the exact band.
export function exactFieldScore(needle, text) {
  const query = normalizeText(needle);
  const haystack = normalizeText(text);
  if (!query || !haystack) return null;
  const exactAt = haystack.indexOf(query);
  if (exactAt === -1) return null;
  let score = EXACT_BASE_SCORE + query.length;
  if (exactAt === 0) score += 100;
  else if (atWordBoundary(haystack, exactAt)) score += 50;
  return score;
}

function hasLiteralMark(value) {
  return /[^\p{L}\p{N}\s]/u.test(value);
}

export function fuzzyFieldScore(needle, text) {
  const query = normalizeText(needle);
  const haystack = normalizeText(text);
  if (!query || !haystack) return null;
  const exact = exactFieldScore(query, haystack);
  if (exact !== null) return exact;
  // Quotes, brackets and other marks stay literal. A subsequence would treat
  // "" or () as characters that may sit apart, and match a title that never
  // contains that pair. An exact substring above still finds them.
  if (hasLiteralMark(query)) return null;
  let score = 100;
  let haystackIndex = 0;
  let previousMatch = -2;
  let firstMatch = -1;
  let lastMatch = -1;
  for (let i = 0; i < query.length; i += 1) {
    const wanted = query[i];
    let found = -1;
    for (let j = haystackIndex; j < haystack.length; j += 1) {
      if (haystack[j] === wanted) { found = j; break; }
    }
    if (found === -1) return null;
    if (firstMatch === -1) firstMatch = found;
    if (found === previousMatch + 1) score += 15;
    if (atWordBoundary(haystack, found)) score += 20;
    score += 10;
    previousMatch = found;
    lastMatch = found;
    haystackIndex = found + 1;
  }
  score -= (lastMatch - firstMatch + 1 - query.length) * 2;
  return Math.min(score, FUZZY_MAX_SCORE);
}

// One wrong, extra, missing, or swapped letter. Latin words of four letters
// or more only, so a short fragment does not pull in unrelated titles.
// The score stays under every subsequence hit.
function typoFieldScore(needle, text) {
  const query = normalizeText(needle);
  const haystack = normalizeText(text);
  if (query.length < 4 || !haystack) return null;
  if ([...query].some(char => !/[a-z0-9]/i.test(char))) return null;
  let best = null;
  const consider = (word, start) => {
    if (!oneEditApart(query, word)) return;
    let score = 40 + Math.max(query.length, word.length);
    if (start === 0) score += 8;
    if (best === null || score > best) best = score;
  };
  let word = '';
  let start = 0;
  for (let index = 0; index <= haystack.length; index += 1) {
    const char = haystack[index] || ' ';
    if (/[a-z0-9]/i.test(char)) {
      if (!word) start = index;
      word += char;
    } else if (word) {
      consider(word, start);
      word = '';
    }
  }
  return best === null ? null : Math.min(best, TYPO_MAX_SCORE);
}

function oneEditApart(left, right) {
  if (left === right) return false;
  const gap = left.length - right.length;
  if (Math.abs(gap) > 1) return false;
  if (gap === 0) {
    let swapped = false;
    for (let index = 0; index < left.length; index += 1) {
      if (left[index] === right[index]) continue;
      if (swapped) return false;
      const transposed = index + 1 < left.length && left[index] === right[index + 1] && left[index + 1] === right[index];
      swapped = true;
      if (transposed) index += 1;
    }
    return swapped;
  }
  const longer = gap > 0 ? left : right;
  const shorter = gap > 0 ? right : left;
  let offset = 0;
  for (let index = 0; index < shorter.length; index += 1) {
    if (shorter[index] !== longer[index + offset]) {
      if (offset) return false;
      offset = 1;
      if (shorter[index] !== longer[index + offset]) return false;
    }
  }
  return true;
}

function bookmarkFields(bookmark, metadataEntry = {}) {
  const tags = (Array.isArray(metadataEntry.tags) ? metadataEntry.tags : [])
    .filter(value => typeof value === 'string' && value.trim()).join(' ');
  return {
    title: bookmark.title || '',
    url: bookmark.url || '',
    path: bookmark.path || '',
    // Kept as one field for ranking. The reason line splits them again.
    notes: [metadataEntry.note, metadataEntry.summary, tags].filter(value => typeof value === 'string' && value.trim()).join(' '),
    note: typeof metadataEntry.note === 'string' ? metadataEntry.note : '',
    summary: typeof metadataEntry.summary === 'string' ? metadataEntry.summary : '',
    tags,
  };
}

// Best weighted field score for one token against one bookmark; null when
// the token matches no field.
export function scoreTokenForBookmark(token, bookmark, metadataEntry = {}) {
  const fields = bookmarkFields(bookmark, metadataEntry);
  let best = null;
  for (const [field, weight] of Object.entries(FIELD_WEIGHTS)) {
    const fuzzyScore = fuzzyFieldScore(token, fields[field]);
    const fieldScore = fuzzyScore !== null && fuzzyScore >= EXACT_BASE_SCORE
      ? fuzzyScore
      : (typoFieldScore(token, fields[field]) ?? fuzzyScore);
    if (fieldScore === null) continue;
    const weighted = fieldScore * weight;
    if (best === null || weighted > best) best = weighted;
  }
  return best;
}

const MATCH_LABELS = Object.freeze({
  en: { title: 'title', url: 'address', path: 'folder', note: 'note', summary: 'summary', tags: 'tag' },
  zh: { title: '标题', url: '网址', path: '目录', note: '笔记', summary: '摘要', tags: '标签' }
});
const REASON_FIELDS = Object.freeze(['title', 'url', 'path', 'note', 'summary', 'tags']);

// Which fields a query actually hit, in reading order. A word can land in
// a different field from the next word. Name every field that holds one of
// them. A note the person wrote, an AI summary and tags stay separate.
// Ranking still treats them as one notes field. Language picks the words.
export function matchReasons(query, bookmark, metadataEntry = {}, language = 'en') {
  const tokens = searchTokens(query);
  if (!tokens.length || !bookmark) return [];
  const fields = bookmarkFields(bookmark, metadataEntry);
  const labels = MATCH_LABELS[language] || MATCH_LABELS.en;
  const hits = [];
  for (const field of REASON_FIELDS) {
    if (tokens.some(token => exactWordScore(token, fields[field]) !== null)) hits.push(labels[field]);
  }
  return hits;
}

// Fuzzy library search. Every token must match; results are ranked by total
// score (descending), then by title. Returned items keep the bookmark shape
// with an added numeric `score`, matching searchBookmarks() in core.js.
export function fuzzySearchBookmarks(query, bookmarks, metadata = {}, limit = bookmarks.length) {
  const tokens = searchTokens(query);
  if (!tokens.length || !Array.isArray(bookmarks)) return [];
  const results = [];
  for (const bookmark of bookmarks) {
    if (!bookmark || typeof bookmark !== 'object') continue;
    const entry = metadata[bookmark.id] || {};
    let total = 0;
    let matched = true;
    for (const token of tokens) {
      const tokenScore = isCjkRun(token)
        ? (() => {
          const fields = bookmarkFields(bookmark, entry);
          let best = null;
          for (const [field, weight] of Object.entries(FIELD_WEIGHTS)) {
            const fieldScore = exactFieldScore(token, fields[field]);
            if (fieldScore === null) continue;
            const weighted = fieldScore * weight;
            if (best === null || weighted > best) best = weighted;
          }
          return best;
        })()
        : scoreTokenForBookmark(token, bookmark, entry);
      if (tokenScore === null) { matched = false; break; }
      total += tokenScore;
    }
    if (matched) results.push({ ...bookmark, score: total });
  }
  return results
    .sort((a, b) => b.score - a.score || String(a.title || '').localeCompare(String(b.title || '')))
    .slice(0, Math.max(0, limit));
}

// Exact results first, then fuzzy-only results (deduped by bookmark id).
// This is how the popup combines the existing exact search with the fuzzy
// enhancement: exact matches keep their order, fuzzy matches extend the list.
export function mergeRankedResults(exactResults, fuzzyResults) {
  const seen = new Set((exactResults || []).map(item => item && item.id));
  const merged = [...(exactResults || [])];
  for (const item of fuzzyResults || []) {
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

// --- Keyboard selection (pure; the popup owns the DOM wiring) ------------

// Next selected index for a navigation key. -1 means "nothing selected".
// ArrowDown/ArrowUp move and wrap around; Home/End jump to the ends; any
// other key leaves the selection unchanged. With no results the answer is
// always -1.
export function moveSelectionIndex(key, currentIndex, count) {
  if (!Number.isFinite(count) || count <= 0) return -1;
  if (key === 'ArrowDown') {
    return currentIndex < 0 ? 0 : (currentIndex + 1) % count;
  }
  if (key === 'ArrowUp') {
    return currentIndex < 0 ? count - 1 : (currentIndex - 1 + count) % count;
  }
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return currentIndex;
}

export function isSelectionKey(key) {
  return key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End';
}

// Enter opens the selected result; with nothing selected there is nothing
// to open, so the popup leaves the key alone.
export function shouldOpenSelection(key, currentIndex) {
  return key === 'Enter' && Number.isInteger(currentIndex) && currentIndex >= 0;
}

// Small state holder for the popup: reset it whenever the result list is
// re-rendered (new query, new scope, new page of results).
export function createSelectionState() {
  let index = -1;
  let count = 0;
  return {
    get index() { return index; },
    get count() { return count; },
    reset(nextCount) {
      count = Math.max(0, nextCount || 0);
      index = -1;
    },
    clear() {
      index = -1;
      return index;
    },
    move(key) {
      index = moveSelectionIndex(key, index, count);
      return index;
    },
    shouldOpen(key) {
      return shouldOpenSelection(key, index);
    }
  };
}
