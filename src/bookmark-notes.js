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
