import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const app = readFileSync(resolve(root, 'src/app.js'), 'utf8');
const html = readFileSync(resolve(root, 'index.html'), 'utf8');

function stringsFrom(source) {
  const marker = 'const strings = {';
  const start = source.indexOf(marker);
  const stop = source.indexOf('const t = key');
  if (start < 0 || stop < 0) throw new Error('string table not found');
  const slice = source.slice(start, stop);
  const kept = [];
  let depth = 0;
  let started = false;
  for (const line of slice.split('\n')) {
    const trimmed = line.trim();
    const opens = (line.match(/\{/g) || []).length;
    const closes = (line.match(/\}/g) || []).length;
    const inTable = started && depth > 0;
    const beginsTable = trimmed.startsWith('const strings') || trimmed.startsWith('Object.assign(strings.') || trimmed.startsWith('strings.en.') || trimmed.startsWith('strings.zh.');
    if (beginsTable || inTable) kept.push(line);
    if (beginsTable) started = true;
    depth += opens - closes;
    if (started && depth <= 0 && trimmed.endsWith(';')) started = false;
  }
  const context = vm.createContext({});
  vm.runInContext(`${kept.join('\n')}\nthis.strings = strings;`, context);
  return context.strings;
}

const strings = stringsFrom(app);
const dataI18n = [...html.matchAll(/data-i18n="([^"]+)"/g)].map(match => match[1]);
const placeholders = [...html.matchAll(/data-placeholder="([^"]+)"/g)].map(match => match[1]);
const used = [...new Set([...dataI18n, ...placeholders])];

function shown(language, key) {
  return strings[language][key] || strings.en[key] || key;
}

test('every visible i18n key has copy in both languages and never falls back to the key name', () => {
  const missing = [];
  for (const key of used) {
    for (const language of ['en', 'zh']) {
      const value = strings[language][key];
      if (!value || value === key) missing.push(`${language}:${key}`);
      assert.notEqual(shown(language, key), key);
    }
  }
  assert.deepEqual(missing, []);
});

test('acceptance keys show real copy, including test connection and save rule', () => {
  assert.equal(shown('zh', 'testProvider'), '测试连接');
  assert.equal(shown('en', 'testProvider'), 'Test connection');
  assert.equal(shown('zh', 'saveRule'), '保存规则');
  assert.equal(shown('en', 'saveRule'), 'Save rule');
  assert.equal(shown('zh', 'pauseIndex'), '暂停索引');
  assert.equal(shown('en', 'pauseIndex'), 'Pause index');
  assert.equal(shown('zh', 'profileSelect'), '已保存的地址和模型');
  assert.equal(shown('en', 'profileSelect'), 'Saved address and model');
  assert.equal(shown('zh', 'librarySemantic'), 'AI 语义搜索');
  assert.equal(shown('en', 'librarySemantic'), 'AI semantic search');
  assert.equal(shown('zh', 'folder'), '文件夹');
  assert.equal(shown('en', 'folder'), 'Folder');
});

test('the bulk move button means preview in both languages', () => {
  assert.equal(strings.zh.applySuggestions, '预览所选移动');
  assert.equal(strings.en.applySuggestions, 'Preview selected moves');
  assert.equal(html.includes('data-i18n="applySuggestions">Preview selected moves'), true);
  assert.equal(strings.en.applySuggestions.includes('Move selected'), false);
});
