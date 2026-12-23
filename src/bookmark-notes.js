// User notes and AI summaries live together on a bookmark id.
// A note is text the person typed. A summary is text the AI saved.
// Moving a bookmark keeps the same id, so both stay with it.
// Restoring a deleted bookmark creates a new id, so the caller passes both ids.

export const NOTE_MAX_LENGTH = 4000;

export function noteText(entry) {
  return typeof entry?.note === 'string' ? entry.note : '';
}

export function hasNote(entry) {
  return noteText(entry).trim().length > 0;
}

export function normalizedNote(value) {
  return String(value ?? '').replace(/\r\n/g, '\n');
}

// Empty or whitespace-only text removes the note and leaves the AI summary.
// Text over the limit is refused so a paste cannot silently cut itself off.
export function applyUserNote(entry, value) {
  const note = normalizedNote(value);
  if (note.length > NOTE_MAX_LENGTH) return { ok: false, reason: 'too-long' };
  const current = entry && typeof entry === 'object' && !Array.isArray(entry) ? { ...entry } : {};
  if (!note.trim()) {
    delete current.note;
    delete current.noteUpdatedAt;
    return { ok: true, removed: true, entry: Object.keys(current).length ? current : null };
  }
  current.note = note;
  current.noteUpdatedAt = Date.now();
  return { ok: true, removed: false, entry: current };
}

export const TAG_MAX_COUNT = 8;
export const SUMMARY_MAX_LENGTH = 2000;

// A fresh analysis replaces the summary, tags and folder guess.
// A note the person already wrote stays on the same entry.
// A summary or tags the person edited stay too; analysis does not overwrite them.
export function mergeAnalysisResult(entry, result) {
  const current = entry && typeof entry === 'object' && !Array.isArray(entry) ? { ...entry } : {};
  const incoming = result && typeof result === 'object' && !Array.isArray(result) ? result : {};
  if (current.summaryEdited !== true) {
    current.summary = typeof incoming.summary === 'string' ? incoming.summary : '';
  }
  if (current.tagsEdited !== true) {
    current.tags = Array.isArray(incoming.tags) ? incoming.tags.slice(0, TAG_MAX_COUNT) : [];
  }
  current.suggestedFolderId = incoming.suggestedFolderId ?? null;
  current.basis = incoming.basis || 'title-url';
  current.evidenceQuote = typeof incoming.evidenceQuote === 'string' ? incoming.evidenceQuote : '';
  current.evidenceStatus = incoming.evidenceStatus || 'not-requested';
  current.evidenceAt = incoming.evidenceAt || Date.now();
  current.updatedAt = incoming.updatedAt || Date.now();
  return current;
}


// Empty text clears a handwritten summary. Text over the limit is refused.
// The edited flag stays so a later analysis does not put its own summary back.
export function applyUserSummary(entry, value) {
  const summary = normalizedNote(value);
  if (summary.length > SUMMARY_MAX_LENGTH) return { ok: false, reason: 'too-long' };
  const current = entry && typeof entry === 'object' && !Array.isArray(entry) ? { ...entry } : {};
  current.summaryEdited = true;
  if (!summary.trim()) {
    delete current.summary;
    return { ok: true, removed: true, entry: Object.keys(current).length ? current : null };
  }
  current.summary = summary;
  return { ok: true, removed: false, entry: current };
}

// Empty text clears every tag. A blank item is dropped. More than eight,
// or one tag over 40 characters, is refused so nothing is silently cut off.
export function applyUserTags(entry, value) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(',');
  const tags = [];
  const seen = new Set();
  let merged = 0;
  let written = 0;
  for (const item of raw) {
    const tag = String(item ?? '').trim();
    if (!tag) continue;
    if (tag.length > 40) return { ok: false, reason: 'too-long' };
    written += 1;
    if (written > TAG_MAX_COUNT) return { ok: false, reason: 'too-many' };
    const key = tag.toLocaleLowerCase();
    if (seen.has(key)) { merged += 1; continue; }
    seen.add(key);
    tags.push(tag);
  }
  const current = entry && typeof entry === 'object' && !Array.isArray(entry) ? { ...entry } : {};
  // The edited flag stays so a later analysis does not put its own tags back.
  current.tagsEdited = true;
  if (!tags.length) {
    delete current.tags;
    return { ok: true, removed: true, entry: Object.keys(current).length ? current : null };
  }
  current.tags = tags;
  return { ok: true, removed: false, entry: current, merged };
}

// Add one tag to every selected entry. A row that already has that tag,
// ignoring case, keeps its own spelling. A row that would pass eight tags,
// or a tag over 40 characters, is refused and nothing is written.
export function addSharedTag(entries, value) {
  const tag = String(value ?? '').trim();
  if (!tag) return { ok: false, reason: 'empty' };
  if (tag.length > 40) return { ok: false, reason: 'too-long' };
  const list = Array.isArray(entries) ? entries : [];
  const next = [];
  let added = 0;
  let already = 0;
  for (const entry of list) {
    const current = entry && typeof entry === 'object' && !Array.isArray(entry) ? { ...entry } : {};
    const tags = Array.isArray(current.tags) ? current.tags.filter(item => typeof item === 'string' && item.trim()) : [];
    const key = tag.toLocaleLowerCase();
    if (tags.some(item => item.toLocaleLowerCase() === key)) {
      already += 1;
      next.push(current);
      continue;
    }
    if (tags.length >= TAG_MAX_COUNT) return { ok: false, reason: 'too-many' };
    current.tags = [...tags, tag];
    current.tagsEdited = true;
    added += 1;
    next.push(current);
  }
  return { ok: true, entries: next, added, already };
}

// After undo creates a new bookmark, keep the old note and summary on that
// new id and drop the old id. A note already on the new id is left alone.
export function reattachMetadata(metadata, fromId, toId) {
  const source = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {};
  if (!fromId || !toId || fromId === toId || !source[fromId]) return { ...source };
  const next = { ...source };
  const carried = next[fromId];
  delete next[fromId];
  if (!next[toId]) next[toId] = carried;
  return next;
}
