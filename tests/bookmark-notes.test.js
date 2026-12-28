import test from 'node:test';
import assert from 'node:assert/strict';
import { addSharedTag, applyUserNote, applyUserSummary, applyUserTags, hasNote, mergeAnalysisResult, mergeDuplicateMetadata, noteText, reattachMetadata, NOTE_MAX_LENGTH, SUMMARY_MAX_LENGTH, TAG_MAX_COUNT } from '../src/bookmark-notes.js';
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

test('a new analysis keeps the note and a tag edit keeps the summary', () => {
  const analyzed = mergeAnalysisResult(
    { note: 'handwritten oak-note', summary: 'old brief', tags: ['old'] },
    { summary: 'new brief', tags: ['one', 'two', 'three', 'four', 'five', 'six'], suggestedFolderId: 'f2', basis: 'title-url' }
  );
  assert.equal(analyzed.note, 'handwritten oak-note');
  assert.equal(analyzed.summary, 'new brief');
  assert.equal(analyzed.tags.length, 6);
  const edited = applyUserTags(analyzed, 'maple,  , cedar');
  assert.equal(edited.ok, true);
  assert.equal(edited.entry.tagsEdited, true);
  assert.deepEqual(edited.entry.tags, ['maple', 'cedar']);
  assert.equal(edited.entry.summary, 'new brief');
  assert.equal(edited.entry.note, 'handwritten oak-note');
  const kept = mergeAnalysisResult(edited.entry, { summary: 'later brief', tags: ['fresh'], suggestedFolderId: 'f3' });
  assert.deepEqual(kept.tags, ['maple', 'cedar']);
  assert.equal(kept.summary, 'later brief');
  assert.equal(kept.note, 'handwritten oak-note');
  const cleared = applyUserTags(edited.entry, ' , ');
  assert.equal(cleared.removed, true);
  assert.equal(cleared.entry.tagsEdited, true);
  assert.equal(cleared.entry.tags, undefined);
  assert.equal(cleared.entry.summary, 'new brief');
  const blocked = mergeAnalysisResult(cleared.entry, { summary: 'later brief', tags: ['fresh'] });
  assert.equal(blocked.tags, undefined);
  const tooMany = applyUserTags(analyzed, Array(TAG_MAX_COUNT + 1).fill('tag').join(','));
  assert.equal(tooMany.ok, false);
  assert.equal(tooMany.reason, 'too-many');
  const tooLong = applyUserTags(analyzed, 'x'.repeat(41));
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.reason, 'too-long');
  const renamed = applyUserTags(analyzed, 'Maple, cedar, MAPLE');
  assert.equal(renamed.ok, true);
  assert.equal(renamed.merged, 1);
  assert.deepEqual(renamed.entry.tags, ['Maple', 'cedar']);
  const withinCap = applyUserTags(analyzed, 'a, b, A, c');
  assert.equal(withinCap.ok, true);
  assert.equal(withinCap.merged, 1);
  assert.deepEqual(withinCap.entry.tags, ['a', 'b', 'c']);
  const ninthWritten = applyUserTags(analyzed, 'a, a, a, a, a, a, a, a, a');
  assert.equal(ninthWritten.ok, false);
  assert.equal(ninthWritten.reason, 'too-many');
});

test('a handwritten summary stays when analysis runs again', () => {
  const edited = applyUserSummary({ note: 'oak-note', summary: 'old brief', tags: ['old'] }, '  hand brief about ponds  ');
  assert.equal(edited.ok, true);
  assert.equal(edited.entry.summary, '  hand brief about ponds  ');
  assert.equal(edited.entry.summaryEdited, true);
  assert.equal(edited.entry.note, 'oak-note');
  const again = mergeAnalysisResult(edited.entry, { summary: 'fresh brief', tags: ['new'], suggestedFolderId: 'f9' });
  assert.equal(again.summary, '  hand brief about ponds  ');
  assert.deepEqual(again.tags, ['new']);
  assert.equal(again.note, 'oak-note');
  const cleared = applyUserSummary(again, '   ');
  assert.equal(cleared.entry.summary, undefined);
  assert.equal(cleared.entry.summaryEdited, true);
  const blocked = mergeAnalysisResult(cleared.entry, { summary: 'came back', tags: [] });
  assert.equal(blocked.summary, undefined);
  const tooLong = applyUserSummary(edited.entry, '字'.repeat(SUMMARY_MAX_LENGTH + 1));
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.reason, 'too-long');
});

test('a shared tag is added once, keeps an existing spelling, and refuses the ninth', () => {
  const first = applyUserTags(undefined, 'guide, local');
  const second = applyUserTags(undefined, 'Guide');
  const full = applyUserTags(undefined, 'a, b, c, d, e, f, g, h');
  const added = addSharedTag([first.entry, second.entry, undefined], 'pond');
  assert.equal(added.ok, true);
  assert.equal(added.added, 3);
  assert.equal(added.already, 0);
  assert.deepEqual(added.entries[0].tags, ['guide', 'local', 'pond']);
  assert.deepEqual(added.entries[1].tags, ['Guide', 'pond']);
  assert.deepEqual(added.entries[2].tags, ['pond']);
  const again = addSharedTag(added.entries, 'POND');
  assert.equal(again.added, 0);
  assert.equal(again.already, 3);
  assert.deepEqual(again.entries[0].tags, ['guide', 'local', 'pond']);
  const blocked = addSharedTag([full.entry, first.entry], 'pond');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'too-many');
  assert.equal(addSharedTag([first.entry], '  ').ok, false);
  assert.equal(addSharedTag([first.entry], 'x'.repeat(41)).reason, 'too-long');
});

test('merging a duplicate keeps the kept note and adds a new tag once', () => {
  const merged = mergeDuplicateMetadata(
    { note: 'pond note', tags: ['maple'], summary: 'kept brief', tagsEdited: true },
    [{ note: 'cedar note', tags: ['cedar', 'Maple'] }, { tags: ['oak'] }]
  );
  assert.equal(merged.addedNotes, 1);
  assert.equal(merged.addedTags, 2);
  assert.equal(merged.skippedTags, 1);
  assert.equal(merged.entry.note, 'pond note\n\ncedar note');
  assert.deepEqual(merged.entry.tags, ['maple', 'cedar', 'oak']);
  assert.equal(merged.entry.summary, 'kept brief');
  assert.equal(merged.entry.tagsEdited, true);
  const same = mergeDuplicateMetadata(merged.entry, [{ note: 'cedar note', tags: ['OAK'] }]);
  assert.equal(same.addedNotes, 0);
  assert.equal(same.addedTags, 0);
  assert.equal(same.entry.note, 'pond note\n\ncedar note');
  assert.deepEqual(same.entry.tags, ['maple', 'cedar', 'oak']);
});
