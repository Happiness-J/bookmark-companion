import test from 'node:test';
import assert from 'node:assert/strict';
import { applyUserNote, hasNote, noteText, reattachMetadata, NOTE_MAX_LENGTH } from '../src/bookmark-notes.js';
import { searchBookmarks } from '../src/core.js';
import { fuzzySearchBookmarks, matchReasons } from '../src/fuzzy-search.js';

const bookmark = { id: 'b1', title: 'Plain title', url: 'https://example.test/plain', path: 'Bar / Later' };

test('a saved note is searchable and an empty save removes only the note', () => {
  const saved = applyUserNote(undefined, '  夜间备忘 violet-note  ');
  assert.equal(saved.ok, true);
  assert.equal(hasNote(saved.entry), true);
  assert.equal(noteText(saved.entry), '  夜间备忘 violet-note  ');
  assert.deepEqual(searchBookmarks('violet-note', [bookmark], { b1: saved.entry }, 5).map(item => item.id), ['b1']);
  assert.deepEqual(fuzzySearchBookmarks('夜间备忘', [bookmark], { b1: saved.entry }).map(item => item.id), ['b1']);
  assert.deepEqual(matchReasons('夜间备忘', bookmark, saved.entry, 'zh'), ['笔记']);
  const cleared = applyUserNote({ ...saved.entry, summary: 'AI line', tags: ['kept'] }, '   \n');
  assert.equal(cleared.removed, true);
  assert.equal(hasNote(cleared.entry), false);
  assert.equal(cleared.entry.summary, 'AI line');
  assert.deepEqual(searchBookmarks('violet-note', [bookmark], { b1: cleared.entry }, 5), []);
  assert.deepEqual(searchBookmarks('AI line', [bookmark], { b1: cleared.entry }, 5).map(item => item.id), ['b1']);
});

test('a note over 4000 characters is refused whole', () => {
  const tooLong = applyUserNote({ summary: 'stay' }, '字'.repeat(NOTE_MAX_LENGTH + 1));
  assert.deepEqual(tooLong, { ok: false, reason: 'too-long' });
  const exact = applyUserNote(undefined, 'a'.repeat(NOTE_MAX_LENGTH));
  assert.equal(exact.ok, true);
  assert.equal(exact.entry.note.length, NOTE_MAX_LENGTH);
});

test('restoring a deleted bookmark carries the note onto the new id', () => {
  const before = {
    old: { note: 'keep this sentence', summary: 'AI line', tags: ['one'] },
    other: { note: 'leave alone' }
  };
  const after = reattachMetadata(before, 'old', 'new');
  assert.equal(after.old, undefined);
  assert.equal(after.new.note, 'keep this sentence');
  assert.equal(after.new.summary, 'AI line');
  assert.deepEqual(after.other, before.other);
  const blocked = reattachMetadata({ old: { note: 'first' }, neu: { note: 'already' } }, 'old', 'neu');
  assert.equal(blocked.neu.note, 'already');
  assert.equal(blocked.old, undefined);
});
