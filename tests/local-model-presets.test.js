import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_LOCAL_PRESETS,
  applyLocalModelPreset,
  deleteLocalModelPreset,
  listLocalModelPresets,
  renameLocalModelPreset,
  saveLocalModelPreset,
} from '../src/local-model-presets.js';

test('built-in local presets use public localhost defaults and generic model names', () => {
  const presets = listLocalModelPresets(null);
  assert.deepEqual(presets.map(item => item.id), BUILTIN_LOCAL_PRESETS.map(item => item.id));
  assert.deepEqual(presets.filter(item => item.endpoint === 'http://localhost:11434/v1').map(item => item.model), ['llama3.1', 'qwen2.5', 'mistral']);
  assert.deepEqual(presets.filter(item => item.endpoint === 'http://localhost:1234/v1').map(item => item.model), ['llama3.1', 'qwen2.5', 'mistral']);
  assert.equal(presets.every(item => item.builtin), true);
});

test('applying a preset only returns form fields and clears the key', () => {
  const fields = applyLocalModelPreset(BUILTIN_LOCAL_PRESETS[0]);
  assert.deepEqual(fields, { endpoint: 'http://localhost:11434/v1', model: 'llama3.1', apiKey: '' });
  const custom = applyLocalModelPreset({ id: 'mine', name: 'Desk', endpoint: 'http://127.0.0.1:8080/v1', model: 'qwen2.5' });
  assert.equal(custom.endpoint, 'http://127.0.0.1:8080/v1');
  assert.equal(custom.apiKey, '');
});

test('a custom preset can be saved, applied, renamed and deleted', () => {
  const saved = saveLocalModelPreset([], {
    id: 'custom-1',
    name: 'Desk Ollama',
    endpoint: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5',
  });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].builtin, false);
  const listed = listLocalModelPresets(saved);
  assert.equal(listed.at(-1).id, 'custom-1');
  assert.deepEqual(applyLocalModelPreset(listed.at(-1)), {
    endpoint: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5',
    apiKey: '',
  });
  const renamed = renameLocalModelPreset(saved, 'custom-1', 'Desk renamed');
  assert.equal(renamed[0].name, 'Desk renamed');
  assert.equal(renamed[0].model, 'qwen2.5');
  const deleted = deleteLocalModelPreset(renamed, 'custom-1');
  assert.deepEqual(deleted, []);
  assert.equal(listLocalModelPresets(deleted).some(item => item.id === 'custom-1'), false);
  assert.equal(listLocalModelPresets(deleted).length, BUILTIN_LOCAL_PRESETS.length);
});

test('built-in presets cannot be renamed or deleted and bad rows are dropped', () => {
  assert.throws(() => renameLocalModelPreset([], 'builtin-ollama-llama', 'Nope'), /builtin/);
  assert.throws(() => deleteLocalModelPreset([], 'builtin-lmstudio-mistral'), /builtin/);
  assert.throws(() => saveLocalModelPreset([], { name: '   ', endpoint: 'http://localhost:11434/v1', model: 'llama3.1' }), /invalid name/);
  assert.throws(() => saveLocalModelPreset([], { name: 'Bad', endpoint: 'file:///tmp/model', model: 'llama3.1' }), /invalid preset/);
  assert.throws(() => saveLocalModelPreset([], { name: 'Keyed', endpoint: 'http://user:pass@localhost:11434/v1', model: 'llama3.1' }), /invalid preset/);
  const listed = listLocalModelPresets([
    { id: 'builtin-ollama-llama', name: 'spoof', endpoint: 'https://example.invalid/v1', model: 'other' },
    { id: 'drop-me', name: 'Nope', endpoint: 'not a url', model: 'llama3.1' },
    { id: 'keep', name: 'Keep', endpoint: 'https://llm.example/v1', model: 'mistral' },
  ]);
  assert.equal(listed[0].endpoint, 'http://localhost:11434/v1');
  assert.equal(listed[0].model, 'llama3.1');
  assert.equal(listed.some(item => item.id === 'drop-me'), false);
  assert.equal(listed.at(-1).endpoint, 'https://llm.example/v1');
});

test('saving the same custom name replaces that preset and keeps the cap', () => {
  const first = saveLocalModelPreset([], { id: 'a', name: 'Same', endpoint: 'http://localhost:11434/v1', model: 'llama3.1' });
  const replaced = saveLocalModelPreset(first, { id: 'b', name: 'Same', endpoint: 'http://localhost:1234/v1', model: 'mistral' });
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0].id, 'b');
  assert.equal(replaced[0].endpoint, 'http://localhost:1234/v1');
  assert.throws(() => renameLocalModelPreset(
    [...replaced, { id: 'c', builtin: false, name: 'Other', endpoint: 'http://localhost:11434/v1', model: 'qwen2.5' }],
    'c',
    'Same',
  ), /duplicate name/);
});
