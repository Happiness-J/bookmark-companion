import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const app = readFileSync(resolve(root, 'src/app.js'), 'utf8');

// Extract the DEFAULT_VIEW object literal from the app source so the
// regression test runs as a pure unit test (no Chrome, no bookmarks, no
// network), in the same source-slice style as i18n-copy.test.js.
function extractDefaultView(source) {
  const marker = 'const DEFAULT_VIEW = ';
  const start = source.indexOf(marker);
  if (start < 0) throw new Error('DEFAULT_VIEW not found');
  const braceStart = source.indexOf('{', start + marker.length);
  let depth = 0;
  let end = -1;
  for (let i = braceStart; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) { end = i; break; }
    }
  }
  if (end < 0) throw new Error('DEFAULT_VIEW literal not closed');
  const literal = source.slice(braceStart, end + 1);
  const context = vm.createContext({});
  vm.runInContext(`this.DEFAULT_VIEW = ${literal};`, context);
  return context.DEFAULT_VIEW;
}

test('restore view defaults persists exactly the disclosed view settings', () => {
  const defaults = extractDefaultView(app);
  assert.deepEqual(Object.keys(defaults).sort(), [
    'analysisPageContent',
    'language',
    'librarySort',
    'newOnly',
    'searchEngines',
    'theme',
  ]);
});

test('restore view defaults does not silently reset the saved library scope', () => {
  const defaults = extractDefaultView(app);
  // The user's chosen scope (Look at: whole library / one folder) is its own
  // persisted control with a dedicated reset path. "Restore view defaults"
  // never discloses a scope change, and the apply step leaves the scope
  // control untouched, so the persisted default must not include libraryScope.
  assert.equal('libraryScope' in defaults, false);
});

test('view defaults match the disclosed value for every control', () => {
  const defaults = extractDefaultView(app);
  assert.equal(defaults.language, 'zh');
  assert.equal(defaults.theme, 'system');
  assert.equal(defaults.librarySort, 'recent');
  assert.equal(defaults.newOnly, false);
  assert.equal(defaults.analysisPageContent, false);
  assert.deepEqual([...defaults.searchEngines], ['google', 'bing']);
});
