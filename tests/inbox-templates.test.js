import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_REVIEW_TEMPLATES,
  activeReviewTemplate,
  deleteReviewTemplate,
  filterInboxItems,
  listReviewTemplates,
  renameReviewTemplate,
  saveReviewTemplate,
} from '../src/inbox-templates.js';

const bookmarks = [
  { id: 'new-one', title: 'New', parentId: 'folder-a', ancestorIds: ['folder-a', 'bar'] },
  { id: 'suggest', title: 'Loose', parentId: 'folder-b', ancestorIds: ['folder-b', 'bar'] },
  { id: 'dead', title: 'Gone', parentId: 'folder-a', ancestorIds: ['folder-a', 'bar'] },
  { id: 'ok', title: 'Fine', parentId: 'folder-a', ancestorIds: ['folder-a', 'bar'] },
];
const checks = {
  dead: { status: 'not-found', reviewFlaggedAt: 1 },
  ok: { status: 'online' },
};
const base = { newIds: new Set(['new-one']), suggestionIds: new Set(['suggest']), checks };

test('built-in templates are always present and not stored as custom rows', () => {
  const templates = listReviewTemplates(null);
  assert.deepEqual(templates.map(item => item.id), ['builtin-all', 'builtin-dead-links']);
  assert.equal(templates[1].filters.linkReview, true);
  assert.equal(templates[1].filters.new, false);
  assert.equal(templates[1].filters.suggestions, false);
});

test('all-to-review keeps new, suggestions and failed checks; healthy links stay out', () => {
  const items = filterInboxItems(bookmarks, { template: BUILTIN_REVIEW_TEMPLATES[0], ...base });
  assert.deepEqual(items.map(item => item.id), ['new-one', 'suggest', 'dead']);
});

test('dead-link template keeps only links that need review', () => {
  const items = filterInboxItems(bookmarks, { template: BUILTIN_REVIEW_TEMPLATES[1], ...base });
  assert.deepEqual(items.map(item => item.id), ['dead']);
});

test('a link that opened, was skipped, or was not reached stays out of review', () => {
  const mixed = {
    ...checks,
    opened: { status: 'reachable' },
    skipped: { status: 'skipped', reason: 'unsupported-or-local' },
    waiting: { status: 'not-checked', reason: 'stopped' },
    login: { status: 'auth' },
    moved: { status: 'redirect' },
  };
  const rows = [
    ...bookmarks,
    { id: 'opened', title: 'Opened', parentId: 'folder-a' },
    { id: 'skipped', title: 'Skipped', parentId: 'folder-a' },
    { id: 'waiting', title: 'Waiting', parentId: 'folder-a' },
    { id: 'login', title: 'Login', parentId: 'folder-a' },
    { id: 'moved', title: 'Moved', parentId: 'folder-a' },
  ];
  const items = filterInboxItems(rows, { template: BUILTIN_REVIEW_TEMPLATES[1], ...base, checks: mixed });
  assert.deepEqual(items.map(item => item.id), ['dead', 'login', 'moved']);
});

test('a saved template applies its scope and filters without touching bookmarks', () => {
  const saved = saveReviewTemplate([], {
    id: 'custom-1',
    name: 'Folder A news',
    scope: 'folder-a',
    filters: { new: true, suggestions: false, linkReview: false },
  });
  assert.equal(saved[0].name, 'Folder A news');
  assert.equal(saved[0].scope, 'folder-a');
  const listed = listReviewTemplates(saved);
  const applied = activeReviewTemplate(listed, 'custom-1');
  const items = filterInboxItems(bookmarks, { template: applied, ...base });
  assert.deepEqual(items.map(item => item.id), ['new-one']);
  assert.deepEqual(bookmarks.map(item => item.parentId), ['folder-a', 'folder-b', 'folder-a', 'folder-a']);
});

test('rename and delete affect only custom templates', () => {
  const saved = saveReviewTemplate([], { id: 'custom-1', name: 'Mine', scope: 'all', filters: { new: false, suggestions: true, linkReview: false } });
  const renamed = renameReviewTemplate(saved, 'custom-1', 'Mine renamed');
  assert.equal(renamed[0].name, 'Mine renamed');
  assert.equal(renamed[0].filters.suggestions, true);
  assert.throws(() => renameReviewTemplate(saved, 'builtin-all', 'Nope'), /builtin/);
  assert.throws(() => deleteReviewTemplate(saved, 'builtin-dead-links'), /builtin/);
  const deleted = deleteReviewTemplate(renamed, 'custom-1');
  assert.deepEqual(deleted, []);
  assert.equal(listReviewTemplates(deleted).some(item => item.id === 'custom-1'), false);
  assert.equal(listReviewTemplates(deleted).length, 2);
});

test('invalid names and duplicate custom names are rejected', () => {
  assert.throws(() => saveReviewTemplate([], { name: '   ', scope: 'all', filters: {} }), /invalid name/);
  const saved = saveReviewTemplate([], { id: 'a', name: 'Same', scope: 'all', filters: { linkReview: true } });
  const replaced = saveReviewTemplate(saved, { id: 'b', name: 'Same', scope: 'folder-a', filters: { new: true } });
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0].id, 'b');
  assert.throws(() => renameReviewTemplate(
    [...saved, { id: 'c', builtin: false, name: 'Other', scope: 'all', filters: { new: true, suggestions: false, linkReview: false } }],
    'c',
    'Same',
  ), /duplicate name/);
});
